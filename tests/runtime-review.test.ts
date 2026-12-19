import test from 'node:test';
import assert from 'node:assert/strict';
import { BrainWorkerPool } from '../src/runtime/worker-client.ts';
import type { WorkerEndpoint } from '../src/runtime/worker-client.ts';
import type { RpcRequest } from '../src/runtime/protocol.ts';
import { CoupledRunner } from '../src/runtime/runner.ts';
import { resolveLocalAsset } from '../src/runtime/local-assets.ts';
import { ZERO_MOTORS } from '../src/brain-stubs.ts';
import { ModeCoordinator } from '../src/brain-stubs.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { readFile } from 'node:fs/promises';
import { WorldPhysics, ParticleScentField } from '../src/world/index.ts';

class FakeEndpoint implements WorkerEndpoint {
  messages: RpcRequest[] = [];
  terminated = false;
  listeners = new Map<string, Parameters<WorkerEndpoint['addEventListener']>[1][]>();
  postMessage(message: RpcRequest): void { this.messages.push(message); }
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: Parameters<WorkerEndpoint['addEventListener']>[1]): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, event: unknown): void { for (const listener of this.listeners.get(type) ?? []) listener(event); }
  terminate(): void { this.terminated = true; }
}

test('RPC acknowledgements resolve only the matching request; late or duplicate replies do not advance another command', async () => {
  const endpoint = new FakeEndpoint(), pool = new BrainWorkerPool(endpoint, 'http://localhost:4173/');
  const first = pool.request<number>('first', null), second = pool.request<number>('second', null);
  const firstId = endpoint.messages[0].requestId, secondId = endpoint.messages[1].requestId;
  endpoint.emit('message', { data: { requestId: secondId, ok: true, result: 2 } });
  endpoint.emit('message', { data: { requestId: secondId, ok: true, result: 999 } });
  assert.equal(await second, 2);
  endpoint.emit('message', { data: { requestId: firstId, ok: true, result: 1 } });
  assert.equal(await first, 1);
  pool.close();
});

for (const eventType of ['error', 'messageerror'] as const) {
  test(`worker ${eventType} halts every in-flight request and permanently closes the pool`, async () => {
    const endpoint = new FakeEndpoint(), pool = new BrainWorkerPool(endpoint, 'http://localhost:4173/');
    const first = assert.rejects(pool.request('advance', { ticks: 1 }), /Live session halted/);
    const second = assert.rejects(pool.request('inspect', null), /Live session halted/);
    endpoint.emit(eventType, {});
    await Promise.all([first, second]);
    assert.equal(endpoint.terminated, true);
    await assert.rejects(pool.request('advance', { ticks: 1 }), /unavailable/);
  });
}

test('timed-out neural work terminates the worker and prevents continuation from an unknown tick', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const endpoint = new FakeEndpoint(), pool = new BrainWorkerPool(endpoint, 'http://localhost:4173/');
  const rejected = assert.rejects(pool.request('advance', { ticks: 1 }), /120 seconds|timed out|timeout/i);
  context.mock.timers.tick(120001);
  await rejected;
  assert.equal(endpoint.terminated, true, 'a timed-out worker can have advanced a brain and must be terminated');
  await assert.rejects(pool.request('advance', { ticks: 1 }), /unavailable/);
  context.mock.timers.reset();
});

test('render cadence and accumulated wall debt cannot skip or duplicate coupled simulation ticks', async () => {
  let neuralTick = 0;
  const worldTicks: number[] = [];
  const runner = new CoupledRunner(1, {
    advanceNeural: async count => {
      const frames = Array.from({ length: count }, () => ({ motors: { fly: { ...ZERO_MOTORS, forward: ++neuralTick / 100 } }, spikeCount: neuralTick }));
      return { frames, elapsedMs: 10, brainCount: 1 };
    },
    advanceWorld: (tick, motors) => { worldTicks.push(tick); assert.equal(motors.fly.forward, tick / 100); },
    onError: error => { throw error; },
  }, 3);
  runner.setPaused(false);
  for (const wallMs of [17, 0, 4, 1, 0, 1, 0, 0]) { runner.pump(wallMs); await runner.settle(); }
  while (runner.backlogMs >= 1) { runner.pump(0); await runner.settle(); }
  assert.equal(runner.tick, 23);
  assert.equal(neuralTick, 23);
  assert.deepEqual(worldTicks, Array.from({ length: 23 }, (_, index) => index + 1));
  assert.equal(runner.backlogMs, 0);
});

