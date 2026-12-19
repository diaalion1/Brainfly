import test from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveRenderQuality } from '../src/runtime/render-quality.ts';

const sample = (policy: AdaptiveRenderQuality, nowMs: number, actualFps: number | null, active = true) => policy.observe({ nowMs, actualFps, active });
function sustain(policy: AdaptiveRenderQuality, from: number, through: number, fps: number): void { for (let at = from; at <= through; at += 250) sample(policy, at, fps); }

test('render quality lowers only after a sustained measured deficit and bottoms out without oscillation', () => {
  const policy = new AdaptiveRenderQuality(2);
  assert.deepEqual(policy.snapshot(), { quality: 'high', pixelRatio: 1.5, shadows: true, changes: 0, targetFps: 20, reason: 'Initial rendering quality' });
  sustain(policy, 0, 3750, 12); assert.equal(policy.snapshot().quality, 'high');
  sample(policy, 4000, 12); assert.equal(policy.snapshot().quality, 'balanced'); assert.equal(policy.snapshot().pixelRatio, 1); assert.equal(policy.snapshot().shadows, false);
  sustain(policy, 4250, 8000, 12); assert.equal(policy.snapshot().quality, 'balanced');
  sample(policy, 8250, 12); assert.equal(policy.snapshot().quality, 'economy'); assert.equal(policy.snapshot().pixelRatio, .75);
  sustain(policy, 8500, 20000, 12); assert.equal(policy.snapshot().changes, 2);
});

test('quality recovery requires twenty continuous seconds above the separate high threshold and only one tier per interval', () => {
  const policy = new AdaptiveRenderQuality(); sustain(policy, 0, 8250, 12);
  assert.equal(policy.snapshot().quality, 'economy');
  sustain(policy, 8500, 28250, 40); assert.equal(policy.snapshot().quality, 'economy');
  sample(policy, 28500, 40); assert.equal(policy.snapshot().quality, 'balanced');
  sustain(policy, 28750, 48500, 40); assert.equal(policy.snapshot().quality, 'balanced');
  sample(policy, 48750, 40); assert.equal(policy.snapshot().quality, 'high'); assert.equal(policy.snapshot().shadows, true);
});

test('transient dips, neutral hysteresis band, unknown rate and inactive observations break sustained deficit', () => {
  for (const interruption of [{ fps: 25, active: true }, { fps: null, active: true }, { fps: 5, active: false }]) {
    const policy = new AdaptiveRenderQuality(); sustain(policy, 0, 3750, 12);
    sample(policy, 4000, interruption.fps, interruption.active); sustain(policy, 4250, 8000, 12);
    assert.equal(policy.snapshot().quality, 'high'); sample(policy, 8250, 12); assert.equal(policy.snapshot().quality, 'balanced');
  }
  const policy = new AdaptiveRenderQuality(); sustain(policy, 0, 3750, 12); sample(policy, 10000, 12);
  assert.equal(policy.snapshot().quality, 'high', 'a hidden or stalled gap is not four continuous seconds of observed drawing');
});

test('quality never supersamples beyond the actual device ratio and invalid observations leave state unchanged', () => {
  const policy = new AdaptiveRenderQuality(.6); sustain(policy, 0, 8250, 5);
  assert.equal(policy.snapshot().pixelRatio, .6); assert.equal(policy.snapshot().shadows, false);
  const before = policy.snapshot();
  assert.throws(() => sample(policy, 8000, 20), /monotonic/); assert.deepEqual(policy.snapshot(), before);
  assert.throws(() => sample(policy, 9000, NaN), /finite/); assert.deepEqual(policy.snapshot(), before);
  assert.throws(() => new AdaptiveRenderQuality(0), /finite/);
});
