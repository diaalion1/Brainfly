import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { BrainBackend } from '../src/contracts.ts';
import { ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges, validateGraph } from '../src/brain/graph.ts';
import { buildScientificSubgraph } from '../src/brain/subgraph.ts';
import { buildSandboxGraph } from '../src/brain/sandbox.ts';
import { ZERO_MOTORS } from '../src/brain-stubs.ts';

// Required real data: no synthetic/fixture substitute or skipped full-data check.
const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
const expectedHash = 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c';
assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedHash);
const parentBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const full = decodeGraph(parentBuffer);
const subgraph = buildScientificSubgraph(full);

test('scientific LOD deterministically selects real annotated neurons and retains every induced edge/site', () => {
  const again = buildScientificSubgraph(full), larger = buildScientificSubgraph(full, { neuronCount: 8192 });
  assert.equal(subgraph.header.scope, 'subgraph-proofread-fafb-783'); assert.equal(subgraph.header.neuronCount, 4096);
  assert.equal(subgraph.header.parentNeuronCount, 139255); assert.equal(subgraph.header.parentEdgeCount, 15091983); assert.equal(subgraph.header.parentSynapseSites, 54492922);
  assert.equal(subgraph.header.receptorSeeds, 24); assert.equal(subgraph.header.motorSeeds, 106); assert.equal(subgraph.header.descendingSeeds, 32);
  for (const key of ['neuronIds', 'rowOffsets', 'targets', 'synapseCounts', 'roles', 'transmitter'] as const) assert.deepEqual(subgraph[key], again[key]);
  const fullIndex = new Map([...full.neuronIds].map((id, index) => [id, index]));
  const selected = new Map([...subgraph.neuronIds].map((id, index) => [fullIndex.get(id)!, index]));
  const largerIds = new Set(larger.neuronIds);
  let cursor = 0, sites = 0, motors = 0;
  for (let index = 0; index < subgraph.neuronIds.length; index++) {
    const original = fullIndex.get(subgraph.neuronIds[index]); assert.notEqual(original, undefined);
    assert.ok(largerIds.has(subgraph.neuronIds[index]), 'larger budget retains the smaller deterministic selection');
    assert.equal(subgraph.roles[index], full.roles[original!]); assert.equal(subgraph.transmitter[index], full.transmitter[original!]);
    if (subgraph.roles[index] === 3) motors++;
    assert.equal(subgraph.rowOffsets[index], cursor);
    for (let edge = full.rowOffsets[original!]; edge < full.rowOffsets[original! + 1]; edge++) {
      const target = selected.get(full.targets[edge]);
      if (target === undefined) continue;
      assert.equal(subgraph.targets[cursor], target); assert.equal(subgraph.synapseCounts[cursor], full.synapseCounts[edge]);
      sites += full.synapseCounts[edge]; cursor++;
    }
    assert.equal(subgraph.rowOffsets[index + 1], cursor);
  }
  for (let index = 0; index < full.roles.length; index++) if (full.roles[index] === 3) assert.ok(selected.has(index), 'every real annotation motor remains present');
  assert.equal(motors, 106); assert.equal(cursor, subgraph.header.edgeCount); assert.equal(sites, subgraph.header.synapseSites);
  assert.ok(cursor > 0 && cursor < full.header.edgeCount); assert.ok(sites > 0 && sites < full.header.synapseSites);
  assert.equal(createHash('sha256').update(new Uint8Array(parentBuffer)).digest('hex'), expectedHash, 'selection never writes the parent data');
});

test('scientific LOD rejects synthetic/fixture parents, invalid budgets and false provenance', () => {
  assert.throws(() => buildScientificSubgraph(buildSandboxGraph(20261021)), /complete pinned FAFB/);
  const fixture = graphFromEdges({ release: 'Not FlyWire', scope: 'fixture', neuronCount: 3, edges: [] });
  assert.throws(() => buildScientificSubgraph(fixture), /complete pinned FAFB/);
  for (const neuronCount of [0, 1.5, Infinity, 139255, 139256]) assert.throws(() => buildScientificSubgraph(full, { neuronCount }), /integer smaller|at least/);
  assert.throws(() => buildScientificSubgraph(full, { neuronCount: 161 }), /at least 162/);
  assert.throws(() => validateGraph({ ...subgraph, header: { ...subgraph.header, parentNeuronCount: 4096 } }), /subgraph provenance/);
});

