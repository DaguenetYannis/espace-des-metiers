import { readFile, stat } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { UndirectedGraph } from 'graphology';

const root = path.resolve('public/data/occupation-space');

async function readJsonMeasured(filePath) {
  const fullPath = path.join(root, filePath);
  const size = (await stat(fullPath)).size;
  const readStart = performance.now();
  const raw = await readFile(fullPath, 'utf8');
  const readMs = performance.now() - readStart;
  const parseStart = performance.now();
  const json = JSON.parse(raw);
  const parseMs = performance.now() - parseStart;
  return { filePath, size, readMs, parseMs, json };
}

function buildGraphMeasured(nodes, edges) {
  const start = performance.now();
  const graph = new UndirectedGraph();

  for (const node of nodes) {
    graph.addNode(String(node.id), {
      label: node.label ?? node.id,
      x: Number.isFinite(node.x) ? node.x : 0,
      y: Number.isFinite(node.y) ? node.y : 0,
      size: 4,
      color: '#8fb3ff'
    });
  }

  for (const [index, edge] of edges.entries()) {
    if (graph.hasNode(edge.source) && graph.hasNode(edge.target)) {
      graph.addUndirectedEdgeWithKey(`${edge.source}-${edge.target}-${index}`, edge.source, edge.target);
    }
  }

  return {
    order: graph.order,
    size: graph.size,
    buildMs: performance.now() - start
  };
}

const files = [
  'nodes.json',
  'edges.json',
  'occupation_details.json',
  'presence_by_department_year.json',
  'density_by_department_year.json',
  'predictions_by_department_year.json',
  'by-department-year/01/2023.json'
];

const measurements = [];

for (const file of files) {
  try {
    measurements.push(await readJsonMeasured(file));
  } catch {
    measurements.push({ filePath: file, missing: true });
  }
}

const nodes = measurements.find((entry) => entry.filePath === 'nodes.json')?.json ?? [];
const edges = measurements.find((entry) => entry.filePath === 'edges.json')?.json ?? [];
const graph = buildGraphMeasured(nodes, edges);

console.table(
  measurements.map((entry) => ({
    file: entry.filePath,
    bytes: entry.size ?? 'missing',
    read_ms: entry.readMs?.toFixed(2) ?? '-',
    parse_ms: entry.parseMs?.toFixed(2) ?? '-'
  }))
);

console.table([
  {
    nodes: graph.order,
    edges: graph.size,
    graph_build_ms: graph.buildMs.toFixed(2)
  }
]);

