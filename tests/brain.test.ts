import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { BrainBackend } from '../src/contracts.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges, validateGraph } from '../src/brain/graph.ts';
import type { ConnectomeGraph, GraphSection } from '../src/brain/graph.ts';
import { lifCoefficients, SHIU_PARAMETERS, stepLIF } from '../src/brain/lif.ts';
import { buildSandboxGraph, SANDBOX_RANGES } from '../src/brain/sandbox.ts';

function fixture(): ConnectomeGraph {
  return graphFromEdges({ release: '3-cell development propagation fixture, NOT FlyWire', scope: 'fixture', neuronCount: 3,
    roles: new Uint8Array([1, 0, 3]), edges: [{ from: 0, to: 1, sites: 200 }, { from: 1, to: 2, sites: 200 }] });
}
function scientificFixture(): ScientificBackend {
  return new ScientificBackend(fixture(), { motorGroups: [{ channel: 'forward', positive: [2], negative: [] }] });
}
function encodeFixture(graph: ConnectomeGraph): ArrayBuffer {
  const arrays = [graph.neuronIds, graph.rowOffsets, graph.targets, graph.synapseCounts, graph.transmitter, graph.roles];
  const names = ['neuronIds', 'rowOffsets', 'targets', 'synapseCounts', 'transmitter', 'roles'];
  const types = ['u64', 'u32', 'u32', 'u32', 'u8', 'u8'] as const;
  let payloadStart = 1024;
  let sections: GraphSection[] = [];
  let headerBytes: Uint8Array<ArrayBuffer>;
  for (;;) {
    let offset = payloadStart;
    sections = arrays.map((array, i) => { offset = Math.ceil(offset / array.BYTES_PER_ELEMENT) * array.BYTES_PER_ELEMENT; const section = { name: names[i], dtype: types[i], byteOffset: offset, length: array.length }; offset += array.byteLength; return section; });
    headerBytes = new TextEncoder().encode(JSON.stringify({ ...graph.header, sections }));
    if (8 + headerBytes.length <= payloadStart) break;
    payloadStart *= 2;
  }
  const end = sections.at(-1)!.byteOffset + arrays.at(-1)!.byteLength;
  const buffer = new ArrayBuffer(end), bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode('BFG1')); new DataView(buffer).setUint32(4, headerBytes.length, true); bytes.set(headerBytes, 8);
  arrays.forEach((array, i) => bytes.set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength), sections[i].byteOffset));
  return buffer;
}

