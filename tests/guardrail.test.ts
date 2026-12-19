import test from 'node:test';
import assert from 'node:assert/strict';
import { PerformanceGuardrail } from '../src/runtime/performance-guardrail.ts';
import type { GuardrailSample } from '../src/runtime/performance-guardrail.ts';

const sample = (nowMs: number, patch: Partial<GuardrailSample> = {}): GuardrailSample => ({ nowMs, fullScientific: true, running: true, renderFps: 10, simulationRatio: .25, ...patch });

test('default startup stays quiet through warmup and a separate sustained three-second low interval', () => {
  const guardrail = new PerformanceGuardrail();
  for (const nowMs of [0, 1000, 2999, 3000, 4000, 5999]) assert.equal(guardrail.observe(sample(nowMs)), false);
  assert.equal(guardrail.observe(sample(6000)), true);
});

test('either measured threshold can recommend an offer; equality or recovery clears low duration', () => {
  const guardrail = new PerformanceGuardrail({ warmupMs: 0, sustainMs: 100 });
  assert.equal(guardrail.observe(sample(0, { renderFps: 10, simulationRatio: 1 })), false);
  assert.equal(guardrail.observe(sample(100, { renderFps: 10, simulationRatio: 1 })), true);
  assert.equal(guardrail.observe(sample(101, { renderFps: 20, simulationRatio: .5 })), false);
  assert.equal(guardrail.observe(sample(102, { renderFps: 60, simulationRatio: .2 })), false);
  assert.equal(guardrail.observe(sample(201, { renderFps: 60, simulationRatio: .2 })), false);
  assert.equal(guardrail.observe(sample(202, { renderFps: 60, simulationRatio: .2 })), true);
  assert.equal(guardrail.observe(sample(203, { renderFps: 60, simulationRatio: 1 })), false);
  assert.equal(guardrail.observe(sample(500, { renderFps: 0, simulationRatio: 1 })), false, 'zero measured fps is valid but still needs sustained duration');
});

test('missing or invalid measurements cannot offer or bridge a sustained low interval', () => {
  const guardrail = new PerformanceGuardrail({ warmupMs: 0, sustainMs: 100 });
  guardrail.observe(sample(0));
  assert.equal(guardrail.observe(sample(100, { renderFps: null })), false);
  assert.equal(guardrail.observe(sample(101)), false);
  assert.equal(guardrail.observe(sample(201, { simulationRatio: NaN })), false);
  assert.equal(guardrail.observe(sample(202, { renderFps: Infinity })), false);
  assert.equal(guardrail.observe(sample(203, { simulationRatio: -1 })), false);
  assert.equal(guardrail.observe(sample(204, { renderFps: -1 })), false);
  assert.equal(guardrail.observe(sample(205)), false);
  assert.equal(guardrail.observe(sample(304)), false);
  assert.equal(guardrail.observe(sample(305)), true);
});

test('stopping or leaving full scientific mode restarts timing while retaining dismissal', () => {
  const guardrail = new PerformanceGuardrail({ warmupMs: 50, sustainMs: 100 });
  guardrail.observe(sample(0)); guardrail.observe(sample(50));
  assert.equal(guardrail.observe(sample(149, { running: false })), false);
  assert.equal(guardrail.observe(sample(200)), false);
  assert.equal(guardrail.observe(sample(250)), false);
  assert.equal(guardrail.observe(sample(349)), false);
  assert.equal(guardrail.observe(sample(350)), true);
  assert.equal(guardrail.observe(sample(351, { fullScientific: false })), false);
  assert.equal(guardrail.observe(sample(1000)), false);
  assert.equal(guardrail.observe(sample(1050)), false);
  assert.equal(guardrail.observe(sample(1150)), true);
  guardrail.dismiss();
  for (const nowMs of [2000, 3000, 9000]) assert.equal(guardrail.observe(sample(nowMs)), false, 'dismissal keeps full scientific observations quiet');
  guardrail.observe(sample(10000, { running: false }));
  assert.equal(guardrail.observe(sample(11000)), false); assert.equal(guardrail.observe(sample(20000)), false);
  guardrail.reset(); guardrail.observe(sample(21000)); guardrail.observe(sample(21050));
  assert.equal(guardrail.observe(sample(21150)), true);
});

test('threshold changes are atomic, validate inputs and re-arm a dismissed recommendation', () => {
  const guardrail = new PerformanceGuardrail({ warmupMs: 0, sustainMs: 10 });
  assert.throws(() => guardrail.configure({ minRenderFps: 10, minSimulationRatio: NaN }), /Invalid/);
  guardrail.observe(sample(0, { renderFps: 15, simulationRatio: 1 }));
  assert.equal(guardrail.observe(sample(10, { renderFps: 15, simulationRatio: 1 })), true, 'invalid patch retained the previous 20 fps threshold');
  guardrail.dismiss(); guardrail.configure({ minRenderFps: 10 });
  assert.equal(guardrail.observe(sample(20, { renderFps: 15, simulationRatio: 1 })), false);
  assert.equal(guardrail.observe(sample(30, { renderFps: 15, simulationRatio: 1 })), false);
  guardrail.observe(sample(40, { renderFps: 15, simulationRatio: .2 }));
  assert.equal(guardrail.observe(sample(50, { renderFps: 15, simulationRatio: .2 })), true);
  for (const options of [{ minRenderFps: 0 }, { minSimulationRatio: -1 }, { sustainMs: Infinity }, { warmupMs: -1 }, { unknown: 1 }]) assert.throws(() => guardrail.configure(options), /Invalid/);
});

test('observer returns recommendations without mutating inputs and a clock rollback restarts timing', () => {
  const guardrail = new PerformanceGuardrail({ warmupMs: 0, sustainMs: 10 });
  const current = Object.freeze(sample(100)); assert.equal(guardrail.observe(current), false);
  assert.equal(guardrail.observe(Object.freeze(sample(110))), true);
  assert.deepEqual(current, sample(100));
  assert.equal(guardrail.observe(sample(0)), false); assert.equal(guardrail.observe(sample(9)), false); assert.equal(guardrail.observe(sample(10)), true);
  assert.equal(guardrail.observe(sample(NaN)), false);
});
