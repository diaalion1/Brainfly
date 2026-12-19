/** Local-only BFG1 sparse connectome format. Parsing performs no network or storage operations. */
export type GraphSection = Readonly<{ name: string; dtype: 'u64' | 'u32' | 'u8'; byteOffset: number; length: number }>;
export type GraphHeader = Readonly<{
  schema: 1; release: string; scope: 'full-proofread-fafb-783' | 'subgraph-proofread-fafb-783' | 'fixture' | 'synthetic';
  neuronCount: number; edgeCount: number; synapseSites: number;
  sections: readonly GraphSection[];
  [metadata: string]: unknown;
}>;
export type ConnectomeGraph = Readonly<{
  header: GraphHeader; neuronIds: BigUint64Array; rowOffsets: Uint32Array;
  targets: Uint32Array; synapseCounts: Uint32Array; transmitter: Uint8Array; roles: Uint8Array;
}>;
const WIDTH = { u64: 8, u32: 4, u8: 1 } as const;
function natural(value: unknown, name: string): asserts value is number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error(`Invalid graph ${name}`);
}
/** Validation includes every edge and all IDs; filenames/counts alone never establish graph completeness. */
export function validateGraph(graph: ConnectomeGraph): void {
  const h = graph.header, n = h.neuronCount, e = h.edgeCount;
  if (h.schema !== 1 || !['full-proofread-fafb-783', 'subgraph-proofread-fafb-783', 'fixture', 'synthetic'].includes(h.scope) || typeof h.release !== 'string' || !h.release) throw new Error('Invalid graph schema, scope or release');
  natural(n, 'neuronCount'); natural(e, 'edgeCount'); natural(h.synapseSites, 'synapseSites');
  if (n === 0 || n > 0xffffffff || e > 0xffffffff) throw new Error('Unsupported empty or oversized graph');
  if (h.scope === 'subgraph-proofread-fafb-783' && (h.parentScope !== 'full-proofread-fafb-783' || h.parentNeuronCount !== 139255 || h.parentEdgeCount !== 15091983 || h.parentSynapseSites !== 54492922 || typeof h.parentRelease !== 'string' || !h.parentRelease || h.selectionAlgorithm !== 'role-neighborhood-v1' || n >= 139255)) throw new Error('Invalid scientific subgraph provenance');
  if (graph.neuronIds.length !== n || graph.rowOffsets.length !== n + 1 || graph.targets.length !== e || graph.synapseCounts.length !== e || graph.transmitter.length !== n || graph.roles.length !== n) throw new Error('Graph section length mismatch');
  if (graph.rowOffsets[0] !== 0 || graph.rowOffsets[n] !== e) throw new Error('CSR endpoint mismatch');
  for (let i = 0; i < n; i++) {
    if (graph.neuronIds[i] === 0n || (i > 0 && graph.neuronIds[i] <= graph.neuronIds[i - 1])) throw new Error('Neuron IDs must be positive, unique and sorted');
    if (graph.rowOffsets[i] > graph.rowOffsets[i + 1]) throw new Error('CSR offsets must be monotonic');
    if (graph.transmitter[i] > 6 || graph.roles[i] > 3) throw new Error('Unknown transmitter or role code');
    for (let edge = graph.rowOffsets[i] + 1; edge < graph.rowOffsets[i + 1]; edge++) if (graph.targets[edge] <= graph.targets[edge - 1]) throw new Error('CSR targets must be sorted unique per source');
  }
  let sites = 0;
  for (let j = 0; j < e; j++) {
    if (graph.targets[j] >= n || graph.synapseCounts[j] === 0) throw new Error(`Invalid target or zero synapse count at edge ${j}`);
    sites += graph.synapseCounts[j];
    if (!Number.isSafeInteger(sites)) throw new Error('Synapse count exceeds safe integer range');
  }
  if (sites !== h.synapseSites) throw new Error(`Synapse site count mismatch: computed ${sites}, header ${h.synapseSites}`);
}