test('single LIF: exact passive leak and driven subthreshold solution, with explicit units', () => {
  const p = { ...SHIU_PARAMETERS, thresholdMV: 100 }, dt = .1;
  const passive = { membraneMV: -42, synapticMV: 0, refractoryUntilMs: 0 };
  const driven = { membraneMV: -52, synapticMV: 0, refractoryUntilMs: 0 };
  for (let tick = 0; tick < 100; tick++) { assert.equal(stepLIF(passive, 0, tick * dt, dt, p), false); stepLIF(driven, .1, tick * dt, dt, p); }
  assert.ok(Math.abs(passive.membraneMV - (-52 + 10 * Math.exp(-10 / 20))) < 1e-10);
  // .1 nA × 100 MOhm = 10 mV steady-state depolarization.
  assert.ok(Math.abs(driven.membraneMV - (-52 + 10 * (1 - Math.exp(-10 / 20)))) < 1e-10);
});
test('single LIF: decaying synapse analytic solution, tau equality, threshold/refractory and zero-input silence', () => {
  const state = { membraneMV: -52, synapticMV: 10, refractoryUntilMs: 0 }, p = { ...SHIU_PARAMETERS, thresholdMV: 100 };
  for (let i = 0; i < 100; i++) stepLIF(state, 0, i * .1, .1, p);
  const expected = -52 + 10 * 5 / (5 - 20) * (Math.exp(-10 / 5) - Math.exp(-10 / 20));
  assert.ok(Math.abs(state.membraneMV - expected) < 1e-10); assert.ok(Math.abs(state.synapticMV - 10 * Math.exp(-2)) < 1e-10);
  const equal = lifCoefficients(1, { ...SHIU_PARAMETERS, synapseTauMs: 20 }); assert.ok(Math.abs(equal.coupling - Math.exp(-.05) / 20) < 1e-12);
  const active = { membraneMV: -52, synapticMV: 0, refractoryUntilMs: 0 }; const spikes: number[] = [];
  for (let i = 0; i < 1000; i++) if (stepLIF(active, .2, i * .1, .1)) spikes.push((i + 1) * .1);
  const crossing = -20 * Math.log(1 - 7 / 20); assert.ok(Math.abs(spikes[0] - crossing) <= .1);
  for (let i = 1; i < spikes.length; i++) assert.ok(spikes[i] - spikes[i - 1] >= crossing + 2.2 - .1);
  const quiet = { membraneMV: -52, synapticMV: 0, refractoryUntilMs: 0 };
  for (let i = 0; i < 1000; i++) assert.equal(stepLIF(quiet, 0, i, 1), false);
  assert.throws(() => stepLIF(quiet, NaN, 0, 1));
});
test('BFG1 round-trip validates CSR, all synapse sites and exact 64-bit IDs; rejects corrupted assets', () => {
  const graph = fixture(); graph.neuronIds.set([720575940000000001n, 720575940000000002n, 720575940000000003n]);
  const bytes = encodeFixture(graph), decoded = decodeGraph(bytes);
  assert.deepEqual(decoded.neuronIds, graph.neuronIds); assert.deepEqual(decoded.targets, graph.targets);
  const corrupt = bytes.slice(0); new Uint8Array(corrupt)[0] = 0; assert.throws(() => decodeGraph(corrupt), /magic/);
  assert.throws(() => decodeGraph(bytes.slice(0, -1)), /bounds/);
  const badCount = { ...graph, header: { ...graph.header, synapseSites: 399 } }; assert.throws(() => validateGraph(badCount), /count mismatch/);
  const badTarget = { ...graph, targets: new Uint32Array([1, 3]) }; assert.throws(() => validateGraph(badTarget), /Invalid target/);
  const badRows = { ...graph, rowOffsets: new Uint32Array([0, 2, 1, 2]) }; assert.throws(() => validateGraph(badRows), /monotonic/);
  assert.throws(() => validateGraph({ ...graph, neuronIds: new BigUint64Array([1n, 1n, 2n]) }), /unique/);
  assert.throws(() => graphFromEdges({ release: 'bad duplicate fixture', scope: 'fixture', neuronCount: 2, edges: [{ from: 0, to: 1, sites: 1 }, { from: 0, to: 1, sites: 2 }] }), /sorted unique/);
});
test('scientific fixture: delayed propagation is causal and genuine motor mapping is required', async () => {
  const graph = fixture(), brain = scientificFixture(); await brain.initialize({ seed: 0, tickMs: .1 });
  await brain.stimulate({ tick: 0, currents: [{ receptorId: 'receptor:0', currentNA: 1 }] });
  await brain.step(15); // first receptor spike at 1.5 ms; no instant downstream response
  let activity = await brain.activity({ offset: 0, count: 3 }); assert.deepEqual(activity.spikes, [1, 0, 0]);
  await brain.step(18); activity = await brain.activity({ offset: 0, count: 3 }); assert.equal(activity.membraneMV[1], -52); assert.equal(activity.spikes[2], 0);
  await brain.step(1500); activity = await brain.activity({ offset: 0, count: 3 }); assert.ok(activity.spikes.every(value => value > 0)); assert.ok((await brain.readMotor()).forward > 0);
  const unmapped = new ScientificBackend(graph); await unmapped.initialize({ seed: 0, tickMs: 1 }); await unmapped.perturb({ kind: 'stimulate', id: 'neuron:2', value: 1, ticks: 100 }); await unmapped.step(100);
  assert.ok((await unmapped.activity({ offset: 2, count: 1 })).spikes[0] > 0); assert.equal((await unmapped.readMotor()).forward, 0);
  assert.match(unmapped.describeDiagnostics().motorMapping, /Unmapped/); assert.match(unmapped.descriptor().badge, /TEST FIXTURE/);
  const falseMotor = new ScientificBackend(graph, { motorGroups: [{ channel: 'forward', positive: [1], negative: [] }] }); await assert.rejects(falseMotor.initialize({ seed: 0, tickMs: 1 }), /annotation-labeled motor/);
});
test('sandbox has exactly planned populations, seeded sparse structure, and no direct receptor→motor edges', () => {
  const a = buildSandboxGraph(20261021), b = buildSandboxGraph(20261021), other = buildSandboxGraph(20261022);
  assert.equal(a.header.neuronCount, 4096); assert.deepEqual(a.targets, b.targets); assert.notDeepEqual(a.targets, other.targets);
  const covered = new Set<number>(); for (const [start, end] of Object.values(SANDBOX_RANGES)) for (let i = start; i < end; i++) { assert.equal(covered.has(i), false); covered.add(i); }
  assert.equal(covered.size, 4096); assert.equal([...a.roles].filter(role => role === 1).length, 210);
  for (let i = 0; i < 192; i++) for (let edge = a.rowOffsets[i]; edge < a.rowOffsets[i + 1]; edge++) assert.notEqual(a.roles[a.targets[edge]], 3);
  const reached = new Set([0]), pending = [0];
  for (let i = 0; i < pending.length; i++) { const source = pending[i]; for (let edge = a.rowOffsets[source]; edge < a.rowOffsets[source + 1]; edge++) if (!reached.has(a.targets[edge])) { reached.add(a.targets[edge]); pending.push(a.targets[edge]); } }
  assert.ok([...reached].some(index => a.roles[index] === 3));
});

