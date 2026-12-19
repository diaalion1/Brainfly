import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigStore, EventLog, FixedClock, RenderMeter, SeededRandom } from '../src/foundation.ts';

test('seeded streams reproduce, include zero seed and separate named streams', () => {
  for (const seed of [0, 1, 20261021, 0xffffffff]) {
    const a = new SeededRandom(seed), b = new SeededRandom(seed);
    assert.deepEqual(Array.from({ length: 1000 }, () => a.next()), Array.from({ length: 1000 }, () => b.next()));
  }
  const source = new SeededRandom(12);
  assert.equal(source.fork('brain').next(), source.fork('brain').next());
  assert.notEqual(source.fork('brain').next(), source.fork('world').next());
});
test('fixed clock retains all backlog with bounded batches; pause never catches up paused time', () => {
  const clock = new FixedClock(1, 8);
  assert.equal(clock.advance(100), 0);
  clock.paused = false;
  assert.equal(clock.advance(25), 8); assert.equal(clock.backlogMs, 17);
  clock.advance(0); clock.advance(0); clock.advance(0);
  assert.equal(clock.tick, 25); assert.equal(clock.backlogMs, 0);
  assert.throws(() => clock.step(), /Pause/);
  clock.paused = true; clock.advance(2000); assert.equal(clock.step(), 26);
});
test('clock has deterministic tick count for identical elapsed sums', () => {
  const run = (deltas: number[]) => { const c = new FixedClock(1, 10000); c.paused = false; deltas.forEach(dt => c.advance(dt)); return c.tick; };
  assert.equal(run([10, 5, 20]), run([35]));
  assert.throws(() => new FixedClock(NaN));
  assert.throws(() => new FixedClock().advance(-1));
});
test('config validates atomically and returns detached snapshots', () => {
  const store = new ConfigStore();
  const before = store.read();
  assert.throws(() => store.update({ seed: 1, scientificOfferBelowFPS: Infinity }));
  assert.deepEqual(store.read(), before);
  store.update({ scientificOfferBelowFPS: 12 }); assert.equal(store.read().scientificOfferBelowFPS, 12);
});
test('event log is bounded, detached, ordered and explicitly not a replay', () => {
  const log = new EventLog(2), payload = { x: 1 };
  log.append(0, 'spawn', payload); payload.x = 9;
  assert.equal((log.read()[0].payload as { x: number }).x, 1);
  log.append(1, 'reset', {}); log.append(1, 'mode', {});
  assert.deepEqual(log.read().map(e => e.sequence), [1, 2]);
  const output = JSON.parse(log.exportJSON()); assert.equal(output.replayable, false); assert.equal(output.truncated, true);
});
test('render meter computes actual intervals; no target substitution', () => {
  const meter = new RenderMeter(); assert.equal(meter.fps, null);
  [0, 250, 500, 750, 1000].forEach(t => meter.sample(t));
  assert.equal(meter.fps, 4); assert.equal(meter.p95FrameMs, 250);
  assert.throws(() => meter.sample(999), /monotonic/);
});
