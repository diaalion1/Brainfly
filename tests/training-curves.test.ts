import test from 'node:test';
import assert from 'node:assert/strict';
import { comparableTrainingTrials, trainingCurveData } from '../src/training/panel.ts';
import type { TrainingPanelSample } from '../src/training/panel.ts';

const sample: TrainingPanelSample = { tick: 500, startTick: 0, cue: 'Light cue', reward: .8, response: .125, changedSynapses: 17, applied: true,
  motors: { forward: 0, lateral: 0, yaw: 0, lift: 0, wingLeft: 0, wingRight: 0, proboscis: 0, reproductive: 0 } };

test('training plots preserve actual observations and original trial numbers after bounded-history drops', () => {
  const points = trainingCurveData([sample, { ...sample, tick: 1000, response: .375, changedSynapses: 21, reward: -.8 }], 12);
  assert.deepEqual(points, [
    { trial: 11, tick: 500, cue: 'Light cue', response: .125, changedSynapses: 17, outcome: 'sugar', applied: true },
    { trial: 12, tick: 1000, cue: 'Light cue', response: .375, changedSynapses: 21, outcome: 'punishment', applied: true },
  ]);
  assert.ok(Object.isFrozen(points)); assert.ok(Object.isFrozen(points[0]));
  assert.deepEqual(trainingCurveData([]), []);
});

test('probe, explicit pairing and zero-strength control labels follow measured protocol metadata', () => {
  const points = trainingCurveData([
    { ...sample, kind: 'probe', outcome: 'unpaired', reward: 0, changedSynapses: 0, applied: false },
    { ...sample, kind: 'pairing', outcome: 'sugar', reward: 0, changedSynapses: 0, applied: false },
    { ...sample, kind: 'pairing', outcome: 'punishment', reward: 0, changedSynapses: 0, applied: false },
  ]);
  assert.deepEqual(points.map(point => point.outcome), ['probe', 'sugar', 'punishment']);
  assert.ok(points.every(point => point.changedSynapses === 0));
  for (const patch of [{ response: NaN }, { response: 1.1 }, { changedSynapses: -1 }]) assert.throws(() => trainingCurveData([{ ...sample, ...patch }]));
  assert.throws(() => trainingCurveData([sample], 0));
});

test('proboscis curves cannot report unrelated locomotion as a conditioned feeding response', () => {
  const before = { ...sample, response: .95 }, after = { ...before, tick: 1000, motors: { ...before.motors, proboscis: .063 } };
  assert.deepEqual(trainingCurveData([before, after], 2, 'proboscis').map(point => point.response), [0, .063]);
  assert.deepEqual(trainingCurveData([before, after], 2, 'strongest').map(point => point.response), [.95, .95]);
});

test('response curves never join unlike stimuli, strengths, or measurement windows into a learning trajectory', () => {
  const measured: TrainingPanelSample = { ...sample, cueType: 'light', intensity: .8,
    responseMetric: 'mean strongest motor channel', responseWindowTicks: 250, responseSamples: 250 };
  assert.equal(comparableTrainingTrials(measured, { ...measured, tick: 1000, startTick: 500, outcome: 'unpaired', kind: 'probe', reward: 0 }), true,
    'a matching unreinforced probe can be compared with a cue-only observation before reinforcement');
  for (const change of [
    { cue: 'Food odor cue', cueType: 'food-odor' as const }, { intensity: .4 },
    { responseWindowTicks: 500 },
    { washoutTicks: 500 }, { isolated: true },
    { intensity: undefined }, { responseMetric: undefined },
  ]) assert.equal(comparableTrainingTrials(measured, { ...measured, ...change }), false);
  assert.equal(comparableTrainingTrials(sample, sample), false, 'unknown historical measurement conditions do not earn a connecting line');
});
