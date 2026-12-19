import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges } from '../src/brain/graph.ts';
import { neuralRecordingCSV, neuralRecordingJSON } from '../src/replay/neural-recording.ts';
import type { RpcRequest, RpcResponse } from '../src/runtime/protocol.ts';

const pairGraph = () => graphFromEdges({ release: 'neural export timing fixture, not FAFB', scope: 'fixture', neuronCount: 2,
  neuronIds: new BigUint64Array([720575940000000001n, 720575940000000002n]),
  roles: new Uint8Array([1, 0]), edges: [{ from: 0, to: 1, sites: 1 }] });

test('complete neural recording retains every exact spike tick and all neuron states at its declared cadence', async () => {
  const brain = new SandboxBackend(), peer = new SandboxBackend();
  await brain.initialize({ seed: 20261023, tickMs: .5 }); await peer.initialize({ seed: 20261023, tickMs: .5 });
  try {
    const start = brain.startNeuralRecording({ snapshotEveryTicks: 10 }); assert.equal(start.snapshots, 1);
    assert.throws(() => brain.exportNeuralRecording(), /Stop recording/);
    assert.throws(() => brain.startNeuralRecording(), /Stop the active/);
    const receptors = brain.describeDiagnostics(16).receptorIds;
    const stimulus = { tick: 0, currents: receptors.map(receptorId => ({ receptorId, currentNA: 1 })) };
    await brain.stimulate(stimulus); await peer.stimulate(stimulus);
    const actual = await brain.step(50), control = await peer.step(50);
    assert.deepEqual(actual, control, 'observer cannot change actual LIF propagation or motors');
    assert.deepEqual(brain.auditWeights(), peer.auditWeights());
    assert.equal(brain.stopNeuralRecording()!.exactSpikeTicks, 50);
    const recording = brain.exportNeuralRecording(), events = recording.events.filter(event => event.reason === 'tick');
    assert.equal(recording.metadata.neuronCount, 4096); assert.equal(recording.metadata.tickMs, .5); assert.equal(recording.metadata.seed, 20261023);
    assert.deepEqual(events.map(event => event.tick), Array.from({ length: 50 }, (_, i) => i + 1));
    assert.equal(events.reduce((sum, event) => sum + event.spikes!.length, 0), actual.spikes);
    const counts = new Uint32Array(4096); for (const event of events) for (const index of event.spikes!) counts[index]++;
    assert.deepEqual(counts, brain.readSpikeCounts().counts);
    const states = recording.events.filter(event => event.state);
    assert.deepEqual(states.map(event => event.tick), [0, 10, 20, 30, 40, 50, 50]);
    const state = states.at(-1)!.state!;
    assert.equal(state.membraneMV.length, 4096); assert.equal(state.synapticMV.length, 4096);
    assert.equal(state.refractoryUntilMs.length, 4096); assert.equal(state.lastSpikeTick.length, 4096);
    assert.equal(state.cumulativeSpikeCounts.length, 4096); assert.equal(state.firingRateHz.length, 4096); assert.equal(state.externalCurrentNA.length, 4096);
    assert.deepEqual(Array.from(state.membraneMV), (await brain.activity({ offset: 0, count: 4096 })).membraneMV);
    assert.deepEqual(state.cumulativeSpikeCounts, counts); assert.equal(state.delayedSpikeRing.length, state.delayTicks + 1);
    const membrane = state.membraneMV[0], id = recording.metadata.neuronIds[0]; state.membraneMV[0] = 999; recording.metadata.neuronIds[0] = 7n;
    assert.equal((await brain.inspect(brain.neuronIdAt(0))).membraneMV, membrane);
    const fresh = brain.exportNeuralRecording(); assert.equal(fresh.events.at(-1)!.state!.membraneMV[0], membrane); assert.equal(fresh.metadata.neuronIds[0], id);
  } finally { await brain.dispose(); await peer.dispose(); }
});

