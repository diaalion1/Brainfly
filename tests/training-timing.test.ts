import test from 'node:test';
import assert from 'node:assert/strict';
import { ZERO_MOTORS } from '../src/brain-stubs.ts';
import { nextTrainingBatch } from '../src/training/timing.ts';
import { CoupledRunner } from '../src/runtime/runner.ts';
import type { BatchResult } from '../src/runtime/protocol.ts';

const frames = (count: number): BatchResult => ({
  frames: Array.from({ length: count }, () => ({ motors: { fly: ZERO_MOTORS }, spikeCount: 0 })),
  elapsedMs: 1, brainCount: 1,
});

test('training batches stop at future reinforcement and cue-end boundaries for independent flies', () => {
  assert.equal(nextTrainingBatch(32, 480, [500]), 20);
  assert.equal(nextTrainingBatch(32, 224, [250, 500]), 26);
  assert.equal(nextTrainingBatch(32, 224, [250, 240, 500]), 16, 'earliest independent fly wins');
  assert.equal(nextTrainingBatch(32, 500, [0, 250, 500]), 32, 'settled/current boundaries cannot produce zero-tick work');
  assert.equal(nextTrainingBatch(32, 500, [500, 501]), 1);
  assert.equal(nextTrainingBatch(32, 500, []), 32);
  for (const args of [[0, 0, []], [1.5, 0, []], [32, -1, []], [32, 1.5, []], [32, 0, [NaN]], [32, 0, [2.5]]] as const) {
    assert.throws(() => nextTrainingBatch(args[0], args[1], args[2]));
  }
});

test('a 500 ms trial splits real requested batches and commits each acknowledged tick once before phase completion', async () => {
  const batches: { tick: number; count: number }[] = [], worldTicks: number[] = [], transitions: number[] = [];
  let neuralTick = 0;
  const runner = new CoupledRunner(1, {
    limitBatchTicks: (proposed, tick) => nextTrainingBatch(proposed, tick, [250, 500]),
    advanceNeural: async count => { batches.push({ tick: neuralTick, count }); neuralTick += count; return frames(count); },
    advanceWorld: tick => worldTicks.push(tick),
    afterBatch: tick => {
      assert.equal(tick, worldTicks.at(-1));
      assert.equal(runner.tick, neuralTick);
      if (tick === 250 || tick === 500) transitions.push(tick);
      if (tick === 500) runner.setPaused(true);
    },
    onError: error => assert.fail(error.message),
  }, 32);
  runner.setPaused(false); runner.pump(512); await runner.settle();
  while (!runner.paused) { runner.pump(0); await runner.settle(); }
  assert.deepEqual(transitions, [250, 500]);
  assert.deepEqual(batches.find(batch => batch.tick === 224), { tick: 224, count: 26 });
  assert.deepEqual(batches.at(-1), { tick: 474, count: 26 });
  assert.equal(runner.tick, 500); assert.equal(neuralTick, 500); assert.equal(runner.backlogMs, 12);
  assert.deepEqual(worldTicks, Array.from({ length: 500 }, (_, index) => index + 1));
  assert.equal(runner.failed, false); assert.equal(runner.busy, false);
});

test('a sole 500 ms boundary produces a final 20-tick batch rather than a 512 ms cue', async () => {
  const batches: number[] = [];
  const runner = new CoupledRunner(1, {
    limitBatchTicks: (proposed, tick) => nextTrainingBatch(proposed, tick, [500]),
    advanceNeural: async count => { batches.push(count); return frames(count); },
    advanceWorld: () => {},
    afterBatch: tick => { if (tick === 500) runner.setPaused(true); },
    onError: error => assert.fail(error.message),
  }, 32);
  runner.setPaused(false); runner.pump(512); await runner.settle();
  while (!runner.paused) { runner.pump(0); await runner.settle(); }
  assert.equal(batches.length, 16); assert.equal(batches.at(-1), 20);
  assert.equal(runner.tick, 500); assert.equal(runner.backlogMs, 12);
});

test('step-frame completion awaits training cleanup at the exact tick even while paused', async () => {
  let release!: () => void;
  const cleanup = new Promise<void>(resolve => { release = resolve; });
  const worldTicks: number[] = [];
  const runner = new CoupledRunner(1, {
    limitBatchTicks: (proposed, tick) => nextTrainingBatch(proposed, tick, [500]),
    advanceNeural: async count => frames(count),
    advanceWorld: tick => worldTicks.push(tick),
    afterBatch: async tick => { if (tick === 500) await cleanup; },
    onError: error => assert.fail(error.message),
  });
  runner.tick = 499;
  const complete = runner.stepOne();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(runner.tick, 500); assert.equal(runner.busy, true); assert.equal(runner.paused, true);
  assert.deepEqual(worldTicks, [500]);
  release(); await complete;
  assert.equal(runner.busy, false); assert.equal(runner.failed, false);
});

test('invalid or throwing training limiters halt before neural/world advancement and release the busy latch', async () => {
  for (const value of [0, -1, 33, 1.5, NaN, Infinity, 'throw'] as const) {
    let neuralCalls = 0, errorText = '';
    const runner = new CoupledRunner(1, {
      limitBatchTicks: () => { if (value === 'throw') throw new Error('boundary failure'); return value; },
      advanceNeural: async count => { neuralCalls++; return frames(count); },
      advanceWorld: () => assert.fail('invalid limiter cannot step the world'),
      onError: error => { errorText = error.message; },
    }, 32);
    runner.setPaused(false); runner.pump(32); await runner.settle();
    assert.equal(neuralCalls, 0); assert.equal(runner.tick, 0); assert.equal(runner.backlogMs, 32);
    assert.equal(runner.failed, true); assert.equal(runner.paused, true); assert.equal(runner.busy, false);
    assert.match(errorText, value === 'throw' ? /boundary failure/ : /limited batch ticks/);
    runner.setPaused(false); runner.pump(32); await runner.settle(); assert.equal(neuralCalls, 0);
  }
});

test('post-batch failure halts after precisely the acknowledged frames without repeating them', async () => {
  let errorText = '', neuralCalls = 0;
  const ticks: number[] = [];
  const runner = new CoupledRunner(1, {
    advanceNeural: async count => { neuralCalls++; return frames(count); },
    advanceWorld: tick => ticks.push(tick),
    afterBatch: async () => { throw new Error('training cleanup failed'); },
    onError: error => { errorText = error.message; },
  }, 8);
  runner.setPaused(false); runner.pump(16); await runner.settle();
  assert.deepEqual(ticks, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(runner.tick, 8); assert.equal(runner.backlogMs, 8); assert.equal(neuralCalls, 1);
  assert.equal(runner.failed, true); assert.equal(runner.paused, true); assert.equal(runner.busy, false);
  assert.match(errorText, /training cleanup failed/);
  runner.setPaused(false); runner.pump(10); await runner.settle(); assert.equal(neuralCalls, 1);
});
