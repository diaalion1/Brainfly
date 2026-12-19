import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges } from '../src/brain/graph.ts';
import { StatePlayer, StateRecorder, verifyRecording } from '../src/replay/recording.ts';
import { validateSceneRecording } from '../src/replay/scene-validation.ts';
import { decodeNumeric, encodeNumeric, inspectRecordedNeuron, numericEncodingByteEstimate, recordedNumericAt, validateIntegratedNeuralState } from '../src/replay/integrated-neural.ts';
import type { NeuralReplayCapture, NeuralReplayPacket } from '../src/replay/integrated-neural.ts';
import { WorldPhysics, ParticleScentField } from '../src/world/index.ts';
import type { RpcRequest, RpcResponse } from '../src/runtime/protocol.ts';
import { BrainWorkerPool } from '../src/runtime/worker-client.ts';

function channels(packet: NeuralReplayPacket) { return { neuralMetadata: packet.metadata, neural: { schema: packet.schema, brains: packet.brains } }; }

test('compact neural bytes preserve every IEEE bit, never-spiked infinity, uint64 IDs and bounded scalar reads', () => {
  for (const array of [new Float64Array([1 / 3, -0, -Infinity, Number.MIN_VALUE]), new Float32Array([1 / 3, -0, -Infinity]), new Uint32Array([0, 0xffffffff, 71]), new Uint8Array([0, 255, 42]), new BigUint64Array([0n, 720575940000000001n, 0xffffffffffffffffn])]) {
    const encoded = encodeNumeric(array), decoded = decodeNumeric(JSON.parse(JSON.stringify(encoded)));
    assert.deepEqual(new Uint8Array(decoded.buffer), new Uint8Array(array.buffer));
    for (let index = 0; index < array.length; index++) assert.ok(Object.is(recordedNumericAt(encoded, index), array[index]));
  }
  assert.throws(() => decodeNumeric({ type: 'f64', length: 2, base64: 'AAAA' }), /Malformed/);
});

test('lossless word runs preserve signed zeros, float mantissas, infinities and uint64 values, with raw fallback and strict run validation', () => {
  const exact = new Float64Array(512); exact.fill(-52); exact.fill(-0, 64, 128); exact.fill(0, 128, 192); exact.fill(-Infinity, 192, 256); exact.fill(1 / 3, 256);
  const payload = encodeNumeric(exact); assert.equal(payload.encoding, 'rle'); assert.ok(payload.base64.length < exact.byteLength / 10);
  assert.ok(numericEncodingByteEstimate(exact) >= JSON.stringify(payload).length * 2);
  assert.deepEqual(new Uint8Array(decodeNumeric(payload).buffer), new Uint8Array(exact.buffer));
  for (const index of [0, 63, 64, 127, 128, 191, 192, 255, 256, 511]) assert.ok(Object.is(recordedNumericAt(payload, index), exact[index]));
  const idWords = new BigUint64Array(100).fill(720575940000000001n), ids = encodeNumeric(idWords);
  assert.equal(ids.encoding, 'rle'); assert.equal(recordedNumericAt(ids, 99), 720575940000000001n); assert.deepEqual(decodeNumeric(ids), idWords);
  for (const values of [new Float32Array(100).fill(Math.fround(1 / 3)), new Uint32Array(100).fill(0xffffffff), new Uint8Array(100).fill(255)]) { const encoded = encodeNumeric(values); assert.equal(encoded.encoding, 'rle'); assert.deepEqual(decodeNumeric(encoded), values); }
  const distinct = encodeNumeric(new Uint32Array(Array.from({ length: 100 }, (_, index) => index))); assert.equal(distinct.encoding, undefined);
  assert.deepEqual(decodeNumeric(distinct), new Uint32Array(Array.from({ length: 100 }, (_, index) => index)));
  const raw = { type: 'f64' as const, length: 2, base64: Buffer.from(new Float64Array([-52, -52]).buffer).toString('base64') };
  assert.deepEqual(decodeNumeric(raw), new Float64Array([-52, -52]), 'existing uncompressed recordings remain readable');
  const corruptRun = (count: number) => { const bytes = Uint8Array.from(atob(payload.base64), value => value.charCodeAt(0)); new DataView(bytes.buffer).setUint32(0, count, true); return { ...payload, base64: Buffer.from(bytes).toString('base64') }; };
  for (const candidate of [corruptRun(0), corruptRun(100000), corruptRun(1), { ...payload, length: 513 }, { ...payload, base64: payload.base64.slice(4) }, { ...payload, encoding: 'unknown' }]) assert.throws(() => decodeNumeric(candidate as any), /recorded numeric|Recorded numeric/);
  assert.throws(() => decodeNumeric({ ...payload, length: 100000000 }), /expansion exceeds/);
});

