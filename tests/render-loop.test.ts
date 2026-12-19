import test from 'node:test';
import assert from 'node:assert/strict';
import { ResponsiveRenderLoop } from '../src/runtime/render-loop.ts';

function harness() {
  let time = 0, visible = true, frame: ((now: number) => void) | null = null, timer: (() => void) | null = null;
  const draws: number[] = []; let cancelled = 0;
  const loop = new ResponsiveRenderLoop({ draw: now => draws.push(now), now: () => time, visible: () => visible,
    requestFrame: callback => { frame = callback; return 1; }, cancelFrame: () => cancelled++,
    schedule: callback => { timer = callback; return 2; }, cancel: () => cancelled++ });
  loop.start();
  return { loop, draws, visible: (value: boolean) => { visible = value; },
    advance: (now: number, raf = false) => { time = now; if (raf) frame!(now); timer!(); },
    cancelled: () => cancelled };
}
test('visible 1 Hz animation callbacks still draw actual states above 20 Hz through bounded fallback', () => {
  const h = harness();
  for (let ms = 0; ms <= 4000; ms += 16) h.advance(ms, ms % 1008 === 0);
  assert.ok(h.draws.length > 80); assert.ok(h.draws.length < 161);
  for (let i = 1; i < h.draws.length; i++) assert.ok(h.draws[i] - h.draws[i - 1] >= 25);
});
test('normal animation callbacks never double draw with the watchdog and never use fallback', () => {
  const h = harness();
  for (let ms = 0; ms <= 1000; ms += 16) h.advance(ms, true);
  assert.equal(h.loop.fallbackActive, false); assert.equal(h.draws.length, 32);
});
test('hidden tabs stop drawing and disposed callbacks cannot restart or publish frames', () => {
  const h = harness(); h.advance(16, true); h.visible(false);
  for (let ms = 32; ms < 1000; ms += 16) h.advance(ms, true);
  assert.deepEqual(h.draws, [16]); h.visible(true); h.advance(1008, true);
  assert.deepEqual(h.draws, [16, 1008]); h.loop.dispose(); h.loop.dispose(); h.loop.start(); h.advance(2000, true);
  assert.deepEqual(h.draws, [16, 1008]); assert.equal(h.cancelled(), 2);
});
test('a slow callback cannot reintroduce a one-second hitch after fallback; normal cadence resumes cleanly', () => {
  const h = harness(); h.advance(0, true); h.advance(1008, true);
  const before = h.draws.length;
  h.advance(1040); h.advance(1072); h.advance(1104);
  assert.equal(h.draws.length, before + 3);
  h.advance(1120, true); h.advance(1136, true);
  assert.equal(h.loop.fallbackActive, false);
});
