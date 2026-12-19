import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLocalAsset } from '../src/runtime/local-assets.ts';
import { CoupledRunner } from '../src/runtime/runner.ts';
import { ZERO_MOTORS } from '../src/brain-stubs.ts';

test('baseline assets accept only exact local installation entries', () => {
  assert.equal(resolveLocalAsset('data/fafb-783/graph.bin', 'http://127.0.0.1:4173/').href, 'http://127.0.0.1:4173/data/fafb-783/graph.bin');
  for (const path of ['https://evil.example/graph.bin', '//evil.example/x', '../data/fafb-783/graph.bin', 'data/fafb-783/graph.bin?state=1', 'data/fafb-783/saved-learning.bin']) assert.throws(() => resolveLocalAsset(path, 'http://localhost:4173/'));
  assert.throws(() => resolveLocalAsset('data/fafb-783/graph.bin', 'file:///tmp/'));
});
test('asynchronous neural batches commit exact per-tick motors before world time advances', async () => {
  let resolveBatch: (value: any) => void = () => {};
  const delivered: number[] = [];
  const runner = new CoupledRunner(1, { advanceNeural: () => new Promise(resolve => { resolveBatch = resolve; }), advanceWorld: tick => delivered.push(tick), onError: error => { throw error; } }, 2);
  runner.paused = false; runner.pump(5);
  assert.equal(runner.tick, 0); assert.equal(runner.backlogMs, 5);
  runner.pump(5); assert.equal(runner.tick, 0); assert.equal(runner.backlogMs, 10);
  resolveBatch({ frames: [{ motors: { fly: ZERO_MOTORS }, spikeCount: 1 }, { motors: { fly: ZERO_MOTORS }, spikeCount: 2 }], elapsedMs: 20, brainCount: 1 });
  await runner.settle(); assert.equal(runner.tick, 2); assert.equal(runner.backlogMs, 8); assert.deepEqual(delivered, [1, 2]);
  runner.setPaused(true); runner.pump(9000); assert.equal(runner.backlogMs, 8);
});
test('wrong worker tick count halts loudly without advancing world or faking throughput', async () => {
  let errorText = '';
  const runner = new CoupledRunner(1, { advanceNeural: async () => ({ frames: [], elapsedMs: 1, brainCount: 0 }), advanceWorld: () => assert.fail('world must not advance'), onError: error => { errorText = error.message; } });
  await runner.stepOne(); assert.equal(runner.tick, 0); assert.equal(runner.failed, true); assert.match(errorText, /different tick count/);
});
