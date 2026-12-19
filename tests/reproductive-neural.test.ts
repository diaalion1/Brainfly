import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { reproductiveCurrents, ZERO_REPRODUCTIVE_OBSERVATION, validateReproductiveConfig, validateReproductiveObservation } from '../src/reproduction/neural.ts';
import type { ReproductiveConfig, ReproductiveObservation } from '../src/reproduction/neural.ts';

const profile = buildSandboxReceptorProfile();
async function trial(config: ReproductiveConfig, input: ReproductiveObservation, silence: 'none' | 'state' | 'motors' = 'none') {
  const brain = new SandboxBackend(); await brain.initialize({ seed: 20261022, tickMs: 1 }); brain.installReproductionProfile(profile); await brain.configureReproduction(config);
  const before = brain.auditWeights();
  if (silence !== 'none') for (let index = silence === 'motors' ? 4048 : 3720; index < (silence === 'motors' ? 4096 : 3728); index++) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: 1000 });
  await brain.stimulate(reproductiveCurrents(profile, 0, config, input));
  const result = await brain.step(600), state = await brain.readReproduction();
  assert.deepEqual(brain.auditWeights(), before); return { brain, motors: result.motors, state };
}
const male: ReproductiveConfig = { sex: 'male', matingDrive: 1, receptivity: 0 };
const female: ReproductiveConfig = { sex: 'female', matingDrive: 0, receptivity: 1 };

test('exact supplemental reproductive IDs inspect as receptors, state cells and descending proxies', async () => {
  const brain = new SandboxBackend(); await brain.initialize({ seed: 20261022, tickMs: 1 }); brain.installReproductionProfile(profile);
  const before = brain.auditWeights();
  for (const [index, label] of [[3696, /interoceptor: mating drive/], [3700, /interoceptor: receptivity/], [3704, /courtship sensory receptor/], [3712, /coincidence relay/], [3720, /mating-drive neural state/], [3724, /receptivity neural state/], [3984, /descending proxy/]] as const) assert.match((await brain.inspect(brain.neuronIdAt(index))).role, label);
  const readout = await brain.readReproduction(); assert.deepEqual(readout.statePools.drive, ['3721', '3722', '3723', '3724']); assert.deepEqual(readout.statePools.receptivity, ['3725', '3726', '3727', '3728']);
  assert.deepEqual(brain.auditWeights(), before); assert.ok(Object.values(await brain.readMotor()).every(value => value === 0)); await brain.dispose();
});

test('reproductive config validates atomically and normalized physical cues reject malformed values', () => {
  assert.throws(() => validateReproductiveConfig({ ...male, matingDrive: NaN }));
  assert.throws(() => validateReproductiveConfig({ ...male, receptivity: 1.1 }));
  assert.throws(() => validateReproductiveObservation({ ...ZERO_REPRODUCTIVE_OBSERVATION, genitalContact: -1 }));
});
test('sexed interoceptive states spike without authoring any motor output; reset retains sex and clears state', async () => {
  for (const config of [male, female]) {
    const { brain, motors, state } = await trial(config, ZERO_REPRODUCTIVE_OBSERVATION);
    assert.ok(config.sex === 'male' ? state.driveHz > 0 : state.receptivityHz > 0);
    assert.ok(Object.values(motors).every(value => value === 0), JSON.stringify(motors));
    await brain.resetToBaseline(); const reset = await brain.readReproduction();
    assert.equal(reset.sex, config.sex); assert.equal(reset.matingDrive, 0); assert.equal(reset.receptivity, 0); assert.equal(reset.driveHz, 0); assert.equal(reset.receptivityHz, 0);
    await assert.rejects(brain.configureReproduction({ ...config, matingDrive: NaN })); assert.equal((await brain.readReproduction()).matingDrive, 0);
  }
});
test('male cue coincidence produces orienting, wing and attempted-copulation motors, with zero-drive and neural ablations', async () => {
  const input = { courtshipOdor: { left: 1, right: 0 }, partnerVisual: { left: 1, right: 0 }, courtshipSong: 0, genitalContact: 1 };
  const orienting = await trial(male, { ...input, genitalContact: 0 });
  assert.ok(orienting.motors.forward > 0 && orienting.motors.yaw > 0, JSON.stringify(orienting.motors));
  const active = await trial(male, input);
  assert.ok(active.motors.forward > 0, JSON.stringify(active.motors));
  assert.equal(active.motors.yaw, 0, 'rear contact recruits the static neural yaw brake');
  assert.ok(active.motors.wingLeft > 0 && active.motors.reproductive > 0 && active.motors.lift > 0, JSON.stringify(active.motors));
  for (const condition of ['zero-drive', 'state', 'motors'] as const) {
    const result = await trial(condition === 'zero-drive' ? { ...male, matingDrive: 0 } : male, input, condition === 'zero-drive' ? 'none' : condition);
    assert.ok(Object.values(result.motors).every(value => value === 0), `${condition}: ${JSON.stringify(result.motors)}`);
  }
});
test('female acceptance requires receptivity, observed song and contact, never a male stage timer', async () => {
  const input = { ...ZERO_REPRODUCTIVE_OBSERVATION, courtshipSong: .005, genitalContact: 1 };
  const active = await trial(female, input); assert.ok(active.motors.reproductive > 0, JSON.stringify(active.motors));
  for (const [config, observation] of [[{ ...female, receptivity: 0 }, input], [female, { ...input, courtshipSong: 0 }], [female, { ...input, genitalContact: 0 }]] as const) {
    const inactive = await trial(config, observation); assert.equal(inactive.motors.reproductive, 0, JSON.stringify(inactive.motors));
  }
});

test('a visible partner can recruit neural wing output when transported odor is absent, with state and motor controls', async () => {
  const input = { ...ZERO_REPRODUCTIVE_OBSERVATION, partnerVisual: { left: .05, right: .025 } };
  const active = await trial(male, input);
  assert.ok(active.motors.wingLeft > 0 || active.motors.wingRight > 0);
  assert.equal(active.motors.reproductive, 0, 'visibility cannot replace physical rear contact');
  for (const [config, silence] of [[{ ...male, matingDrive: 0 }, 'none'], [male, 'state'], [male, 'motors']] as const) {
    const result = await trial(config, input, silence);
    assert.ok(Object.values(result.motors).every(value => value === 0));
  }
});
