import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const dataRoot = path.resolve('public/data/occupation-space');
const outputRoot = path.join(dataRoot, 'emergence_paths');
const partitionRoot = path.join(outputRoot, 'by-department-year');
const auditRoot = path.resolve('data/audit/emergence_paths');

const RELATEDNESS_MIN = 0.7;
const MAX_PRESENT_CONTRIBUTORS = 6;
const MAX_MISSING_BRIDGES = 6;
const EXAMPLE_LIMIT = 80;
const WEAK_TARGET_LIMIT = 250;
const EXCLUDED_BRIDGE_FLAGS = new Set(['broad', 'institutional']);

async function readJson(fileName) {
  return JSON.parse(await readFile(path.join(dataRoot, fileName), 'utf8'));
}

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function rowsFor(source, department, year) {
  return source?.[department]?.[String(year)] ?? [];
}

function addNeighbor(adjacency, source, target, relatedness) {
  if (!adjacency.has(source)) adjacency.set(source, []);
  adjacency.get(source).push({ pcs: target, relatedness });
}

function buildAdjacency(edges) {
  const adjacency = new Map();

  for (const edge of edges) {
    const source = String(edge.source);
    const target = String(edge.target);
    const relatedness = Number(edge.hidalgo ?? edge.weight);

    if (!source || !target || !Number.isFinite(relatedness) || relatedness < RELATEDNESS_MIN) {
      continue;
    }

    addNeighbor(adjacency, source, target, relatedness);
    addNeighbor(adjacency, target, source, relatedness);
  }

  for (const neighbors of adjacency.values()) {
    neighbors.sort((a, b) => b.relatedness - a.relatedness || a.pcs.localeCompare(b.pcs));
  }

  return adjacency;
}

function buildGatewayFlags(predictions) {
  const flagsByPcs = new Map();

  for (const byYear of Object.values(predictions)) {
    for (const rows of Object.values(byYear ?? {})) {
      for (const row of rows ?? []) {
        for (const contributor of row.top_contributors ?? []) {
          const pcs = String(contributor.pcs ?? '');
          const flag = String(contributor.gateway_type ?? '');
          if (!pcs || !flag) continue;
          if (!flagsByPcs.has(pcs)) flagsByPcs.set(pcs, new Set());
          flagsByPcs.get(pcs).add(flag);
        }
      }
    }
  }

  return flagsByPcs;
}

function hasExcludedBridgeFlag(flagsByPcs, pcs) {
  const flags = flagsByPcs.get(pcs);
  if (!flags) return false;
  return [...flags].some((flag) => EXCLUDED_BRIDGE_FLAGS.has(flag));
}

function compactContributor(neighbor) {
  return {
    pcs: neighbor.pcs,
    relatedness: round(neighbor.relatedness)
  };
}

function compactBridge(neighbor, densityRow, flagsByPcs) {
  const density = Number(densityRow.density_hidalgo);
  return {
    pcs: neighbor.pcs,
    relatedness: round(neighbor.relatedness),
    local_density: round(density),
    opportunity_rank: Number.isFinite(Number(densityRow.rank)) ? Number(densityRow.rank) : null,
    bridge_score: round(neighbor.relatedness * density),
    gateway_flags: [...(flagsByPcs.get(neighbor.pcs) ?? [])].sort()
  };
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(rows, columns) {
  return [
    columns.join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))
  ].join('\n');
}

function scoreExample(pathRecord) {
  const rankScore = pathRecord.opportunity_rank ? 1 / pathRecord.opportunity_rank : 0;
  const densityScore = Number(pathRecord.current_density ?? 0);
  const contributorScore = Math.min(pathRecord.present_contributors.length, 6) / 6;
  const bridgeScore = Number(pathRecord.missing_bridges[0]?.bridge_score ?? 0);
  const predictionBoost = pathRecord.prediction?.entry_observed ? 0.2 : 0;
  return rankScore + densityScore + contributorScore + bridgeScore + predictionBoost;
}

function withOptionalField(record, key, value) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value) && value.length === 0) return;
  record[key] = value;
}

function expandContributor(contributor, labelByPcs) {
  return {
    ...contributor,
    label: labelByPcs.get(contributor.pcs) ?? contributor.pcs
  };
}

function expandBridge(bridge, labelByPcs) {
  return {
    ...bridge,
    label: labelByPcs.get(bridge.pcs) ?? bridge.pcs
  };
}