test('integrated multi-brain scene frames scrub exact full neural state and physics without re-running either', async () => {
  const first = new SandboxBackend(), second = new SandboxBackend(), control = new SandboxBackend();
  await first.initialize({ seed: 20261024, tickMs: 1 }); await second.initialize({ seed: 7, tickMs: 1 }); await control.initialize({ seed: 20261024, tickMs: 1 });
  const world = new WorldPhysics(), scent = new ParticleScentField({ seed: 1 }), recorder = new StateRecorder(16 * 1048576);
  for (const [index, id] of ['fly:1', 'fly:2'].entries()) world.spawn({ id, sex: 'female', birthMode: 'SANDBOX', structureSeed: 1, position: { x: index * .005, y: .0007, z: 0 } });
  recorder.start(1, 0);
  try {
    const current = { tick: 0, currents: [{ receptorId: first.neuronIdAt(0), currentNA: 1 }] };
    await first.stimulate(current); await control.stimulate(current);
    const expected: unknown[] = [];
    for (let tick = 1; tick <= 30; tick++) {
      const a = await first.step(1), b = await second.step(1), c = await control.step(1); assert.deepEqual(a, c, 'capture never alters the neural trajectory');
      world.step(.001, { 'fly:1': a.motors, 'fly:2': b.motors });
      recorder.spikes({ tick, flies: { 'fly:1': first.readCurrentSpikes(), 'fly:2': second.readCurrentSpikes() }, localTicks: { 'fly:1': a.lastTick, 'fly:2': b.lastTick } });
      if (tick % 10) continue;
      const captureA = first.captureNeuralReplay(recorder.remainingBytes), captureB = second.captureNeuralReplay(recorder.remainingBytes);
      const packet: NeuralReplayPacket = { schema: 'brainfly-integrated-neural-v1', metadata: { 'fly:1': captureA.metadata, 'fly:2': captureB.metadata }, brains: { 'fly:1': captureA.snapshot, 'fly:2': captureB.snapshot } };
      const state = { bodies: world.bodies(), objects: world.objectStates(), particles: scent.particles(), sources: scent.sources(), chemicals: scent.chemicals(), markers: [], ...channels(packet) };
      assert.doesNotThrow(() => validateIntegratedNeuralState(state, ['fly:1', 'fly:2']));
      assert.equal(recorder.capture(tick, tick * 2, 'SANDBOX', state), true);
      expected.push(structuredClone(state));
      assert.deepEqual(decodeNumeric(captureA.snapshot.state.cumulativeSpikeCounts), first.readSpikeCounts().counts);
      assert.deepEqual(Array.from(decodeNumeric(captureA.snapshot.state.membraneMV) as Float64Array), (await first.activity({ offset: 0, count: 4096 })).membraneMV);
      assert.deepEqual(captureA.snapshot.motors, a.motors);
    }
    const recording = recorder.stop(); assert.doesNotThrow(() => validateSceneRecording(recording));
    assert.equal(Object.hasOwn(recording.frames[1]!.values, 'neuralMetadata'), false, 'unchanged IDs and roles are stored once, not per-frame');
    const player = new StatePlayer(JSON.parse(JSON.stringify(recording)));
    const liveTick = first.describeDiagnostics().tick, baseline = first.auditWeights();
    for (const index of [2, 0, 1, 2]) {
      const stored = player.seek(index); assert.deepEqual(stored, expected[index]);
      const neuron = inspectRecordedNeuron(stored, 'fly:1', 0);
      assert.equal(neuron.tick, (index + 1) * 10); assert.equal(neuron.index, 0); assert.equal(neuron.id, first.neuronIdAt(0));
      assert.equal(player.frame()!.spikes.length, 10); assert.equal(player.frame()!.spikes.at(-1)!.localTicks!['fly:1'], neuron.tick);
    }
    assert.equal(first.describeDiagnostics().tick, liveTick); assert.deepEqual(first.auditWeights(), baseline);
    const tampered = structuredClone(recording) as any; tampered.frames[1].values.neural.brains['fly:1'].state.membraneMV.base64 = 'X' + tampered.frames[1].values.neural.brains['fly:1'].state.membraneMV.base64.slice(1);
    assert.equal(verifyRecording(tampered).passed, false); assert.throws(() => new StatePlayer(tampered), /Recording differs/);
    for (const name of ['stimulate', 'restoreWeights', 'stepPhysics', 'resetToBaseline']) assert.equal(name in player, false);
  } finally { await first.dispose(); await second.dispose(); await control.dispose(); }
});