test('actual STDP changes export complete sparse working deltas; reset records exact zero-delta baseline at the same tick', async () => {
  const brain = new ScientificBackend(pairGraph()); await brain.initialize({ seed: 9, tickMs: 1 });
  try {
    const baseline = brain.auditWeights(); brain.startNeuralRecording({ snapshotEveryTicks: 1 });
    await brain.perturb({ kind: 'stimulate', id: brain.neuronIdAt(0), value: 100, ticks: 1 }); await brain.step(1);
    await brain.step(9); await brain.perturb({ kind: 'stimulate', id: brain.neuronIdAt(1), value: 100, ticks: 1 }); await brain.step(1);
    await brain.setModulators({ dopamine: 1 }); const learned = await brain.applyPlasticity({ reward: 1, ticks: 11 }); assert.equal(learned.changedSynapses, 1);
    const learnedAudit = brain.auditWeights(); await brain.resetToBaseline(); brain.stopNeuralRecording();
    const record = brain.exportNeuralRecording(), update = record.events.find(event => event.reason === 'plasticity')!, reset = record.events.find(event => event.reason === 'reset')!;
    assert.equal(update.tick, 11); assert.equal(reset.tick, 11); assert.ok(reset.sequence > update.sequence);
    assert.deepEqual(update.weights!.edgeIndices, new Uint32Array([0])); assert.deepEqual(update.weights!.sourceIndices, new Uint32Array([0])); assert.deepEqual(update.weights!.targetIndices, new Uint32Array([1]));
    assert.equal(update.weights!.baselineMV[0], Math.fround(.275)); assert.ok(update.weights!.workingMV[0] > update.weights!.baselineMV[0]);
    assert.equal(update.weights!.baselineHash, baseline.baselineHash); assert.equal(update.weights!.workingHash, learnedAudit.workingHash);
    assert.equal(reset.weights!.changedSynapses, 0); assert.equal(reset.weights!.edgeIndices.length, 0); assert.equal(reset.weights!.workingHash, baseline.workingHash);
    assert.deepEqual(Array.from(reset.state!.cumulativeSpikeCounts), [0, 0]); assert.deepEqual(Array.from(reset.state!.synapticMV), [0, 0]);
    assert.deepEqual(brain.auditWeights(), baseline);
    update.weights!.workingMV[0] = 1e6; update.weights!.baselineMV[0] = 1e6;
    assert.deepEqual(brain.auditWeights(), baseline, 'study arrays cannot write private live or installed buffers');
    assert.equal(brain.exportNeuralRecording().events.find(event => event.reason === 'plasticity')!.weights!.workingHash, learnedAudit.workingHash);
    const json = JSON.parse(neuralRecordingJSON(brain.exportNeuralRecording()));
    assert.equal(json.metadata.neuronIds[0], '720575940000000001'); assert.equal(json.events[0].state.lastSpikeTick[0], null);
    const csv = await new Blob(neuralRecordingCSV(brain.exportNeuralRecording())).text();
    assert.match(csv, /refractory_until_ms/); assert.match(csv, /720575940000000001/); assert.match(csv, /weight-state/); assert.match(csv, /neuron,/); assert.match(csv, /spike,/); assert.match(csv, /equal installed baseline/);
  } finally { await brain.dispose(); }
});

test('starting a neural study after learning captures pre-existing working deltas; budget exhaustion stops visibly without dropped continuation', async () => {
  const brain = new ScientificBackend(pairGraph()); await brain.initialize({ seed: 9, tickMs: 1 });
  try {
    await brain.perturb({ kind: 'stimulate', id: brain.neuronIdAt(0), value: 100, ticks: 1 }); await brain.step(1);
    await brain.step(9); await brain.perturb({ kind: 'stimulate', id: brain.neuronIdAt(1), value: 100, ticks: 1 }); await brain.step(1);
    await brain.setModulators({ dopamine: 1 }); await brain.applyPlasticity({ reward: 1, ticks: 11 });
    brain.startNeuralRecording(); brain.stopNeuralRecording();
    assert.equal(brain.exportNeuralRecording().events[0].weights!.changedSynapses, 1);
    const status = brain.startNeuralRecording({ maxBytes: 11000, snapshotEveryTicks: 1 });
    if (status.active) await brain.step(50);
    const truncated = brain.readNeuralRecordingStatus()!;
    assert.equal(truncated.active, false); assert.equal(truncated.truncated, true); assert.match(truncated.reason!, /budget/);
    const before = brain.exportNeuralRecording(); await brain.step(10);
    assert.deepEqual(brain.readNeuralRecordingStatus(), truncated); assert.deepEqual(brain.exportNeuralRecording(), before);
    const tiny = brain.startNeuralRecording({ maxBytes: 1024 }); assert.equal(tiny.truncated, true); assert.equal(tiny.events, 0);
    assert.throws(() => brain.startNeuralRecording({ snapshotEveryTicks: 0 }));
  } finally { await brain.dispose(); }
});