for (const mode of ['SANDBOX', 'SCIENTIFIC development fixture'] as const) {
  test(`${mode}: real shared B0.5 stimulus→motor/plasticity/reset interface experiment`, async () => {
    const brain = mode === 'SANDBOX' ? new SandboxBackend() : scientificFixture(); const contract: BrainBackend = brain;
    await contract.initialize({ seed: 20261021, tickMs: 1 }); const before = brain.auditWeights(); assert.equal(before.baselineHash, before.workingHash);
    assert.equal((await contract.step(20)).spikes, 0); assert.deepEqual(await contract.readMotor(), { forward: 0, lateral: 0, yaw: 0, lift: 0, wingLeft: 0, wingRight: 0, proboscis: 0, reproductive: 0 });
    const receptorIds = brain.describeDiagnostics(16).receptorIds;
    await contract.stimulate({ tick: 20, currents: receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })) });
    const result = await contract.step(500); assert.equal(result.status, 'ready'); assert.ok(result.spikes > 0); assert.ok(Object.values(result.motors).some(value => value !== 0));
    const raster = brain.readRaster(); assert.equal(raster.events.length + raster.droppedEvents, result.spikes); assert.equal(raster.trackedCount, mode === 'SANDBOX' ? 4096 : 3);
    for (let i = 0; i < raster.events.length; i++) { assert.ok(raster.events[i].tick > 20 && raster.events[i].tick <= 520); if (i > 0) assert.ok(raster.events[i].tick >= raster.events[i - 1].tick); }
    await contract.setModulators({ dopamine: 1, octopamine: .5, serotonin: .2 });
    const plasticity = await contract.applyPlasticity({ reward: 1, ticks: 500 }); assert.equal(plasticity.applied, true); assert.ok(plasticity.changedSynapses > 0);
    const learned = brain.auditWeights(); assert.equal(learned.baselineHash, before.baselineHash); assert.notEqual(learned.workingHash, before.workingHash);
    const tick = brain.describeDiagnostics().tick;
    brain.setParameters({ membraneTauMs: 35, thresholdMV: -44, resistanceMOhm: 80 }); assert.equal(brain.readParameters().membraneTauMs, 35);
    await contract.perturb({ kind: 'silence', id: brain.neuronIdAt(0), value: 1, ticks: 100 }); assert.equal((await contract.inspect(brain.neuronIdAt(0))).silenced, true);
    await contract.resetToBaseline(); assert.equal(brain.describeDiagnostics().tick, tick); assert.deepEqual(brain.auditWeights(), before); assert.deepEqual(await contract.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
    assert.equal(brain.readParameters().membraneTauMs, 20); assert.equal((await contract.inspect(brain.neuronIdAt(0))).silenced, false); assert.equal((await contract.step(50)).spikes, 0);
    assert.deepEqual(brain.readRaster().events, []); assert.equal(brain.readRaster().droppedEvents, 0);
    assert.equal('restore' in contract, false); assert.equal('importWeights' in contract, false);
    await contract.dispose(); await assert.rejects(contract.step(1), /Initialize/);
  });
}
test('real backend rejects invalid/nonreceptor inputs atomically and reset removes future events/perturbations', async () => {
  const brain = scientificFixture(); await assert.rejects(brain.step(1)); await brain.initialize({ seed: 1, tickMs: 1 });
  await assert.rejects(brain.initialize({ seed: 1, tickMs: 1 }));
  await assert.rejects(brain.stimulate({ tick: 0, currents: [{ receptorId: 'receptor:0', currentNA: 1 }, { receptorId: 'neuron:2', currentNA: 1 }] }), /sensory/);
  assert.equal((await brain.step(10)).spikes, 0);
  await assert.rejects(brain.stimulate({ tick: 9, currents: [] })); await assert.rejects(brain.stimulate({ tick: 10, currents: [{ receptorId: 'neuron:0', currentNA: NaN }] }));
  for (const ticks of [-1, 0, .5, 10001, Infinity]) await assert.rejects(brain.step(ticks));
  await assert.rejects(brain.setModulators({ dopamine: .5, serotonin: 2 })); assert.equal((await brain.readModulators()).dopamine, 0);
  await assert.rejects(brain.setModulators({ toString: .5 } as unknown as { dopamine: number }), /Unknown/);
  assert.throws(() => brain.setParameters({ membraneTauMs: 50, thresholdMV: -60 })); assert.equal(brain.readParameters().membraneTauMs, 20);
  await brain.stimulate({ tick: 20, currents: [{ receptorId: 'receptor:0', currentNA: 1 }] }); await brain.perturb({ kind: 'stimulate', id: 'neuron:2', value: 1, ticks: 100 });
  await brain.resetToBaseline(); assert.equal((await brain.step(200)).spikes, 0);
});
test('graph ownership copy prevents caller mutations from changing baseline or live connectivity', async () => {
  const graph = fixture(), brain = new ScientificBackend(graph); await brain.initialize({ seed: 0, tickMs: 1 }); const before = brain.auditWeights();
  graph.synapseCounts.fill(0); graph.targets.fill(0); graph.roles.fill(3); graph.neuronIds.fill(7n);
  assert.equal(brain.neuronIdAt(0), '1'); await brain.stimulate({ tick: 0, currents: [{ receptorId: '1', currentNA: 1 }] });
  assert.ok((await brain.step(100)).spikes > 0); assert.deepEqual(brain.auditWeights(), before); assert.ok((await brain.activity({ offset: 1, count: 2 })).spikes.every(value => value > 0));
});
test('fixed-seed CPU batches and future receptor snapshots reproduce neural/motor events exactly', async () => {
  const a = scientificFixture(), b = scientificFixture();
  for (const brain of [a, b]) { await brain.initialize({ seed: 7, tickMs: .1 }); await brain.stimulate({ tick: 5, currents: [{ receptorId: '1', currentNA: .5 }] }); await brain.stimulate({ tick: 200, currents: [] }); }
  await a.step(1000); for (let i = 0; i < 100; i++) await b.step(10);
  assert.deepEqual(await a.activity({ offset: 0, count: 3 }), await b.activity({ offset: 0, count: 3 }));
  assert.deepEqual(await a.readMotor(), await b.readMotor()); assert.deepEqual(a.readRaster(), b.readRaster());
});

