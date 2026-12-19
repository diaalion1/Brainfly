import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldPhysics, ZERO_MOTORS, yawQuaternion } from '../src/world/physics.ts';
import type { BodyState } from '../src/world/physics.ts';
import { createFlyMesh, updateFlyMesh, disposeFlyMesh } from '../src/world/fly-mesh.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { WorldSensorEnvironment, bodyLocalToWorld, courtshipGeometry } from '../src/mapping/world-sensors.ts';
import type { Fly } from '../src/contracts.ts';

const origin = { x: 0, y: .002, z: 0 };
function fly(id: string, sex: 'male' | 'female', position = origin): Fly { return { id, sex, position, birthMode: 'SANDBOX', structureSeed: 20261022 }; }
function setup(options: ConstructorParameters<typeof WorldSensorEnvironment>[0] = {}) {
  const world = new WorldPhysics({ gravity: 0 }); world.spawn(fly('male', 'male'));
  return { world, scent: new ParticleScentField({ turbulenceMPS: 0 }), environment: new WorldSensorEnvironment(options) };
}
function posed(state: BodyState, position: BodyState['position'], yaw = 0): BodyState { return { ...state, position, quaternion: yawQuaternion(yaw) }; }

test('opposite-sex identity supplies no odor without actual scent mass and receptor tuning preserves sex specificity', () => {
  const { world, scent, environment } = setup({ scentHalfSaturation: 1e7 });
  world.spawn(fly('female', 'female', { x: .004, y: .002, z: 0 }));
  assert.deepEqual(environment.sample(world, scent, 'male').reproduction.courtshipOdor, { left: 0, right: 0 });
  const before = environment.sample(world, scent, 'male'), probe = before.observations.antennae.left;
  scent.deposit('male', probe, 1e-4);
  assert.deepEqual(environment.sample(world, scent, 'male').reproduction.courtshipOdor, { left: 0, right: 0 });
  scent.deposit('female', probe, 1e-4);
  const sample = environment.sample(world, scent, 'male'), mass = sample.observations.olfactoryConcentrations.left.female!;
  assert.equal(sample.reproduction.courtshipOdor.left, mass / (mass + 1e7)); assert.ok(sample.reproduction.courtshipOdor.left > 0);
  assert.ok(environment.sample(world, scent, 'female').reproduction.courtshipOdor.left === 0, 'far mass must not turn identity into odor');
  world.damage('male', 'antennaLeft', 1e-4);
  const damaged = environment.sample(world, scent, 'male'); assert.equal(damaged.reproduction.courtshipOdor.left, 0); assert.ok(damaged.reproduction.courtshipOdor.right > 0);
});

test('courtship odor follows transported parcels and custom courtship mass without body/source mutation', () => {
  const { world, scent, environment } = setup({ scentHalfSaturation: 1e6 });
  scent.registerChemical({ id: 'courtship', label: 'Uncalibrated courtship cue', color: 0xffffff, diffusionM2S: 0, decayPerSecond: 0 });
  const probe = environment.sample(world, scent, 'male').observations.antennae.left; scent.deposit('courtship', probe, 1e-4);
  const bodies = world.bodies(), mass = scent.stats().activeMass, near = environment.sample(world, scent, 'male').reproduction.courtshipOdor.left;
  for (let i = 0; i < 10; i++) scent.step(.02, { x: .02, y: 0, z: 0 });
  assert.ok(environment.sample(world, scent, 'male').reproduction.courtshipOdor.left < near / 10);
  assert.deepEqual(world.bodies(), bodies); assert.equal(scent.stats().activeMass, mass);
  const physical = world.bodies(), field = scent.stats(); environment.sample(world, scent, 'male');
  assert.deepEqual(world.bodies(), physical); assert.deepEqual(scent.stats(), field);
});

