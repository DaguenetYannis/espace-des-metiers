# Espace des metiers

Interactive local atlas for exploring the French occupation space: occupational relatedness, departmental specialization, local opportunity density, predicted entries, skills profiles, and emergence paths.

The project is a standalone Astro + React copy of the atlas. It does not need Cloudflare or any remote data service to run locally: the web-ready data is included under `public/data/occupation-space`.

## What is included

- `src/pages/research-and-economic-modelling/occupation-space.astro`: the narrative page around the atlas.
- `src/components/OccupationSpaceExplorer.tsx`: the main interactive graph and territorial controls.
- `src/components/occupation-space/`: side panels, legend, and details UI.
- `src/lib/occupationSpace/`: graph building, data loading, territorial status logic, and tests.
- `src/styles/`: global tokens and atlas-specific CSS.
- `public/data/occupation-space/`: generated JSON data used directly by the web page.
- `scripts/`: processing and inspection scripts used to split, rebuild, or audit web data.
- `data/audit/emergence_paths/`: audit notes and examples for emergence-path interpretation.

## Requirements

- Node.js 20 or newer recommended.
- npm.
- Around 3 GB of disk space for the included local data.

## Run locally

```bash
npm install
npm run dev
```

Then open the local URL printed by Astro, usually:

```text
http://localhost:4321/
```

The root page redirects to:

```text
/research-and-economic-modelling/occupation-space
```

## Build and preview

```bash
npm run build
npm run preview
```

The static build is written to `dist/`.

## Run tests

```bash
npm test
```

The tests cover the graph construction helpers, territorial status logic, data loaders, and selected processing scripts.

## How to explore the Atlas

1. Start in the national view to read the whole occupation network. Each node is a PCS occupation, and stronger edges represent stronger revealed relatedness between occupations.
2. Use the search box to jump to a PCS code or occupation label.
3. Click a node to open its detail panel: nearby occupations, graph position, relatedness, and skill information when available.
4. Select a department and year to switch from the national map to a local capability map.
5. In a territorial view, highlighted present occupations are the local base. High-density absent occupations are plausible diversification opportunities.
6. Open an absent target occupation to inspect emergence paths: present contributors explain what local capabilities already support the target, while missing bridges show intermediate occupations that could make the target more reachable.
7. Toggle `Communautes`, `Competences`, `Presents`, and `Opportunites` to change the reading mode without changing the underlying data.

## Data map

Key files in `public/data/occupation-space`:

- `nodes.json`: PCS occupations, labels, communities, and graph coordinates.
- `edges.json`: occupation relatedness edges.
- `occupation_details.json`: node-level details and nearest neighbors.
- `community_labels.json`: human-readable labels for graph communities.
- `skills_by_pcs.json`: PCS-linked ROME skills, competences, and savoirs.
- `departments.json` and `years.json`: territorial selectors.
- `by-department-year/{department}/{year}.json`: compact local data loaded when a department-year is selected.
- `emergence_paths_complete/by-department-year/{department}/{year}.json`: detailed local emergence paths loaded when the side panel needs them.
- `manifest.json` and `data_dictionary.json`: metadata and field definitions.

## Processing scripts

The included scripts operate on the generated web-data format:

```bash
npm run occupation:measure
npm run occupation:split-territorial
npm run occupation:build-emergence-paths
npm run occupation:build-complete-emergence-paths
npm run occupation:build-skills
```

Notes:

- `occupation:measure` inspects the current `public/data/occupation-space` folder.
- `occupation:split-territorial` rebuilds compact department-year JSON partitions from the aggregate territorial JSON files.
- `occupation:build-emergence-paths` rebuilds the lighter emergence-path files from the included occupation-space data.
- `occupation:build-complete-emergence-paths` expects a large upstream JSONL source at `public/data/transition_pcs/emergence_paths_complete.jsonl`. That upstream source is not included here because the local web-ready partitions are already included.
- `occupation:build-skills` expects the original upstream skills bridge source. The generated `skills_by_pcs.json` used by the website is included.

## Sharing on GitHub

This folder is self-contained, but the included data is large, roughly 2.9 GB. No individual copied data file is over 100 MB, so GitHub should not reject files on the hard per-file limit. For a cleaner public repository, consider either:

- committing the data directly if you want the simplest clone-and-run experience;
- storing `public/data/occupation-space` with Git LFS;
- publishing the data as a GitHub Release asset and documenting where to extract it.

For maximum reuse, add a license before publishing. If the underlying INSEE/PCS-derived data has redistribution constraints, document them in the repository.