const fullPath = process.env.BRAINFY_FULL_GRAPH ?? new URL('../public/data/fafb-783/graph.bin', import.meta.url);
test('FULL DATA separate gate: hash/count/lookup + actual 139255-neuron interface execution, no fixture substitution', { skip: existsSync(fullPath) ? false : 'Local full graph absent; full-data gate has not run' }, async t => {
  const bytes = readFileSync(fullPath!), digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const graph = decodeGraph(Uint8Array.from(bytes).buffer);
  assert.equal(graph.header.scope, 'full-proofread-fafb-783'); assert.equal(graph.header.neuronCount, 139255); assert.equal(graph.header.edgeCount, 15091983); assert.equal(graph.header.synapseSites, 54492922);
  const brain = new ScientificBackend(graph); const contract: BrainBackend = brain;
  const init = performance.now(); await contract.initialize({ seed: 20261021, tickMs: 1 }); const initMs = performance.now() - init;
  const diagnostics = brain.describeDiagnostics(24); assert.equal(diagnostics.roles['sensory afferent / provisional receptor'], 16903); assert.equal(diagnostics.roles.motor, 106);
  assert.match(brain.descriptor().badge, /full connectome/); assert.equal(brain.neuronIndex(brain.neuronIdAt(139254)), 139254);
  const audit = brain.auditWeights(); const quiet = await contract.step(5); assert.equal(quiet.spikes, 0);
  await contract.stimulate({ tick: 5, currents: diagnostics.receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })) });
  const started = performance.now(), result = await contract.step(200), elapsed = performance.now() - started;
  assert.ok(result.spikes > 0); assert.deepEqual(result.motors, { forward: 0, lateral: 0, yaw: 0, lift: 0, wingLeft: 0, wingRight: 0, proboscis: 0, reproductive: 0 });
  await contract.setModulators({ dopamine: 1 }); const plasticity = await contract.applyPlasticity({ reward: 1, ticks: 200 }); assert.equal(plasticity.applied, true);
  assert.equal(brain.auditWeights().baselineHash, audit.baselineHash); await contract.resetToBaseline(); assert.deepEqual(brain.auditWeights(), audit);
  t.diagnostic(JSON.stringify({ hash: digest, initMs, stepTicks: 200, tickMs: 1, elapsedMs: elapsed, ticksPerWallSecond: 200000 / elapsed, simulatedSecondsPerWallSecond: 200 / elapsed, spikes: result.spikes, plasticityChanged: plasticity.changedSynapses, memoryBytes: diagnostics.memoryBytes, motorMap: diagnostics.motorMapping }));
  await contract.dispose();
});