test('partner vision requires illumination and an actual unobstructed fly ray, with bilateral spatial tuning', () => {
  const { world, scent, environment } = setup({ ambientLight: .6 });
  world.spawn(fly('female', 'female', { x: .004, y: .002, z: -.0015 }));
  const sample = environment.sample(world, scent, 'male');
  assert.ok(sample.reproduction.partnerVisual.left > sample.reproduction.partnerVisual.right); assert.ok(sample.reproduction.partnerVisual.right > 0);
  assert.equal(sample.observations.courtshipPartners[0]!.id, 'female'); assert.ok(sample.observations.courtshipPartners[0]!.visual > 0);
  assert.deepEqual(new WorldSensorEnvironment().sample(world, scent, 'male').reproduction.partnerVisual, { left: 0, right: 0 });
  world.addObject({ id: 'opaque-screen', position: { x: .0025, y: .002, z: -.0008 }, halfExtents: { x: .00015, y: .001, z: .003 }, massKg: 0 });
  assert.deepEqual(environment.sample(world, scent, 'male').reproduction.partnerVisual, { left: 0, right: 0 });
  world.remove('opaque-screen'); world.damage('male', 'head', 1e-4);
  assert.deepEqual(environment.sample(world, scent, 'male').reproduction.partnerVisual, { left: 0, right: 0 });
});

test('courtship song is only a neural wing-activity envelope with physical falloff and damage', () => {
  const { world, scent, environment } = setup(); world.spawn(fly('female', 'female', { x: .004, y: .002, z: 0 }));
  assert.deepEqual(environment.sample(world, scent, 'female').reproduction.courtshipSong, { left: 0, right: 0 });
  world.apply('male', { ...ZERO_MOTORS, wingLeft: 1 }, .02);
  const heard = environment.sample(world, scent, 'female'); assert.ok(heard.reproduction.courtshipSong.left > 0); assert.deepEqual(heard.reproduction.courtshipSong, heard.levels.auditory);
  assert.deepEqual(new WorldSensorEnvironment({ acousticRadiusM: .001 }).sample(world, scent, 'female').reproduction.courtshipSong, { left: 0, right: 0 });
  world.damage('male', 'wingLeft', 1e-4); assert.deepEqual(environment.sample(world, scent, 'female').reproduction.courtshipSong, { left: 0, right: 0 });
  world.apply('male', ZERO_MOTORS, .02); world.apply('female', { ...ZERO_MOTORS, wingLeft: 1 }, .02);
  assert.deepEqual(environment.sample(world, scent, 'female').reproduction.courtshipSong, { left: 0, right: 0 }, 'self wing motor activity is never a received signal');
});

