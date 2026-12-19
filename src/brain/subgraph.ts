import { validateGraph } from './graph.ts';
import type { ConnectomeGraph } from './graph.ts';

export type ScientificSubgraphOptions = Readonly<{ neuronCount?: number }>;

/**
 * Explicit experimental LOD, never a substitute for the full dataset gate.
 * Keep real annotation seeds and their strongest one-hop bidirectional
 * neighborhood. Selection and every tie are deterministic, independent of
 * learned weights. Retained nodes preserve every induced source edge/site.
 */
export function buildScientificSubgraph(full: ConnectomeGraph, options: ScientificSubgraphOptions = {}): ConnectomeGraph {
  validateGraph(full);
  const parent = full.header;
  if (parent.scope !== 'full-proofread-fafb-783' || parent.neuronCount !== 139255 || parent.edgeCount !== 15091983 || parent.synapseSites !== 54492922) throw new Error('Scientific subgraph requires the complete pinned FAFB 783 parent graph');
  const targetCount = options.neuronCount ?? 4096;
  if (!Number.isSafeInteger(targetCount) || targetCount < 1 || targetCount >= parent.neuronCount) throw new Error('Scientific subgraph neuronCount must be an integer smaller than the parent graph');
  const selected = new Uint8Array(parent.neuronCount);
  let receptorSeeds = 0, motorSeeds = 0, descendingSeeds = 0, selectedCount = 0;
  for (let index = 0; index < selected.length; index++) {
    const role = full.roles[index];
    if (role === 3 || (role === 1 && receptorSeeds < 24) || (role === 2 && descendingSeeds < 32)) {
      selected[index] = 1; selectedCount++;
      if (role === 1) receptorSeeds++;
      if (role === 2) descendingSeeds++;
      if (role === 3) motorSeeds++;
    }
  }
  if (targetCount < selectedCount) throw new Error(`Scientific subgraph needs at least ${selectedCount} neurons to preserve its declared annotation seeds`);
  const scores = new Float64Array(parent.neuronCount);
  for (let source = 0; source < selected.length; source++) {
    for (let edge = full.rowOffsets[source]; edge < full.rowOffsets[source + 1]; edge++) {
      const target = full.targets[edge];
      if (selected[source] && !selected[target]) scores[target] += full.synapseCounts[edge];
      else if (!selected[source] && selected[target]) scores[source] += full.synapseCounts[edge];
    }
  }
  const candidates: number[] = [];
  for (let index = 0; index < selected.length; index++) if (!selected[index]) candidates.push(index);
  candidates.sort((a, b) => scores[b] - scores[a] || a - b);
  for (let i = 0; selectedCount < targetCount; i++, selectedCount++) selected[candidates[i]] = 1;
  // Original IDs are sorted; retaining this order also keeps CSR targets sorted.
  const originalIndices: number[] = [];
  const remap = new Int32Array(parent.neuronCount).fill(-1);
  for (let index = 0; index < selected.length; index++) if (selected[index]) { remap[index] = originalIndices.length; originalIndices.push(index); }
  const ids = new BigUint64Array(targetCount), roles = new Uint8Array(targetCount), transmitter = new Uint8Array(targetCount), rows = new Uint32Array(targetCount + 1);
  let edgeCount = 0, synapseSites = 0;
  for (let index = 0; index < originalIndices.length; index++) {
    const original = originalIndices[index]; ids[index] = full.neuronIds[original]; roles[index] = full.roles[original]; transmitter[index] = full.transmitter[original];
    for (let edge = full.rowOffsets[original]; edge < full.rowOffsets[original + 1]; edge++) if (remap[full.targets[edge]] >= 0) { edgeCount++; synapseSites += full.synapseCounts[edge]; }
    rows[index + 1] = edgeCount;
  }
  const targets = new Uint32Array(edgeCount), counts = new Uint32Array(edgeCount);
  let cursor = 0;
  for (const original of originalIndices) {
    for (let edge = full.rowOffsets[original]; edge < full.rowOffsets[original + 1]; edge++) {
      const target = remap[full.targets[edge]];
      if (target >= 0) { targets[cursor] = target; counts[cursor++] = full.synapseCounts[edge]; }
    }
  }
  const graph: ConnectomeGraph = Object.freeze({
    header: Object.freeze({ schema: 1, release: `${parent.release} — induced ${targetCount}-neuron subgraph`, scope: 'subgraph-proofread-fafb-783', neuronCount: targetCount, edgeCount, synapseSites, sections: Object.freeze([]),
      parentScope: parent.scope, parentRelease: parent.release, parentNeuronCount: parent.neuronCount, parentEdgeCount: parent.edgeCount, parentSynapseSites: parent.synapseSites,
      selectionAlgorithm: 'role-neighborhood-v1', receptorSeeds, motorSeeds, descendingSeeds,
      selectionAssumption: 'First 24 annotation sensory afferents, every annotated motor, first 32 descending cells, then strongest bidirectional one-hop synapse-site neighborhood; ascending ID breaks ties. All induced edges retained; omitted neurons and incident connections are not simulated.' }),
    neuronIds: ids, rowOffsets: rows, targets, synapseCounts: counts, transmitter, roles,
  });
  validateGraph(graph); return graph;
}