test('full installed scientific graph has all 139255 neuron states and provenance; insufficient budgets reject before copying', async () => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const graph = decodeGraph(Uint8Array.from(bytes).buffer);
  const brain = new ScientificBackend(graph); await brain.initialize({ seed: 1, tickMs: 1 });
  try {
    const before = brain.describeDiagnostics().tick;
    assert.throws(() => brain.captureNeuralReplay(1024), /remaining recording budget/); assert.equal(brain.describeDiagnostics().tick, before);
    const capture = brain.captureNeuralReplay(64 * 1048576), packet: NeuralReplayPacket = { schema: 'brainfly-integrated-neural-v1', metadata: { fly: capture.metadata }, brains: { fly: capture.snapshot } };
    assert.equal(capture.metadata.neuronCount, 139255); assert.equal(capture.metadata.scope, 'full-proofread-fafb-783');
    assert.ok(brain.neuralReplayByteEstimate() >= JSON.stringify(capture).length * 2);
    const recorded = channels(packet); assert.doesNotThrow(() => validateIntegratedNeuralState(recorded, ['fly']));
    for (const index of [0, 69627, 139254]) {
      const cell = inspectRecordedNeuron(recorded, 'fly', index); assert.equal(cell.id, graph.neuronIds[index].toString()); assert.equal(cell.membraneMV, -52); assert.equal(cell.lastSpikeTick, null); assert.equal(cell.spikeCount, 0);
    }
  } finally { await brain.dispose(); }
});

test('three full scientific brains retain multiple compact exact scene snapshots within 128 MiB, with conservative preflight estimates', async context => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)), graph = decodeGraph(Uint8Array.from(bytes).buffer);
  const brains = [new ScientificBackend(graph), new ScientificBackend(graph), new ScientificBackend(graph)], world = new WorldPhysics(), scent = new ParticleScentField({ seed: 1 });
  const recorder = new StateRecorder(128 * 1048576); recorder.start(1, 0);
  try {
    for (const [index, brain] of brains.entries()) {
      await brain.initialize({ seed: index + 1, tickMs: 1 });
      world.spawn({ id: `fly:${index}`, sex: 'female', birthMode: 'SCIENTIFIC', structureSeed: index + 1, position: { x: (index - 1) * .004, y: .0007, z: 0 } });
      await brain.stimulate({ tick: 0, currents: brain.describeDiagnostics(8).receptorIds.map(receptorId => ({ receptorId, currentNA: .1 + index * .1 })) });
    }
    let tick = 0;
    for (const step of [0, 1, 1, 2, 4, 8, 16]) {
      for (let at = 0; at < step; at++) {
        const motors: Record<string, Awaited<ReturnType<ScientificBackend['readMotor']>>> = {}, spikes: Record<string, readonly number[]> = {}, localTicks: Record<string, number> = {};
        for (const [index, brain] of brains.entries()) { const result = await brain.step(1); motors[`fly:${index}`] = result.motors; spikes[`fly:${index}`] = brain.readCurrentSpikes(); localTicks[`fly:${index}`] = result.lastTick; }
        tick++; world.step(.001, motors); recorder.spikes({ tick, flies: spikes, localTicks });
      }
      const packet: NeuralReplayPacket = { schema: 'brainfly-integrated-neural-v1', metadata: {}, brains: {} }, metadata = packet.metadata as Record<string, any>, snapshots = packet.brains as Record<string, any>;
      const estimate = brains.reduce((sum, brain) => sum + brain.neuralReplayByteEstimate(), 4096);
      assert.ok(estimate < recorder.remainingBytes, 'compressed preflight does not falsely reject at raw full-brain size');
      for (const [index, brain] of brains.entries()) { const capture = brain.captureNeuralReplay(recorder.remainingBytes); metadata[`fly:${index}`] = capture.metadata; snapshots[`fly:${index}`] = capture.snapshot; }
      assert.ok(estimate >= JSON.stringify(packet).length * 2);
      const state = { bodies: world.bodies(), objects: [], particles: [], sources: [], chemicals: scent.chemicals(), markers: [], ...channels(packet) };
      assert.equal(recorder.capture(tick, tick + recorder.stats().frames, 'SCIENTIFIC full', state), true);
      for (const [index, brain] of brains.entries()) assert.deepEqual(decodeNumeric(snapshots[`fly:${index}`].state.cumulativeSpikeCounts), brain.readSpikeCounts().counts);
    }
    const recording = recorder.stop(); assert.equal(recording.frameCount, 7); assert.equal(recording.truncated, false); assert.ok(recorder.stats().estimatedBytes < 64 * 1048576);
    context.diagnostic(`Three full 139255-cell brains: ${recording.frameCount} exact stored frames through tick ${tick}, ${(recorder.stats().estimatedBytes / 1048576).toFixed(2)} MiB conservative payload accounting within 128 MiB, ${(brains.reduce((sum, brain) => sum + brain.neuralReplayByteEstimate(), 4096) / 1048576).toFixed(2)} MiB final all-brain preflight.`);
    assert.doesNotThrow(() => validateSceneRecording(recording)); const player = new StatePlayer(recording);
    for (const frame of [0, 3, 6, 1]) { const state = player.seek(frame); for (let fly = 0; fly < 3; fly++) { const cell = inspectRecordedNeuron(state, `fly:${fly}`, 139254); assert.equal(cell.tick, recording.frames[frame]!.tick); assert.equal(cell.id, graph.neuronIds[139254].toString()); } }
    const tampered = structuredClone(recording) as any, neural = tampered.frames[0].values.neural.brains['fly:0'].state.membraneMV;
    assert.equal(neural.encoding, 'rle'); neural.base64 = 'A' + neural.base64.slice(1); assert.equal(verifyRecording(tampered).passed, false);
  } finally { for (const brain of brains) await brain.dispose(); }
});