function expandExample(example, labelByPcs) {
  return {
    ...example,
    target_label: labelByPcs.get(example.target_pcs) ?? example.target_pcs,
    present_contributors: example.present_contributors.map((contributor) => expandContributor(contributor, labelByPcs)),
    missing_bridges: example.missing_bridges.map((bridge) => expandBridge(bridge, labelByPcs))
  };
}

async function main() {
  const [nodes, edges, departments, years, presence, density, predictions, manifest] = await Promise.all([
    readJson('nodes.json'),
    readJson('edges.json'),
    readJson('departments.json'),
    readJson('years.json'),
    readJson('presence_by_department_year.json'),
    readJson('density_by_department_year.json'),
    readJson('predictions_by_department_year.json'),
    readJson('manifest.json')
  ]);

  const labelByPcs = new Map(nodes.map((node) => [String(node.code ?? node.id), node.label ?? node.code ?? node.id]));
  const nodeCodes = nodes.map((node) => String(node.code ?? node.id));
  const adjacency = buildAdjacency(edges);
  const flagsByPcs = buildGatewayFlags(predictions);

  await mkdir(partitionRoot, { recursive: true });
  await mkdir(auditRoot, { recursive: true });

  const examples = [];
  const weakTargets = [];
  const counts = {
    departments: departments.length,
    years: years.length,
    department_year_files: 0,
    target_paths: 0,
    targets_with_density: 0,
    targets_with_prediction: 0,
    targets_with_present_contributors: 0,
    targets_with_missing_bridges: 0,
    excluded_bridge_candidates: 0
  };

  for (const department of departments) {
    const departmentCode = String(department.code);
    const departmentDir = path.join(partitionRoot, departmentCode);
    await mkdir(departmentDir, { recursive: true });

    for (const year of years) {
      const yearKey = String(year);
      const presentSet = new Set(rowsFor(presence, departmentCode, yearKey).map(String));
      const densityRows = rowsFor(density, departmentCode, yearKey);
      const predictionRows = rowsFor(predictions, departmentCode, yearKey);
      const densityByPcs = new Map(densityRows.map((row) => [String(row.pcs), row]));
      const predictionByPcs = new Map(predictionRows.map((row) => [String(row.pcs), row]));
      const targetRecords = [];

      for (const targetPcs of nodeCodes) {
        const targetPresent = presentSet.has(targetPcs);
        const targetDensity = densityByPcs.get(targetPcs);
        const targetPrediction = predictionByPcs.get(targetPcs);
        const targetNeighbors = adjacency.get(targetPcs) ?? [];

        const presentContributors = targetNeighbors
          .filter((neighbor) => presentSet.has(neighbor.pcs))
          .slice(0, MAX_PRESENT_CONTRIBUTORS)
          .map((neighbor) => compactContributor(neighbor));

        const missingBridgeCandidates = [];

        if (!targetPresent) {
          for (const neighbor of targetNeighbors) {
            if (presentSet.has(neighbor.pcs)) continue;

            const bridgeDensity = densityByPcs.get(neighbor.pcs);
            if (!bridgeDensity) continue;

            if (hasExcludedBridgeFlag(flagsByPcs, neighbor.pcs)) {
              counts.excluded_bridge_candidates += 1;
              continue;
            }

            const bridgeDensityValue = Number(bridgeDensity.density_hidalgo);
            const targetDensityValue = Number(targetDensity?.density_hidalgo);
            const moreAccessible =
              Number.isFinite(bridgeDensityValue) &&
              (!Number.isFinite(targetDensityValue) || bridgeDensityValue > targetDensityValue || Number(bridgeDensity.rank) <= 25);

            if (!moreAccessible) continue;

            missingBridgeCandidates.push(compactBridge(neighbor, bridgeDensity, flagsByPcs));
          }
        }

        missingBridgeCandidates.sort(
          (a, b) => b.bridge_score - a.bridge_score || a.opportunity_rank - b.opportunity_rank || a.pcs.localeCompare(b.pcs)
        );

        const record = {
          target_pcs: targetPcs,
          present: targetPresent
        };
        const currentDensity = targetDensity ? round(Number(targetDensity.density_hidalgo)) : null;
        const opportunityRank = !targetPresent && targetDensity ? Number(targetDensity.rank) : null;
        const prediction = targetPrediction
          ? {
              rank: Number(targetPrediction.rank),
              score: round(Number(targetPrediction.score)),
              entry_observed: Boolean(targetPrediction.entry_observed),
              next_year: Number(targetPrediction.next_year)
            }
          : null;
        const missingBridges = missingBridgeCandidates.slice(0, MAX_MISSING_BRIDGES);

        withOptionalField(record, 'current_density', currentDensity);
        withOptionalField(record, 'opportunity_rank', opportunityRank);
        withOptionalField(record, 'prediction', prediction);
        withOptionalField(record, 'present_contributors', presentContributors);
        withOptionalField(record, 'missing_bridges', missingBridges);

        targetRecords.push(record);
        counts.target_paths += 1;
        if (targetDensity) counts.targets_with_density += 1;
        if (prediction) counts.targets_with_prediction += 1;
        if (presentContributors.length > 0) counts.targets_with_present_contributors += 1;
        if (missingBridges.length > 0) counts.targets_with_missing_bridges += 1;

        if (!record.present && targetDensity && presentContributors.length > 0 && missingBridges.length > 0) {
          examples.push({
            department: departmentCode,
            year: Number(year),
            target_pcs: record.target_pcs,
            present: record.present,
            current_density: currentDensity,
            opportunity_rank: opportunityRank,
            prediction,
            present_contributors: presentContributors,
            missing_bridges: missingBridges,
            example_score: round(scoreExample(record))
          });
        }

        if (!record.present && targetDensity && (presentContributors.length === 0 || missingBridges.length === 0)) {
          weakTargets.push({
            department: departmentCode,
            year: Number(year),
            target_pcs: record.target_pcs,
            target_label: labelByPcs.get(record.target_pcs) ?? record.target_pcs,
            current_density: currentDensity,
            opportunity_rank: opportunityRank,
            present_contributors_count: presentContributors.length,
            missing_bridges_count: missingBridges.length,
            reason:
              presentContributors.length === 0 && missingBridges.length === 0
                ? 'no_present_contributors_or_missing_bridges'
                : presentContributors.length === 0
                  ? 'no_present_contributors'
                  : 'no_missing_bridges'
          });
        }
      }

      const payload = {
        department: departmentCode,
        year: Number(year),
        targets: targetRecords
      };

      await writeFile(path.join(departmentDir, `${year}.json`), JSON.stringify(payload));
      counts.department_year_files += 1;
    }
  }

  examples.sort((a, b) => b.example_score - a.example_score || a.opportunity_rank - b.opportunity_rank);
  weakTargets.sort((a, b) => a.opportunity_rank - b.opportunity_rank || b.current_density - a.current_density);

  const selectedExamples = examples.slice(0, EXAMPLE_LIMIT).map((example) => expandExample(example, labelByPcs));
  const selectedWeakTargets = weakTargets.slice(0, WEAK_TARGET_LIMIT);

  const index = {
    created_by: 'scripts/buildOccupationEmergencePaths.mjs',
    source_files: {
      nodes: 'public/data/occupation-space/nodes.json',
      relatedness_edges: 'public/data/occupation-space/edges.json',
      presence: 'public/data/occupation-space/presence_by_department_year.json',
      density: 'public/data/occupation-space/density_by_department_year.json',
      predictions: 'public/data/occupation-space/predictions_by_department_year.json'
    },
    source_thresholds: manifest.thresholds ?? {},
    method_thresholds: {
      relatedness_min: RELATEDNESS_MIN,
      max_present_contributors: MAX_PRESENT_CONTRIBUTORS,
      max_missing_bridges: MAX_MISSING_BRIDGES,
      excluded_bridge_flags: [...EXCLUDED_BRIDGE_FLAGS]
    },
    limitations: [
      'density_by_department_year.json currently contains the top local opportunities only, so current_density is omitted for present PCS and absent PCS outside the exported top-k.',
      'missing_bridges are computed from absent PCS that are both related to the target and present in the exported density top-k for the same department-year.',
      'broad and institutional bridge candidates are excluded only when gateway_type flags are available from prediction explanations.'
    ],
    partitioning: {
      type: 'by-department-year',
      path_template: 'public/data/occupation-space/emergence_paths/by-department-year/{department}/{year}.json'
    },
    counts
  };

  const examplePayload = {
    description: 'High-interpretability absent targets with density, present contributors, and missing bridges.',
    examples: selectedExamples
  };

  await writeFile(path.join(outputRoot, 'index.json'), JSON.stringify(index, null, 2));
  await writeFile(path.join(outputRoot, 'examples.json'), JSON.stringify(examplePayload, null, 2));

  const topExampleRows = selectedExamples.map((example) => ({
    department: example.department,
    year: example.year,
    target_pcs: example.target_pcs,
    target_label: example.target_label,
    current_density: example.current_density,
    opportunity_rank: example.opportunity_rank,
    prediction_rank: example.prediction?.rank ?? '',
    entry_observed: example.prediction?.entry_observed ?? '',
    present_contributors_count: example.present_contributors.length,
    missing_bridges_count: example.missing_bridges.length,
    top_present_contributor: example.present_contributors[0]
      ? `${example.present_contributors[0].pcs} - ${example.present_contributors[0].label}`
      : '',
    top_present_contributor_relatedness: example.present_contributors[0]?.relatedness ?? '',
    top_missing_bridge: example.missing_bridges[0] ? `${example.missing_bridges[0].pcs} - ${example.missing_bridges[0].label}` : '',
    top_missing_bridge_density: example.missing_bridges[0]?.local_density ?? '',
    top_missing_bridge_rank: example.missing_bridges[0]?.opportunity_rank ?? '',
    top_missing_bridge_score: example.missing_bridges[0]?.bridge_score ?? '',
    example_score: example.example_score
  }));

  await writeFile(
    path.join(auditRoot, 'top_examples.csv'),
    `${toCsv(topExampleRows, [
      'department',
      'year',
      'target_pcs',
      'target_label',
      'current_density',
      'opportunity_rank',
      'prediction_rank',
      'entry_observed',
      'present_contributors_count',
      'missing_bridges_count',
      'top_present_contributor',
      'top_present_contributor_relatedness',
      'top_missing_bridge',
      'top_missing_bridge_density',
      'top_missing_bridge_rank',
      'top_missing_bridge_score',
      'example_score'
    ])}\n`
  );

  await writeFile(
    path.join(auditRoot, 'weak_targets.csv'),
    `${toCsv(selectedWeakTargets, [
      'department',
      'year',
      'target_pcs',
      'target_label',
      'current_density',
      'opportunity_rank',
      'present_contributors_count',
      'missing_bridges_count',
      'reason'
    ])}\n`
  );

  await writeFile(
    path.join(auditRoot, 'emergence_path_method_note.md'),
    `# Emergence path prototype

This prototype builds an analytical path record for every department-year and PCS target.

## Inputs

- PCS labels and communities: \`public/data/occupation-space/nodes.json\`
- PCS relatedness: \`public/data/occupation-space/edges.json\`
- Department-year presence: \`public/data/occupation-space/presence_by_department_year.json\`
- Department-year density top-k: \`public/data/occupation-space/density_by_department_year.json\`
- Predictions and gateway flags, when available: \`public/data/occupation-space/predictions_by_department_year.json\`

## Record fields

- \`present\`: whether the target PCS is present in the department-year.
- \`target_pcs\`: PCS code. Use \`nodes.json\` to recover labels in compact partition files.
- \`current_density\`: Hidalgo density for the target when exported in the density top-k; omitted otherwise.
- \`opportunity_rank\`: rank among exported absent opportunities when the target is absent and in the density top-k.
- \`present_contributors\`: present PCS linked to the target by Hidalgo relatedness >= ${RELATEDNESS_MIN}, sorted by relatedness.
- \`missing_bridges\`: absent related PCS with exported local density, sorted by \`relatedness * local_density\`.

## Bridge rule

A missing bridge must be absent locally, related to the target, available in the exported density top-k, and not flagged as \`broad\` or \`institutional\` when gateway flags are available. Its score is:

\`\`\`
bridge_score = relatedness(bridge, target) * local_density(bridge)
\`\`\`

Because the density export is already a top-k opportunity table, bridge candidates are restricted to locally accessible occupations. This keeps the prototype small and interpretable, but it means bridges outside the exported top-k cannot be discovered yet.

## Current limitation

The current public density file contains ${manifest.thresholds?.top_k_opportunities_per_department_year ?? 25} opportunities per department-year, not a full department-year by PCS density matrix. Therefore \`current_density\` is unavailable for present PCS and for absent PCS outside that exported top-k. For full target coverage, the next data build should export a compact full density matrix or a wider candidate set.
`
  );

  console.log(
    `Wrote ${counts.department_year_files} partition files, ${counts.target_paths} target records, ${selectedExamples.length} examples.`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
