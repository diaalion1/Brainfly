import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { reproductivePools, ZERO_REPRODUCTIVE_OBSERVATION } from '../src/reproduction/neural.ts';
import { prepareSensorySnapshot } from '../src/runtime/sensory-delivery.ts';
import type { WorldSensoryInput } from '../src/runtime/sensory-delivery.ts';
import { SessionTraining } from '../src/training/session.ts';

test('training overlays add to physical receptors, accept signed inhibition and clamp to backend current bounds', () => {
  const profile = buildSandboxReceptorProfile(), receptorId = profile.populations.visual[0].id;
  const base = prepareSensorySnapshot(profile, 17, { levels: { visual: .5 } });
  const baseline = new Map(base.currents.map(current => [current.receptorId, current.currentNA]));
  const snapshot = prepareSensorySnapshot(profile, 17, { levels: { visual: .5 }, trainingCurrents: [{ receptorId, currentNA: -.75 }] });
  for (const current of snapshot.currents) assert.equal(current.currentNA, current.receptorId === receptorId ? (baseline.get(receptorId) ?? 0) - .75 : baseline.get(current.receptorId));
  assert.equal(snapshot.tick, 17); assert.ok(Object.isFrozen(snapshot.currents));
  const saturated = prepareSensorySnapshot(profile, 17, { levels: { visual: 1 }, trainingCurrents: [{ receptorId, currentNA: 100 }] });
  assert.equal(saturated.currents.find(current => current.receptorId === receptorId)?.currentNA, 100);
  const inhibited = prepareSensorySnapshot(profile, 17, { levels: {}, trainingCurrents: [{ receptorId, currentNA: -100 }] });
  assert.equal(inhibited.currents[0].currentNA, -100);
});

test('training overlay accepts supplemental declared courtship receptors and retains them through real neural batches', async () => {
  const brain = new SandboxBackend(), profile = buildSandboxReceptorProfile();
  await brain.initialize({ seed: 20261023, tickMs: 1 }); brain.installReproductionProfile(profile);
  const receptorId = reproductivePools(profile).courtshipOdor[0];
  assert.equal(profile.receptors.some(cell => cell.id === receptorId), false, 'reproduces the formerly rejected supplemental receptor');
  const training = new SessionTraining(brain, { flyId: 'a', tickMs: 1 });
  try {
    await training.startCue({ tick: 0, cue: 'courtship cue', currents: [{ receptorId, currentNA: 1 }], windowTicks: 100, reward: 1 });
    for (let tick = 0; tick < 100; tick += 20) {
      const current = training.pending()!;
      const stimulus = prepareSensorySnapshot(profile, tick, { levels: { visual: .5 }, reproduction: ZERO_REPRODUCTIVE_OBSERVATION, trainingCurrents: current.currents }, { sex: 'female', matingDrive: 0, receptivity: 0 });
      assert.equal(stimulus.currents.find(input => input.receptorId === receptorId)?.currentNA, 1);
      assert.ok(stimulus.currents.some(input => profile.populations.visual.some(cell => cell.id === input.receptorId)));
      await brain.stimulate(stimulus); await brain.step(20);
    }
    assert.ok(brain.readSpikeCounts().counts[Number(receptorId) - 1] > 0);
    await training.finishTrial(100); assert.equal(training.pending(), null);
    await training.reset(); assert.equal(brain.auditWeights().changedSynapses, 0);
  } finally { await brain.dispose(); }
});

test('training overlays reject duplicate, malformed, nonfinite and nonreceptor inputs before delivery', () => {
  const profile = buildSandboxReceptorProfile(), receptorId = profile.receptors[0].id;
  for (const trainingCurrents of [
    [{ receptorId, currentNA: 1 }, { receptorId, currentNA: 1 }],
    [{ receptorId: '4049', currentNA: 1 }],
    [{ receptorId: '3721', currentNA: 1 }],
    [{ receptorId, currentNA: NaN }], [{ receptorId, currentNA: -101 }],
    [null], null, {}, 'not currents',
  ]) assert.throws(() => prepareSensorySnapshot(profile, 1, { levels: {}, trainingCurrents } as unknown as WorldSensoryInput));
});

test('training inhibition sums after reproductive receptor recruitment instead of being overwritten', () => {
  const profile = buildSandboxReceptorProfile(), receptorId = reproductivePools(profile).courtshipOdor[0];
  const snapshot = prepareSensorySnapshot(profile, 1, { levels: {}, reproduction: { ...ZERO_REPRODUCTIVE_OBSERVATION, courtshipOdor: 1 }, trainingCurrents: [{ receptorId, currentNA: -2 }] }, { sex: 'female', matingDrive: 0, receptivity: 1 });
  assert.equal(snapshot.currents.find(current => current.receptorId === receptorId)?.currentNA, -1);
});
