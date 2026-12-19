import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { prepareSensorySnapshot, deliverWorldSnapshot } from '../src/runtime/sensory-delivery.ts';
import { CoupledRunner } from '../src/runtime/runner.ts';
import { BrainWorkerPool } from '../src/runtime/worker-client.ts';

test('world sensory snapshots use destination local time and merge only an explicit receptor experiment', () => {
  const profile = buildSandboxReceptorProfile();
  const snapshot = prepareSensorySnapshot(profile, 7, { levels: { visual: .25 }, heldReceptorDrive: true });
  assert.equal(snapshot.tick, 7);
  assert.equal(snapshot.currents.filter(current => Number(current.receptorId) <= 16).length, 16);
  assert.ok(snapshot.currents.every(current => Number(current.receptorId) <= 192));
  assert.equal(snapshot.currents.find(current => current.receptorId === '65')!.currentNA, .25);
  assert.deepEqual(prepareSensorySnapshot(profile, 0, { levels: {} }), { tick: 0, currents: [] });
  assert.throws(() => prepareSensorySnapshot(profile, 0, { levels: {}, heldReceptorDrive: 'yes' } as any), /Invalid world/);
  assert.throws(() => prepareSensorySnapshot(profile, -1, { levels: {} }), /local tick/);
});

test('sampled input is causal across acknowledged batches and rebases after a fresh brain replacement', async () => {
  const profile = buildSandboxReceptorProfile();
  let brain = new SandboxBackend(); await brain.initialize({ seed: 20261021, tickMs: 1 });
  let worldTick = 0, samples: { world: number; local: number }[] = [];
  const runner = new CoupledRunner(1, {
    advanceNeural: async ticks => {
      const local = brain.describeDiagnostics().tick;
      samples.push({ world: worldTick, local });
      await deliverWorldSnapshot(brain, profile, local, { levels: worldTick === 0 ? { olfactory: .8 } : {} });
      const frames = [];
      for (let index = 0; index < ticks; index++) { const result = await brain.step(1); frames.push({ motors: { fly: result.motors }, spikeCount: result.spikes }); }
      return { frames, elapsedMs: 1, brainCount: 1 };
    },
    advanceWorld: tick => { worldTick = tick; }, onError: error => { throw error; }
  }, 32);
  try {
    runner.setPaused(false); runner.pump(32); assert.equal(worldTick, 0); await runner.settle();
    assert.equal(worldTick, 32); assert.deepEqual(samples, [{ world: 0, local: 0 }]);
    runner.pump(32); await runner.settle(); assert.deepEqual(samples[1], { world: 32, local: 32 });
    await brain.dispose(); brain = new SandboxBackend(); await brain.initialize({ seed: 20261021, tickMs: 1 });
    runner.pump(32); await runner.settle(); assert.deepEqual(samples[2], { world: 64, local: 0 });
    assert.equal(runner.tick, 96); assert.equal(brain.describeDiagnostics().tick, 32);
  } finally { await brain.dispose(); }
});

test('selective hazard observations cross the local-tick boundary without entering food receptors', () => {
  const profile = buildSandboxReceptorProfile();
  const snapshot = prepareSensorySnapshot(profile, 91, { levels: { olfactory: 1 },
    features: { foodOdor: 0, alarmOdor: { left: .5, right: 0 }, noxious: 0, warmth: 0, cooling: 0 } });
  assert.equal(snapshot.tick, 91);
  assert.equal(snapshot.currents.length, 8);
  assert.deepEqual(snapshot.currents.map(current => current.receptorId), profile.features.alarmOdor.filter(cell => cell.side === 'left').map(cell => cell.id));
  for (const features of [null, [], { alarmOdor: NaN }, { yaw: 1 }]) {
    assert.throws(() => prepareSensorySnapshot(profile, 91, { levels: {}, features } as any));
  }
});

test('worker transport sends observations without inventing local neural timestamps or motor channels', async () => {
  let listener: (event: any) => void = () => {}; let sent: any;
  const endpoint = { addEventListener(type: string, callback: (event: any) => void) { if (type === 'message') listener = callback; }, terminate() {}, postMessage(message: any) { sent = message; queueMicrotask(() => listener({ data: { requestId: message.requestId, ok: true, result: { frames: [], elapsedMs: 0, brainCount: 1 } } })); } };
  const pool = new BrainWorkerPool(endpoint, 'http://127.0.0.1:4173/');
  try {
    await pool.advance(new Map([['fly', { id: 'brain:1' } as any]]), 32, { fly: { levels: { olfactory: .5 } } });
    assert.deepEqual(sent.payload, { ids: [{ flyId: 'fly', brainId: 'brain:1' }], ticks: 32, sensoryInputs: { fly: { levels: { olfactory: .5 } } } });
  } finally { pool.close(); }
});
