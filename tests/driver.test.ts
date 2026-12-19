import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationDriver } from '../src/runtime/driver.ts';
import { CoupledRunner } from '../src/runtime/runner.ts';
import { ZERO_MOTORS } from '../src/brain-stubs.ts';
import type { BatchResult } from '../src/runtime/protocol.ts';

function timing() {
  let now = 0, nextId = 1, scheduled = 0, cancelled = 0;
  const intervals = new Map<number, { callback: () => void; intervalMs: number; due: number }>();
  const callbacks: (() => void)[] = [];
  return {
    options: {
      now: () => now,
      schedule: (callback: () => void, intervalMs: number) => {
        const id = nextId++; scheduled++; callbacks.push(callback);
        intervals.set(id, { callback, intervalMs, due: now + intervalMs }); return id;
      },
      cancel: (handle: unknown) => { cancelled++; intervals.delete(handle as number); },
    },
    async advance(ms: number, afterCallback: () => Promise<void> = () => Promise.resolve()) {
      const end = now + ms;
      for (;;) {
        const next = [...intervals.values()].filter(interval => interval.due <= end).sort((a, b) => a.due - b.due)[0];
        if (!next) break;
        now = next.due; next.due += next.intervalMs; next.callback(); await afterCallback();
      }
      now = end;
    },
    // Simulate a suspended timer without delivering callbacks for elapsed wall time.
    suspend(ms: number) { now += ms; for (const interval of intervals.values()) interval.due += ms; },
    get scheduled() { return scheduled; },
    get cancelled() { return cancelled; },
    get active() { return intervals.size; },
    callbacks,
  };
}

function frames(count: number, firstTick: number): BatchResult {
  return { frames: Array.from({ length: count }, (_, index) => ({ motors: { fly: { ...ZERO_MOTORS, forward: (firstTick + index) / 10000 } }, spikeCount: 0 })), elapsedMs: 1, brainCount: 1 };
}

test('16 ms timer commits exact neural/world ticks even when rendering happens only once per second', async () => {
  const time = timing(), worldTicks: number[] = [];
  let neuralTick = 0, batches = 0;
  const runner = new CoupledRunner(1, {
    advanceNeural: async count => { batches++; const result = frames(count, neuralTick + 1); neuralTick += count; return result; },
    advanceWorld: (tick, motors) => { worldTicks.push(tick); assert.equal(motors.fly.forward, tick / 10000); },
    onError: error => assert.fail(error.message),
  }, 32);
  const driver = new SimulationDriver(runner, time.options); driver.start(); driver.setPaused(false);
  // No render callback is needed to dispatch these 63 independent timer intervals.
  await time.advance(1008, () => runner.settle());
  assert.equal(batches, 63); assert.equal(runner.tick, 1008); assert.equal(neuralTick, 1008);
  assert.equal(runner.backlogMs, 0);
  assert.deepEqual(worldTicks, Array.from({ length: 1008 }, (_, index) => index + 1));
  driver.dispose();
});

test('timer retains all debt while a worker is delayed and never overlaps neural batches', async () => {
  const time = timing(), worldTicks: number[] = [];
  let release!: (result: BatchResult) => void, neuralTick = 0, inFlight = 0, maxInFlight = 0;
  const firstBatch = new Promise<BatchResult>(resolve => { release = resolve; });
  const runner = new CoupledRunner(1, {
    advanceNeural: async count => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      const firstTick = neuralTick + 1; neuralTick += count;
      const result = firstTick === 1 ? await firstBatch : frames(count, firstTick);
      inFlight--; return result;
    },
    advanceWorld: (tick, motors) => { worldTicks.push(tick); assert.equal(motors.fly.forward, tick / 10000); },
    onError: error => assert.fail(error.message),
  }, 32);
  const driver = new SimulationDriver(runner, time.options); driver.start(); driver.setPaused(false);
  await time.advance(96);
  assert.equal(runner.tick, 0); assert.equal(runner.backlogMs, 96); assert.equal(neuralTick, 16);
  release(frames(16, 1)); await runner.settle();
  assert.equal(runner.tick, 16); assert.equal(runner.backlogMs, 80);
  await time.advance(80, () => runner.settle());
  assert.equal(runner.tick, 176); assert.equal(neuralTick, 176); assert.equal(runner.backlogMs, 0);
  assert.equal(maxInFlight, 1);
  assert.deepEqual(worldTicks, Array.from({ length: 176 }, (_, index) => index + 1));
  driver.dispose();
});

test('pause and resume exclude suspended wall time while preserving preexisting simulation debt', async () => {
  const time = timing(); let neuralTick = 0;
  const runner = new CoupledRunner(1, {
    advanceNeural: async count => { const result = frames(count, neuralTick + 1); neuralTick += count; return result; },
    advanceWorld: () => {}, onError: error => assert.fail(error.message),
  }, 32);
  const driver = new SimulationDriver(runner, time.options); driver.start(); driver.setPaused(false);
  await time.advance(32, () => runner.settle());
  runner.pump(100); await runner.settle();
  assert.equal(runner.tick, 64); assert.equal(runner.backlogMs, 68);
  driver.setPaused(true); time.suspend(60000);
  driver.setPaused(false); await time.advance(16, () => runner.settle());
  assert.equal(runner.tick, 96); assert.equal(runner.backlogMs, 52, 'only 16 new active milliseconds join the retained 68 ms debt');
  driver.setPaused(true); await time.advance(160, () => runner.settle());
  assert.equal(runner.tick, 96); assert.equal(runner.backlogMs, 52);
  driver.dispose();
});

test('start is idempotent and disposal cancels dispatch, including queued timer callbacks', async () => {
  const time = timing(), pumped: number[] = [], pauses: boolean[] = [];
  const driver = new SimulationDriver({ pump: elapsed => { pumped.push(elapsed); }, setPaused: value => { pauses.push(value); } }, time.options);
  driver.start(); driver.start();
  assert.equal(time.scheduled, 1); assert.equal(time.active, 1);
  driver.setPaused(false); await time.advance(32);
  assert.deepEqual(pumped, [16, 16]); assert.deepEqual(pauses, [false]);
  driver.dispose(); driver.dispose(); driver.start();
  assert.equal(time.cancelled, 1); assert.equal(time.active, 0); assert.equal(time.scheduled, 1);
  time.callbacks[0](); await time.advance(160);
  assert.deepEqual(pumped, [16, 16]);
});