test('a rejected neural batch leaves world time unchanged and prevents later pumps', async () => {
  let calls = 0, errorText = '';
  const runner = new CoupledRunner(1, {
    advanceNeural: async () => { calls++; throw new Error('neural advance failed'); },
    advanceWorld: () => assert.fail('world may not consume an unacknowledged neural batch'),
    onError: error => { errorText = error.message; },
  });
  runner.setPaused(false); runner.pump(30); await runner.settle();
  assert.equal(runner.tick, 0); assert.equal(runner.failed, true); assert.equal(runner.paused, true);
  assert.match(errorText, /failed/);
  runner.setPaused(false); runner.pump(100); await runner.settle();
  assert.equal(calls, 1);
});

test('asset paths reject learned-state names, credentials, fragments and traversal encodings', () => {
  const base = 'http://127.0.0.1:4173/';
  for (const path of ['data/fafb-783/%2e%2e/graph.bin', 'data/fafb-783/graph.bin#state', 'data/fafb-783/graph.bin?state=x', 'data/fafb-783/weights.bin', 'data/fafb-783/session.json', '/data/fafb-783/graph.bin']) {
    assert.throws(() => resolveLocalAsset(path, base));
  }
  assert.throws(() => resolveLocalAsset('data/fafb-783/graph.bin', 'http://username:password@127.0.0.1:4173/'));
  assert.throws(() => resolveLocalAsset('data/fafb-783/graph.bin', 'data:application/octet-stream;base64,AAAA'));
});

test('real baseline reset and confirmed full-mode replacement preserve existing bodies, field and paint', async () => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const graph = decodeGraph(Uint8Array.from(bytes).buffer);
  const sandbox = new SandboxBackend(); await sandbox.initialize({ seed: 20261021, tickMs: 1 });
  const world = new WorldPhysics(), scent = new ParticleScentField({ seed: 20261021 });
  const fly = { id: 'review-fly', sex: 'female', birthMode: 'SANDBOX', structureSeed: 20261021, position: { x: 0, y: .0007, z: 0 } } as const;
  world.spawn(fly);
  scent.emit({ id: 'review-source', chemical: 'alarm', position: { x: .003, y: .002, z: 0 }, emissionPerSecond: .1 });
  scent.paint(fly.id, 'aggregation', .01); scent.updateFlyPosition(fly.id, fly.position); scent.step(.02, { x: .001, y: 0, z: 0 });
  const before = { world: world.snapshot(), bodies: world.bodies(), scent: scent.snapshot(), parcels: scent.particles() };
  await sandbox.stimulate({ tick: 0, currents: sandbox.describeDiagnostics(16).receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })) });
  await sandbox.step(100); await sandbox.setModulators({ dopamine: 1 });
  assert.ok((await sandbox.applyPlasticity({ reward: 1, ticks: 100 })).changedSynapses > 0);
  await sandbox.resetToBaseline();
  assert.equal(sandbox.auditWeights().changedSynapses, 0);
  assert.deepEqual({ world: world.snapshot(), bodies: world.bodies(), scent: scent.snapshot(), parcels: scent.particles() }, before);
  const coordinator = new ModeCoordinator('SANDBOX', new Map([[fly.id, sandbox]]), async (mode, seed) => {
    const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
    await brain.initialize({ seed, tickMs: 1 }); return brain;
  });
  assert.equal(await coordinator.switchTo('SCIENTIFIC', false, 20261021), 'cancelled');
  assert.equal(coordinator.brains().get(fly.id), sandbox);
  assert.equal(await coordinator.switchTo('SCIENTIFIC', true, 20261021), 'switched');
  const scientific = coordinator.brains().get(fly.id)!;
  assert.equal(scientific.descriptor().neuronCount, 139255);
  assert.match(scientific.descriptor().badge, /full connectome/);
  assert.deepEqual(await scientific.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
  assert.deepEqual({ world: world.snapshot(), bodies: world.bodies(), scent: scent.snapshot(), parcels: scent.particles() }, before);
  await assert.rejects(sandbox.step(1), /Initialize/);
  await scientific.dispose();
});