export function decodeGraph(buffer: ArrayBuffer): ConnectomeGraph {
  if (buffer.byteLength < 16) throw new Error('Truncated BFG1 graph');
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'BFG1') throw new Error('Invalid BFG1 magic');
  // Typed-array payload is little endian. Reject a different host rather than silently changing IDs.
  if (new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] !== 4) throw new Error('BFG1 requires a little-endian host');
  const headerLength = view.getUint32(4, true);
  if (headerLength === 0 || 8 + headerLength > bytes.length) throw new Error('Truncated BFG1 header');
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(8, 8 + headerLength))); }
  catch { throw new Error('Invalid BFG1 JSON header'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid BFG1 header');
  const header = parsed as GraphHeader;
  if (!Array.isArray(header.sections)) throw new Error('Missing BFG1 sections');
  const sections = new Map<string, GraphSection>(), intervals: [number, number][] = [];
  const payloadStart = Math.ceil((8 + headerLength) / 8) * 8;
  for (const section of header.sections) {
    if (!section || typeof section.name !== 'string' || !Object.hasOwn(WIDTH, section.dtype)) throw new Error('Invalid BFG1 section');
    natural(section.byteOffset, 'section offset'); natural(section.length, 'section length');
    const width = WIDTH[section.dtype as GraphSection['dtype']], end = section.byteOffset + section.length * width;
    if (!Number.isSafeInteger(end) || section.byteOffset < payloadStart || section.byteOffset % width !== 0 || end > bytes.length || sections.has(section.name)) throw new Error('Misaligned, duplicate or out-of-bounds BFG1 section');
    intervals.push([section.byteOffset, end]); sections.set(section.name, section);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < intervals.length; i++) if (intervals[i][0] < intervals[i - 1][1]) throw new Error('Overlapping BFG1 sections');
  function section(name: string, dtype: GraphSection['dtype']): GraphSection {
    const found = sections.get(name);
    if (!found || found.dtype !== dtype) throw new Error(`Missing or mistyped BFG1 ${name}`);
    return found;
  }
  const ids = section('neuronIds', 'u64'), rows = section('rowOffsets', 'u32'), targets = section('targets', 'u32'), counts = section('synapseCounts', 'u32'), nt = section('transmitter', 'u8');
  const roleSection = sections.get('roles');
  if (roleSection && roleSection.dtype !== 'u8') throw new Error('Mistyped BFG1 roles');
  const graph: ConnectomeGraph = Object.freeze({
    header: Object.freeze({ ...header, sections: Object.freeze(header.sections.map(s => Object.freeze({ ...s }))) }),
    neuronIds: new BigUint64Array(buffer, ids.byteOffset, ids.length), rowOffsets: new Uint32Array(buffer, rows.byteOffset, rows.length),
    targets: new Uint32Array(buffer, targets.byteOffset, targets.length), synapseCounts: new Uint32Array(buffer, counts.byteOffset, counts.length),
    transmitter: new Uint8Array(buffer, nt.byteOffset, nt.length), roles: roleSection ? new Uint8Array(buffer, roleSection.byteOffset, roleSection.length) : new Uint8Array(header.neuronCount),
  });
  validateGraph(graph); return graph;
}

/** Fixture/synthetic helper. It is not a source of FlyWire data. */
export function graphFromEdges(spec: {
  release: string; scope: GraphHeader['scope']; neuronCount: number;
  edges: readonly { from: number; to: number; sites: number }[];
  transmitter?: Uint8Array; roles?: Uint8Array; neuronIds?: BigUint64Array;
}): ConnectomeGraph {
  const n = spec.neuronCount;
  natural(n, 'neuronCount');
  if (n < 1) throw new Error('Empty graph');
  const edges = [...spec.edges].sort((a, b) => a.from - b.from || a.to - b.to);
  const rowOffsets = new Uint32Array(n + 1), targets = new Uint32Array(edges.length), counts = new Uint32Array(edges.length);
  let sites = 0;
  edges.forEach((edge, j) => {
    if (!Number.isInteger(edge.from) || !Number.isInteger(edge.to) || edge.from < 0 || edge.from >= n || edge.to < 0 || edge.to >= n || !Number.isInteger(edge.sites) || edge.sites < 1 || edge.sites > 0xffffffff) throw new Error('Invalid fixture edge');
    rowOffsets[edge.from + 1]++; targets[j] = edge.to; counts[j] = edge.sites; sites += edge.sites;
  });
  for (let i = 0; i < n; i++) rowOffsets[i + 1] += rowOffsets[i];
  const graph: ConnectomeGraph = { header: Object.freeze({ schema: 1, release: spec.release, scope: spec.scope, neuronCount: n, edgeCount: edges.length, synapseSites: sites, sections: [] }),
    neuronIds: spec.neuronIds ?? BigUint64Array.from({ length: n }, (_, i) => BigInt(i + 1)), rowOffsets, targets, synapseCounts: counts,
    transmitter: spec.transmitter ?? new Uint8Array(n).fill(1), roles: spec.roles ?? new Uint8Array(n) };
  validateGraph(graph); return Object.freeze(graph);
}