test('integrated sparse weight observations follow actual plasticity and reset while leaving immutable baseline intact', async () => {
  const graph = graphFromEdges({ release: 'integrated replay timing fixture', scope: 'fixture', neuronCount: 2, neuronIds: new BigUint64Array([1n, 2n]), roles: new Uint8Array([1, 0]), edges: [{ from: 0, to: 1, sites: 1 }] });
  const brain = new ScientificBackend(graph); await brain.initialize({ seed: 1, tickMs: 1 });
  try {
    const initial = brain.captureNeuralReplay(); assert.equal(initial.snapshot.weights.changedSynapses, 0);
    await brain.perturb({ kind: 'stimulate', id: '1', value: 100, ticks: 1 }); await brain.step(10);
    await brain.perturb({ kind: 'stimulate', id: '2', value: 100, ticks: 1 }); await brain.step(1);
    await brain.setModulators({ dopamine: 1 }); await brain.applyPlasticity({ reward: 1, ticks: 11 });
    const learned = brain.captureNeuralReplay(); assert.equal(learned.snapshot.weights.changedSynapses, 1);
    assert.ok(Number(recordedNumericAt(learned.snapshot.weights.workingMV, 0)) > Number(recordedNumericAt(learned.snapshot.weights.baselineMV, 0)));
    assert.equal(learned.snapshot.weights.workingHash, brain.auditWeights().workingHash);
    assert.throws(() => { (learned.snapshot.weights.workingMV as any).base64 = 'bad'; }, TypeError);
    await brain.resetToBaseline(); const reset = brain.captureNeuralReplay(); assert.equal(reset.snapshot.weights.changedSynapses, 0); assert.equal(reset.snapshot.weights.baselineHash, initial.snapshot.weights.baselineHash);
    assert.equal(initial.snapshot.weights.changedSynapses, 0, 'earlier frozen observations stay stable');
    assert.equal(reset.snapshot.weights.workingHash, initial.snapshot.weights.workingHash);
  } finally { await brain.dispose(); }
});

