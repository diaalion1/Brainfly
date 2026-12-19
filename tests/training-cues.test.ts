import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSandboxReceptorProfile, projectReceptorProfile } from '../src/mapping/sensory.ts';
import { buildTrainingProtocol } from '../src/training/cues.ts';
import type { TrainingControls } from '../src/training/cues.ts';

const controls: TrainingControls = { cueType: 'light', intensity: .6, outcome: 'sugar', strength: .8, dopamine: 1, windowTicks: 500 };

test('light/sugar pairing maps the declared visual and gustatory populations with separate actual inputs', () => {
  const profile = buildSandboxReceptorProfile(), protocol = buildTrainingProtocol(profile, controls);
  assert.deepEqual(protocol.cueCurrents.map(current => current.receptorId), profile.populations.visual.map(receptor => receptor.id));
  assert.deepEqual(protocol.reinforcementCurrents.map(current => current.receptorId), profile.populations.gustatory.map(receptor => receptor.id));
  assert.ok(protocol.cueCurrents.every(current => current.currentNA === .6));
  assert.ok(protocol.reinforcementCurrents.every(current => current.currentNA === .8));
  assert.equal(protocol.reward, .8); assert.equal(protocol.dopamine, 1); assert.equal(protocol.kind, 'pairing');
  assert.equal(protocol.currents.length, protocol.cueCurrents.length + protocol.reinforcementCurrents.length);
  assert.ok(Object.isFrozen(protocol)); assert.ok(Object.isFrozen(protocol.currents));
  assert.throws(() => { (protocol.cueCurrents[0] as { currentNA: number }).currentNA = 9; }, TypeError);
});

test('food odor respects each fixed receptor gain and punishment selects the noxious proxy only', () => {
  const profile = buildSandboxReceptorProfile(), protocol = buildTrainingProtocol(profile, { ...controls, cueType: 'food-odor', outcome: 'punishment', dopamine: .3 });
  assert.deepEqual(protocol.cueCurrents, profile.features.foodOdor.map(receptor => ({ receptorId: receptor.id, currentNA: .6 * receptor.currentGain })));
  assert.deepEqual(protocol.reinforcementCurrents.map(current => current.receptorId), profile.features.noxious.map(receptor => receptor.id));
  assert.equal(protocol.reward, -.8); assert.equal(protocol.dopamine, .3);
  assert.ok(protocol.cueCurrents.every(current => !profile.features.alarmOdor.some(receptor => receptor.id === current.receptorId)));
});

test('probe and unpaired controls retain the cue while removing reinforcement and every scalar learning gate', () => {
  const profile = buildSandboxReceptorProfile();
  for (const protocol of [buildTrainingProtocol(profile, controls, true), buildTrainingProtocol(profile, { ...controls, outcome: 'unpaired' })]) {
    assert.equal(protocol.reward, 0); assert.equal(protocol.dopamine, 0); assert.equal(protocol.kind, 'probe'); assert.equal(protocol.outcome, 'unpaired');
    assert.deepEqual(protocol.reinforcementCurrents, []); assert.deepEqual(protocol.currents, protocol.cueCurrents);
  }
  const zeroGate = buildTrainingProtocol(profile, { ...controls, dopamine: 0 }); assert.equal(zeroGate.dopamine, 0); assert.ok(zeroGate.reinforcementCurrents.length);
  const zeroCue = buildTrainingProtocol(profile, { ...controls, intensity: 0 }); assert.ok(zeroCue.cueCurrents.every(current => current.currentNA === 0));
});

test('missing source populations reject visibly instead of substituting unrelated retained afferents', () => {
  const profile = buildSandboxReceptorProfile();
  const visualOnly = projectReceptorProfile(profile, profile.populations.visual.map(receptor => receptor.id));
  assert.throws(() => buildTrainingProtocol(visualOnly, controls), /Gustatory sugar proxy receptors are unavailable/);
  assert.doesNotThrow(() => buildTrainingProtocol(visualOnly, controls, true));
  assert.throws(() => buildTrainingProtocol(visualOnly, { ...controls, cueType: 'food-odor' }, true), /Food odor cue receptors are unavailable/);
  assert.throws(() => buildTrainingProtocol(visualOnly, { ...controls, outcome: 'punishment' }), /Noxious punishment proxy receptors are unavailable/);
  for (const patch of [{ intensity: NaN }, { strength: -1 }, { dopamine: 2 }, { windowTicks: 1 }, { cueType: 'motor' }]) assert.throws(() => buildTrainingProtocol(profile, { ...controls, ...patch } as TrainingControls));
});