test('front-to-rear contact is a mutual physical attempt cue and does not assert genital coupling', () => {
  const { world, scent, environment } = setup(); world.spawn(fly('female', 'female', { x: .0023, y: .002, z: 0 }));
  assert.equal(environment.sample(world, scent, 'male').reproduction.genitalContact, 0, 'proximity before a solver contact is insufficient');
  world.step(1 / 240, {});
  assert.ok(world.contactObservations('male').some(contact => contact.other.id === 'female'));
  assert.equal(environment.sample(world, scent, 'male').reproduction.genitalContact, 1);
  assert.equal(environment.sample(world, scent, 'female').reproduction.genitalContact, 1);
  assert.equal(courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female')).inContact, false, 'head-to-rear approach must not be logged as copulation');
  assert.ok(environment.sample(world, scent, 'male').observations.courtshipPartners[0]!.rearContact);
  world.remove('female'); assert.equal(environment.sample(world, scent, 'male').reproduction.genitalContact, 0);
});

test('strict mating geometry requires parallel posterior alignment, male mounting, opposite sexes, and healthy abdomen', () => {
  const { world } = setup(); world.spawn(fly('female', 'female', { x: .004, y: .002, z: 0 }));
  const male = world.bodySnapshot('male'), female = posed(world.bodySnapshot('female'), origin);
  const mounted = posed(male, { x: -.0003, y: .0032, z: 0 });
  assert.equal(courtshipGeometry(mounted, female).inContact, true); assert.deepEqual(courtshipGeometry(female, mounted), courtshipGeometry(mounted, female));
  const cases = [posed(male, { x: -.0023, y: .002, z: 0 }), posed(male, { x: -.0003, y: .0032, z: .0008 }), posed(male, { x: -.0003, y: .002, z: 0 }),
    posed(male, { x: .0003, y: .0032, z: 0 }), posed(male, { x: -.0003, y: .0032, z: 0 }, Math.PI), posed(male, { x: -.0003, y: .005, z: 0 })];
  for (const invalid of cases) assert.equal(courtshipGeometry(invalid, female).inContact, false);
  assert.equal(courtshipGeometry(mounted, { ...female, fly: { ...female.fly, sex: 'male' } }).inContact, false);
  assert.equal(courtshipGeometry({ ...mounted, damage: { ...mounted.damage, abdomen: 1 } }, female).inContact, false);
  assert.equal(courtshipGeometry(mounted, mounted).inContact, false);
});

test('mounted posterior geometry can coexist with genuine bilateral solver contacts without creating motor activity', () => {
  const world = new WorldPhysics({ gravity: 0 });
  world.spawn(fly('male', 'male', { x: -.0003, y: .00315, z: 0 })); world.spawn(fly('female', 'female', origin));
  world.step(1 / 240, {});
  assert.ok(world.contactObservations('male').some(contact => contact.other.id === 'female'));
  assert.ok(world.contactObservations('female').some(contact => contact.other.id === 'male'));
  assert.equal(courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female')).inContact, true);
  const environment = new WorldSensorEnvironment(), scent = new ParticleScentField();
  assert.equal(environment.sample(world, scent, 'male').reproduction.genitalContact, 1);
  assert.deepEqual(world.bodySnapshot('male').motors, ZERO_MOTORS); assert.deepEqual(world.bodySnapshot('female').motors, ZERO_MOTORS);
});

test('side-by-side and opposite-heading contact do not supply the rear-contact afferent', () => {
  const { world, scent, environment } = setup(); world.spawn(fly('female', 'female', { x: 0, y: .002, z: .0009 })); world.step(1 / 240, {});
  assert.ok(world.contactObservations('male').some(contact => contact.other.id === 'female'));
  assert.equal(environment.sample(world, scent, 'male').reproduction.genitalContact, 0);
  const other = setup(); other.world.spawn(fly('female', 'female', { x: .0023, y: .002, z: 0 }));
  const femaleBody = other.world.engine.bodies.find(body => body.mass === 1.2)!; const q = yawQuaternion(Math.PI); femaleBody.quaternion.set(q.x, q.y, q.z, q.w); femaleBody.aabbNeedsUpdate = true;
  other.world.step(1 / 240, {}); assert.equal(other.environment.sample(other.world, other.scent, 'male').reproduction.genitalContact, 0);
});

test('sex-specific morphology remains static and reproductive abdomen articulation copies only the motor joint', () => {
  const { world } = setup(); const male = createFlyMesh({ sex: 'male', structureSeed: 22 }), female = createFlyMesh({ sex: 'female', structureSeed: 22 });
  assert.ok(male.getObjectByName('Male black terminal segments')); assert.ok(male.getObjectByName('Male foreleg sex-comb illustration')); assert.equal(female.getObjectByName('Male foreleg sex-comb illustration'), undefined);
  assert.ok(female.getObjectByName('Pointed ovipositor region')); assert.ok(female.getObjectByName('Longer pointed female abdomen'));
  updateFlyMesh(male, world.bodySnapshot('male')); assert.equal(male.userData.parts.abdomen!.rotation.z, 0);
  world.apply('male', { ...ZERO_MOTORS, reproductive: .8 }, .1); const state = world.bodySnapshot('male'); updateFlyMesh(male, state);
  assert.equal(male.userData.parts.abdomen!.rotation.z, state.joints[12]! * .45); assert.ok(male.userData.parts.abdomen!.rotation.z > .3);
  const angle = male.userData.parts.abdomen!.rotation.z; updateFlyMesh(male, state); assert.equal(male.userData.parts.abdomen!.rotation.z, angle);
  assert.deepEqual(bodyLocalToWorld(state, { x: 0, y: 0, z: 0 }), state.position); disposeFlyMesh(male); disposeFlyMesh(female);
});