test('real scientific subgraph uses the shared stimulus/plasticity/reset contract, with isolated RAM and truthful zero body mapping', async t => {
  const backend = new ScientificBackend(subgraph), peer = new ScientificBackend(subgraph), complete = new ScientificBackend(full);
  const brain: BrainBackend = backend;
  for (const candidate of [backend, peer, complete]) await candidate.initialize({ seed: 20261021, tickMs: 1 });
  try {
    const descriptor = brain.descriptor(), diagnostics = backend.describeDiagnostics(24);
    assert.equal(descriptor.mode, 'SCIENTIFIC'); assert.equal(descriptor.badge, 'SCIENTIFIC (subgraph)'); assert.equal(descriptor.neuronCount, 4096);
    assert.ok(descriptor.capabilities.includes('scientific-induced-subgraph'));
    assert.ok(descriptor.approximations.some(value => value.includes('4096 of 139255')));
    assert.match(descriptor.release!, /subgraph/); assert.equal(diagnostics.scope, 'subgraph-proofread-fafb-783');
    assert.match(diagnostics.motorMapping, /Unmapped/); assert.equal(diagnostics.roles.motor, 106);
    const baseline = backend.auditWeights(), peerBaseline = peer.auditWeights(), completeBaseline = complete.auditWeights();
    assert.equal((await brain.step(5)).spikes, 0);
    await brain.stimulate({ tick: 5, currents: diagnostics.receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })) });
    const result = await brain.step(200); assert.ok(result.spikes > 0); assert.deepEqual(await brain.readMotor(), ZERO_MOTORS);
    assert.equal(backend.readRaster().events.length + backend.readRaster().droppedEvents, result.spikes);
    await brain.setModulators({ dopamine: 1, octopamine: .5, serotonin: .25 });
    assert.deepEqual(await brain.readModulators(), { dopamine: 1, octopamine: .5, serotonin: .25 });
    const plasticity = await brain.applyPlasticity({ reward: 1, ticks: 200 }); assert.equal(plasticity.applied, true); assert.ok(plasticity.changedSynapses > 0);
    const learned = backend.auditWeights(); assert.equal(learned.baselineHash, baseline.baselineHash); assert.notEqual(learned.workingHash, baseline.workingHash);
    assert.deepEqual(peer.auditWeights(), peerBaseline); assert.equal(peer.describeDiagnostics().tick, 0); assert.equal((await peer.step(5)).spikes, 0);
    assert.deepEqual(complete.auditWeights(), completeBaseline); assert.equal(complete.describeDiagnostics().tick, 0);
    assert.equal(complete.descriptor().badge, 'SCIENTIFIC — full connectome, assumptions active (see Assumptions panel).');
    assert.equal(complete.descriptor().neuronCount, 139255);
    await brain.resetToBaseline(); assert.deepEqual(backend.auditWeights(), baseline); assert.equal(backend.describeDiagnostics().tick, 205);
    assert.deepEqual(await brain.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 }); assert.deepEqual(await brain.readMotor(), ZERO_MOTORS);
    assert.deepEqual(backend.readRaster().events, []); assert.equal((await brain.step(50)).spikes, 0);
    t.diagnostic(JSON.stringify({ scope: diagnostics.scope, neurons: diagnostics.neuronCount, edges: diagnostics.edgeCount, synapseSites: diagnostics.synapseSites, spikes: result.spikes, changedSynapses: plasticity.changedSynapses, motorMapping: diagnostics.motorMapping }));
  } finally { await Promise.all([backend.dispose(), peer.dispose(), complete.dispose()]); }
});