test('real complete 139255-cell scientific graph exports all neurons and preserved source provenance', async () => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const hash = createHash('sha256').update(bytes).digest('hex'); assert.equal(hash, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const brain = new ScientificBackend(decodeGraph(Uint8Array.from(bytes).buffer)); await brain.initialize({ seed: 20261023, tickMs: 1 });
  try {
    const baseline = brain.auditWeights(); brain.startNeuralRecording({ snapshotEveryTicks: 2, assetHash: hash });
    const receptors = brain.describeDiagnostics(24).receptorIds;
    await brain.stimulate({ tick: 0, currents: receptors.map(receptorId => ({ receptorId, currentNA: 1 })) });
    const actual = await brain.step(4); brain.stopNeuralRecording(); const record = brain.exportNeuralRecording();
    assert.equal(record.metadata.scope, 'full-proofread-fafb-783'); assert.equal(record.metadata.neuronCount, 139255); assert.equal(record.metadata.edgeCount, 15091983); assert.equal(record.metadata.assetHash, hash);
    assert.equal(record.status.truncated, false); assert.equal(record.status.exactSpikeTicks, 4); assert.equal(record.status.spikeEvents, actual.spikes);
    assert.equal(record.events.at(-1)!.state!.synapticMV.length, 139255); assert.equal(record.metadata.neuronIds[139254], brain.readSpikeCounts().neuronIds[139254]);
    assert.deepEqual(brain.auditWeights(), baseline);
  } finally { await brain.dispose(); }
});

test('actual worker exposes bounded read-only neural study methods and binds verified scientific graph hash', async context => {
  let receive: (event: MessageEvent<RpcRequest>) => void = () => {};
  const pending = new Map<number, (response: RpcResponse) => void>(); let next = 1;
  const taskGlobal = globalThis as unknown as { self?: unknown }, previous = taskGlobal.self;
  taskGlobal.self = { addEventListener(_type: string, callback: typeof receive) { receive = callback; }, postMessage(response: RpcResponse) { pending.get(response.requestId)!(response); pending.delete(response.requestId); } };
  context.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => new Response(await readFile(new URL(`../public${new URL(String(url)).pathname}`, import.meta.url))));
  async function request(command: string, payload: unknown, brainId?: string): Promise<any> {
    const requestId = next++, response = new Promise<RpcResponse>(resolve => pending.set(requestId, resolve));
    receive({ data: { requestId, command, payload, brainId } } as MessageEvent<RpcRequest>); const result = await response;
    if (!result.ok) throw new Error(result.error.message); return result.result;
  }
  const call = (id: string, method: string, payload: unknown = null) => request('call', { method, payload }, id);
  try {
    await import('../src/runtime/brain.worker.ts');
    for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) {
      await request('create', { mode, seed: 20261023, tickMs: 1, assetBase: 'http://127.0.0.1/' }, mode);
      await call(mode, 'startNeuralRecording', { snapshotEveryTicks: 100 });
      const batch = await request('advance', { ids: [{ flyId: 'body', brainId: mode }], ticks: 3, captureSpikes: true });
      assert.equal((await call(mode, 'readNeuralRecordingStatus')).exactSpikeTicks, 3);
      await call(mode, 'resetToBaseline'); await call(mode, 'stopNeuralRecording'); const record = await call(mode, 'exportNeuralRecording');
      assert.equal(record.metadata.assetHash, mode === 'SCIENTIFIC' ? 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c' : null);
      assert.equal(record.metadata.neuronCount, mode === 'SCIENTIFIC' ? 139255 : 4096);
      assert.deepEqual(record.events.filter((event: any) => event.reason === 'tick').map((event: any) => Array.from(event.spikes)), batch.frames.map((frame: any) => frame.spikes.body));
      await assert.rejects(call(mode, 'importNeuralRecording', record), /forbidden/);
      await call(mode, 'dispose');
    }
  } finally { if (previous === undefined) delete taskGlobal.self; else taskGlobal.self = previous; }
});