test('checksum-valid malformed integrated snapshots reject missing brains, partial neurons, invalid schedules and missing state segments', async () => {
  const brain = new SandboxBackend(); await brain.initialize({ seed: 1, tickMs: 1 });
  try {
    const observation = brain.captureNeuralReplay(), packet: NeuralReplayPacket = { schema: 'brainfly-integrated-neural-v1', metadata: { fly: observation.metadata }, brains: { fly: observation.snapshot } };
    for (const mutate of [
      (state: any) => { state.neural.brains = {}; },
      (state: any) => { state.neural.brains.fly.state.membraneMV.length--; },
      (state: any) => { delete state.neural.brains.fly.state.synapticMV; },
      (state: any) => { state.neural.brains.fly.motors.yaw = 3; },
      (state: any) => { state.neural.brains.fly.state.heldInput = [{ index: 4096, currentNA: 1 }]; },
      (state: any) => { state.neural.brains.fly.state.scheduledInput = [{ tick: 1 }]; },
      (state: any) => { state.neural.brains.fly.state.delayedSpikeRing.pop(); },
      (state: any) => { state.neural.brains.fly.state.modulators.dopamine = 2; },
      (state: any) => { delete state.neuralMetadata; },
    ]) {
      const candidate = structuredClone(channels(packet)); mutate(candidate);
      assert.throws(() => validateIntegratedNeuralState(candidate, ['fly']));
    }
    const world = new WorldPhysics(), scent = new ParticleScentField({ seed: 1 });
    world.spawn({ id: 'fly', sex: 'female', birthMode: 'SANDBOX', structureSeed: 1, position: { x: 0, y: .0007, z: 0 } });
    const scene = { bodies: world.bodies(), objects: [], particles: [], sources: [], chemicals: scent.chemicals(), markers: [] };
    const recorder = new StateRecorder(); recorder.start(1, 0); recorder.capture(0, 0, 'SANDBOX', { ...scene, ...channels(packet) }); recorder.capture(1, 1, 'SANDBOX', scene);
    assert.equal(verifyRecording(recorder.snapshot()).passed, true); assert.throws(() => validateSceneRecording(recorder.stop()), /cannot omit all-brain state/);
    const missingFly = new StateRecorder(); missingFly.start(1, 0); missingFly.capture(0, 0, 'SANDBOX', { ...scene, bodies: [], ...channels(packet) });
    assert.throws(() => validateSceneRecording(missingFly.stop()), /Every recorded fly/);
  } finally { await brain.dispose(); }
});

test('actual worker captures every independent brain atomically, preserves local tick offsets, and survives fail-closed budget exhaustion', async () => {
  let receive: (event: MessageEvent<RpcRequest>) => void = () => {};
  const listeners = new Map<string, ((event: any) => void)[]>();
  const taskGlobal = globalThis as unknown as { self?: unknown }, previous = taskGlobal.self;
  taskGlobal.self = { addEventListener(_type: string, listener: typeof receive) { receive = listener; }, postMessage(response: RpcResponse) { for (const listener of listeners.get('message') ?? []) listener({ data: response }); } };
  const pool = new BrainWorkerPool({ postMessage(message: RpcRequest) { receive({ data: message } as MessageEvent<RpcRequest>); }, addEventListener(type, listener) { const list = listeners.get(type) ?? []; list.push(listener); listeners.set(type, list); }, terminate() {} }, 'http://127.0.0.1/');
  try {
    await import('../src/runtime/brain.worker.ts');
    const a = await pool.create('SANDBOX', 1, 1), b = await pool.create('SANDBOX', 2, 1); await a.step(12);
    const brains = new Map([['old', a], ['new', b]]), batch = await pool.advance(brains, 3, undefined, true);
    assert.deepEqual(batch.frames.map(frame => frame.localTicks), [{ old: 13, new: 1 }, { old: 14, new: 2 }, { old: 15, new: 3 }]);
    const fail = await pool.captureAllNeuralReplay(brains, 1024); assert.equal(fail.captured, false); assert.match((fail as Extract<NeuralReplayCapture, { captured: false }>).reason, /before copying/);
    const result = await pool.captureAllNeuralReplay(brains, 8 * 1048576); if (!result.captured) throw new Error(result.reason); assert.equal(result.captured, true);
    assert.deepEqual(Object.keys(result.packet.brains), ['old', 'new']); assert.equal(result.packet.brains.old.tick, 15); assert.equal(result.packet.brains.new.tick, 3);
    assert.equal(result.packet.metadata.old.brainId, a.id); assert.equal(result.packet.metadata.new.brainId, b.id);
    assert.doesNotThrow(() => validateIntegratedNeuralState(channels(result.packet), ['old', 'new']));
    assert.equal((await a.refreshDiagnostics()).tick, 15, 'failed and successful observations never step live neurons');
    assert.ok(result.estimatedBytes >= JSON.stringify(result.packet).length * 2);
    const recorder = new StateRecorder(1024); recorder.start(1, 0); recorder.truncate(fail.captured ? '' : fail.reason);
    assert.equal(recorder.active, false); assert.equal(recorder.stop().truncated, true); assert.match(recorder.stop().stopReason!, /before copying/); assert.equal(verifyRecording(recorder.stop()).passed, true);
    await pool.advance(brains, 1); assert.equal((await a.refreshDiagnostics()).tick, 16, 'capture exhaustion does not crash or halt the worker');
    await a.dispose(); await b.dispose();
  } finally { pool.close(); if (previous === undefined) delete taskGlobal.self; else taskGlobal.self = previous; }
});
