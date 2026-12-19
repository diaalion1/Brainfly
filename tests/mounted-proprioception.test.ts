import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { reproductiveCurrents, validateReproductiveObservation, ZERO_REPRODUCTIVE_OBSERVATION } from '../src/reproduction/neural.ts';
import type { ReproductiveConfig, ReproductiveObservation } from '../src/reproduction/neural.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';

const profile = buildSandboxReceptorProfile();
const male: ReproductiveConfig = { sex: 'male', matingDrive: 1, receptivity: 0 };
const active: ReproductiveObservation = { courtshipOdor: 1, partnerVisual: 1, courtshipSong: 0, genitalContact: 1, mountedContact: 0 };

async function run(input: ReproductiveObservation, silence: readonly number[] = [], config = male) {
  const brain = new SandboxBackend(); await brain.initialize({ seed: 20261022, tickMs: 1 });
  brain.installReproductionProfile(profile); await brain.configureReproduction(config);
  const weights = brain.auditWeights();
  for (const index of silence) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: 1000 });
  await brain.stimulate(reproductiveCurrents(profile, 0, config, input));
  const result = await brain.step(1000), spikes = brain.readSpikeCounts().counts;
  assert.deepEqual(brain.auditWeights(), weights);
  await brain.dispose(); return { motors: result.motors, spikes };
}

test('mounted support is optional normalized supplemental input and its exact cells are inspectable sensory receptors', async () => {
  assert.equal(validateReproductiveObservation({ courtshipOdor: 0, partnerVisual: 0, courtshipSong: 0, genitalContact: 0 }).mountedContact, 0);
  for (const value of [NaN, -1, 1.01]) assert.throws(() => validateReproductiveObservation({ ...ZERO_REPRODUCTIVE_OBSERVATION, mountedContact: value }));
  const brain = new SandboxBackend(); await brain.initialize({ seed: 20261022, tickMs: 1 }); brain.installReproductionProfile(profile);
  for (const index of [3851, 3852]) assert.match((await brain.inspect(brain.neuronIdAt(index))).role, /mounted-support proprioceptive receptor/);
  assert.match((await brain.inspect(brain.neuronIdAt(3850))).role, /mounted-support inhibitory interneuron/);
  assert.deepEqual((await brain.readReproduction()).pools.mountedContact, ['3852', '3853']);
  await brain.dispose();
});

test('actual support-afferent spikes recruit inhibitory braking while preserving reproductive motor authority', async () => {
  const moving = await run(active), braking = await run({ ...active, mountedContact: 1 });
  assert.ok(moving.motors.forward > .05 && moving.motors.lift > .1);
  assert.equal(moving.spikes[3850], 0); assert.ok(braking.spikes[3851]! > 0 && braking.spikes[3852]! > 0 && braking.spikes[3850]! > 0);
  assert.equal(braking.motors.forward, 0); assert.equal(braking.motors.lift, 0);
  assert.equal(braking.motors.reproductive, moving.motors.reproductive);
  assert.ok(braking.motors.reproductive > 0);
  for (const silence of [[3851, 3852], [3850]]) {
    const ablated = await run({ ...active, mountedContact: 1 }, silence);
    assert.equal(ablated.spikes[3850], 0); assert.deepEqual(ablated.motors, moving.motors);
  }
});

test('support alone, internal state alone and motor ablation cannot author motion or reproductive output', async () => {
  for (const [config, input] of [
    [male, ZERO_REPRODUCTIVE_OBSERVATION],
    [male, { ...ZERO_REPRODUCTIVE_OBSERVATION, mountedContact: 1 }],
    [{ ...male, matingDrive: 0 }, { ...active, mountedContact: 1 }],
  ] as const) {
    const result = await run(input, [], config); assert.deepEqual(result.motors, ZERO_MOTORS);
  }
  const ablated = await run({ ...active, mountedContact: 1 }, Array.from({ length: 48 }, (_, i) => 4048 + i));
  assert.ok(ablated.spikes[3850]! > 0); assert.deepEqual(ablated.motors, ZERO_MOTORS);
});

test('mounted support afferent requires actual mutual upward contact and never writes body state', () => {
  const world = new WorldPhysics({ gravity: 0 }), scent = new ParticleScentField(), environment = new WorldSensorEnvironment();
  world.spawn({ id: 'male', sex: 'male', birthMode: 'SANDBOX', structureSeed: 20261022, position: { x: -.0003, y: .003, z: 0 } });
  world.spawn({ id: 'female', sex: 'female', birthMode: 'SANDBOX', structureSeed: 20261023, position: { x: 0, y: .002, z: 0 } });
  assert.equal(environment.sample(world, scent, 'male').reproduction.mountedContact, 0);
  world.step(.001, {});
  const before = world.bodies();
  assert.equal(environment.sample(world, scent, 'male').reproduction.mountedContact, 1);
  assert.equal(environment.sample(world, scent, 'female').reproduction.mountedContact, 0, 'lower partner has no upward upper-body support');
  assert.deepEqual(world.bodies(), before);
  const observations = world.contactObservations.bind(world);
  world.contactObservations = id => observations(id).map(contact => ({ ...contact, normal: { ...contact.normal, y: 0 } }));
  assert.equal(environment.sample(world, scent, 'male').reproduction.mountedContact, 0, 'side contact cannot recruit upper support');
  world.contactObservations = id => id === 'female' ? [] : observations(id);
  assert.equal(environment.sample(world, scent, 'male').reproduction.mountedContact, 0, 'one-sided contact is insufficient');
  world.contactObservations = observations;
  world.remove('female'); assert.equal(environment.sample(world, scent, 'male').reproduction.mountedContact, 0);
});
