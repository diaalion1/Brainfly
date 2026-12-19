import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldPhysics, ZERO_MOTORS, yawQuaternion } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { WorldSensorEnvironment, bodyLocalToWorld } from '../src/mapping/world-sensors.ts';
import type { Fly, MotorChannels } from '../src/contracts.ts';
import type { SensoryLevel } from '../src/mapping/sensory.ts';

const origin = { x: 0, y: .00061, z: 0 };
function fly(id = 'observer', position = origin): Fly { return { id, position, sex: 'male', birthMode: 'SANDBOX', structureSeed: 20261022 }; }
function setup(options: ConstructorParameters<typeof WorldSensorEnvironment>[0] = {}): { world: WorldPhysics; scent: ParticleScentField; environment: WorldSensorEnvironment } {
  const world = new WorldPhysics(); world.spawn(fly());
  return { world, scent: new ParticleScentField({ turbulenceMPS: 0 }), environment: new WorldSensorEnvironment(options) };
}
function motors(patch: Partial<MotorChannels>): MotorChannels { return { ...ZERO_MOTORS, ...patch }; }
function bilateral(value: SensoryLevel | undefined): { left: number; right: number } { assert.equal(typeof value, 'object'); return value as { left: number; right: number }; }
function close(a: number, b: number, tolerance = 1e-12): void { assert.ok(Math.abs(a - b) <= tolerance, `${a} differs from ${b}`); }
function settle(world: WorldPhysics): void { for (let i = 0; i < 720; i++) world.step(1 / 240, {}); }

test('physical ray queries exclude self and return the closest actual rigid object in SI metres', () => {
  const { world } = setup();
  world.addObject({ id: 'occluder', position: { x: .003, y: .001, z: 0 }, halfExtents: { x: .00025, y: .001, z: .002 }, massKg: 0 });
  world.addObject({ id: 'far', position: { x: .006, y: .001, z: 0 }, halfExtents: { x: .00025, y: .001, z: .002 }, massKg: 0 });
  const hit = world.raycast(origin, { x: 1, y: 0, z: 0 }, .008, 'observer');
  assert.equal(hit?.id, 'occluder'); assert.equal(hit?.kind, 'object'); close(hit!.distanceM, .00275);
  const selfHit = world.raycast({ x: -.002, y: .00061, z: 0 }, { x: 1, y: 0, z: 0 }, .008);
  assert.equal(selfHit?.id, 'observer');
  assert.throws(() => world.raycast(origin, { x: 0, y: 0, z: 0 }, .008), /nonzero/);
});

test('vision observes actual light line of sight and geometry, with opaque occlusion', () => {
  const { world, scent, environment } = setup();
  environment.setLight({ id: 'lamp', position: { x: .007, y: .00076, z: 0 }, radius: .02, intensity: 1 });
  const visible = environment.sample(world, scent, 'observer');
  assert.ok(bilateral(visible.levels.visual).left > .3);
  world.addObject({ id: 'screen', position: { x: .003, y: .001, z: 0 }, halfExtents: { x: .0001, y: .001, z: .003 }, massKg: 0 });
  const blocked = environment.sample(world, scent, 'observer');
  assert.deepEqual(blocked.levels.visual, { left: 0, right: 0 });
  assert.equal(blocked.observations.vision.left[2]?.id, 'screen');
  world.remove('screen'); assert.ok(bilateral(environment.sample(world, scent, 'observer').levels.visual).right > 0);
  const contrast = new WorldSensorEnvironment({ ambientLight: .5 });
  assert.ok(bilateral(contrast.sample(world, scent, 'observer').levels.visual).left > 0, 'actual arena walls supply contrast when ambient light is configured');
});

test('bilateral olfaction is exactly sampled from the visible-parcel concentration field at transformed antennae', () => {
  const { world, scent, environment } = setup({ scentHalfSaturation: 1e7 });
  const before = environment.sample(world, scent, 'observer');
  const position = before.observations.antennae.left;
  scent.deposit('food', position, 1e-4);
  const sample = environment.sample(world, scent, 'observer');
  assert.deepEqual(sample.observations.olfactoryConcentrations.left, { ...scent.sampleScent(position).concentration });
  const concentration = Object.values(sample.observations.olfactoryConcentrations.left).reduce((a, b) => a + b, 0);
  close(bilateral(sample.levels.olfactory).left, concentration / (concentration + 1e7));
  assert.ok(concentration > 0); close(scent.stats().activeMass, 1e-4);
  world.damage('observer', 'antennaLeft', 1e-4);
  const damaged = environment.sample(world, scent, 'observer');
  assert.equal(bilateral(damaged.levels.olfactory).left, 0); assert.ok(bilateral(damaged.levels.olfactory).right > 0);
});

test('gustation requires an actual collision contact overlapping local sugar and remains valid during sleep', () => {
  const { world, scent, environment } = setup();
  environment.setSugar({ id: 'sugar', position: { x: 0, y: 0, z: 0 }, radius: .0015, concentration: 3 });
  assert.equal(environment.sample(world, scent, 'observer').levels.gustatory, 0, 'no authored distance-only tasting before a collision');
  settle(world);
  const sample = environment.sample(world, scent, 'observer');
  assert.ok(sample.observations.contacts.some(contact => contact.other.id === 'floor'));
  assert.ok(sample.observations.contactForceN > 0);
  assert.ok((sample.levels.gustatory as number) > .6);
  assert.ok((sample.levels.mechano as number) > 0);
  const restingBody = world.engine.bodies.find(body => body.mass > 0)!; assert.equal(restingBody.sleepState, 2);
  world.step(.02, {}); assert.ok((environment.sample(world, scent, 'observer').levels.gustatory as number) > .6);
  environment.setSugar({ id: 'sugar', position: { x: .006, y: 0, z: 0 }, radius: .0015, concentration: 3 });
  assert.equal(environment.sample(world, scent, 'observer').levels.gustatory, 0);
});

test('touch records real object collision force and vibration; removal clears the cached contact', () => {
  const { world, scent, environment } = setup();
  world.addObject({ id: 'wall', position: { x: .003, y: .001, z: 0 }, halfExtents: { x: .00025, y: .001, z: .002 }, massKg: 0 });
  let objectTouch = false, vibration = false;
  for (let i = 0; i < 300; i++) {
    world.step(1 / 240, { observer: motors({ forward: 1 }) });
    const sample = environment.sample(world, scent, 'observer');
    objectTouch ||= sample.observations.contacts.some(contact => contact.other.id === 'wall');
    vibration ||= sample.observations.vibrationSpeedMPS > 1e-7;
  }
  assert.ok(objectTouch); assert.ok(vibration);
  world.remove('wall'); assert.ok(world.contactObservations('observer').every(contact => contact.other.id !== 'wall'));
  const state = world.bodySnapshot('observer'); const observation = world.contactObservations('observer');
  if (observation[0]) (observation[0].position as { x: number }).x = 99;
  assert.deepEqual(world.bodySnapshot('observer'), state);
});

test('sleeping contact retention rejects a moved participant and clears historical impact speed', () => {
  const world = new WorldPhysics({ gravity: 0 });
  world.spawn(fly('a', { x: 0, y: .002, z: 0 })); world.spawn(fly('b', { x: .0014, y: .002, z: 0 }));
  // Inspect the initial collision before additional solver steps separate the
  // deliberately overlapping zero-gravity fixture.
  world.step(world.fixedSeconds, {});
  assert.ok(world.contactObservations('a').some(contact => contact.other.id === 'b'));
  const [a, b] = world.engine.bodies.filter(body => body.mass > 0);
  a!.sleep(); b!.sleep(); world.step(world.fixedSeconds, {});
  const retained = world.contactObservations('a');
  assert.ok(retained.some(contact => contact.other.id === 'b'));
  assert.ok(retained.every(contact => contact.impactSpeedMPS === 0), 'a previous impact must not become persistent vibration');
  b!.position.x = 7; b!.aabbNeedsUpdate = true; world.engine.broadphase.dirty = true;
  world.step(.02, {});
  assert.equal(world.engine.contacts.length, 0); assert.equal(a!.sleepState, 2);
  assert.deepEqual(world.contactObservations('a'), [], 'the unmoved sleeping observer must not sense a moved neighbor');
});

test('contact retention validates observer pose and participant existence while preserving static floor support', () => {
  const { world } = setup(); settle(world);
  const floor = world.contactObservations('observer'); assert.ok(floor.some(contact => contact.other.id === 'floor'));
  world.step(.02, {}); assert.ok(world.contactObservations('observer').some(contact => contact.other.id === 'floor'));
  assert.ok(world.contactObservations('observer').every(contact => contact.impactSpeedMPS === 0));
  const observer = world.engine.bodies.find(body => body.mass > 0)!;
  observer.position.y = 3; observer.aabbNeedsUpdate = true; world.engine.broadphase.dirty = true;
  world.step(.02, {}); assert.deepEqual(world.contactObservations('observer'), []);

  const pair = new WorldPhysics({ gravity: 0 });
  pair.spawn(fly('a', { x: 0, y: .002, z: 0 })); pair.spawn(fly('b', { x: .0014, y: .002, z: 0 })); pair.step(pair.fixedSeconds, {});
  for (const body of pair.engine.bodies.filter(body => body.mass > 0)) body.sleep();
  pair.step(pair.fixedSeconds, {}); assert.ok(pair.contactObservations('a').some(contact => contact.other.id === 'b'));
  pair.remove('b'); assert.deepEqual(pair.contactObservations('a'), []);
  pair.step(.02, {}); assert.deepEqual(pair.contactObservations('a'), []);
});

test('humidity/temperature are local configurable fields, and damaged antennae lose only their own input', () => {
  const { world, scent, environment } = setup();
  const neutral = environment.sample(world, scent, 'observer');
  assert.deepEqual(neutral.levels.hygro, { left: 0, right: 0 }); assert.deepEqual(neutral.levels.thermo, { left: 0, right: 0 });
  const position = neutral.observations.antennae.left;
  environment.setHumidity({ id: 'droplet', position, radius: .0002, delta: .25 });
  environment.setTemperature({ id: 'warm-spot', position, radius: .0002, delta: 6 });
  const local = environment.sample(world, scent, 'observer');
  close(bilateral(local.levels.hygro).left, .5); close(bilateral(local.levels.thermo).left, .4);
  assert.equal(bilateral(local.levels.hygro).right, 0); assert.equal(bilateral(local.levels.thermo).right, 0);
  world.damage('observer', 'antennaLeft', 1e-4);
  assert.equal(bilateral(environment.sample(world, scent, 'observer').levels.thermo).left, 0);
  assert.equal(environment.sample(world, scent, 'observer').observations.damageFraction, 1);
  environment.removeSource('warm-spot'); assert.equal(environment.sources().temperature.length, 0);
});

test('external substrate vibration is sampled locally only through actual contacts', () => {
  const { world, scent, environment } = setup();
  environment.setVibration({ id: 'shaker', position: { x: 0, y: 0, z: 0 }, radius: .002, amplitudeMPS: .01 });
  assert.equal(environment.sample(world, scent, 'observer').observations.externalVibrationMPS, 0);
  settle(world);
  const sample = environment.sample(world, scent, 'observer');
  assert.ok(sample.observations.externalVibrationMPS > .009);
  assert.ok((sample.levels.mechano as number) > .9);
  environment.setVibration({ id: 'shaker', position: { x: .006, y: 0, z: 0 }, radius: .002, amplitudeMPS: .01 });
  assert.equal(environment.sample(world, scent, 'observer').observations.externalVibrationMPS, 0);
  environment.removeSource('shaker'); assert.equal(environment.sources().vibration.length, 0);
});

test('auditory observations require another fly actual neural wing actuator channels and respect distance and damage', () => {
  const { world, scent, environment } = setup();
  world.spawn(fly('neighbor', { x: .004, y: .00061, z: 0 }));
  assert.deepEqual(environment.sample(world, scent, 'observer').levels.auditory, { left: 0, right: 0 });
  world.apply('neighbor', motors({ wingLeft: 1, wingRight: 1 }), .01);
  const sample = environment.sample(world, scent, 'observer'); assert.ok(bilateral(sample.levels.auditory).left > 0);
  const distant = new WorldSensorEnvironment({ acousticRadiusM: .001 });
  assert.deepEqual(distant.sample(world, scent, 'observer').levels.auditory, { left: 0, right: 0 });
  world.damage('neighbor', 'wingLeft', 1e-4); world.damage('neighbor', 'wingRight', 1e-4);
  assert.deepEqual(environment.sample(world, scent, 'observer').levels.auditory, { left: 0, right: 0 });
  world.apply('observer', motors({ wingLeft: 1 }), .01);
  assert.deepEqual(environment.sample(world, scent, 'observer').levels.auditory, { left: 0, right: 0 }, 'self wing commands are excluded');
});

test('body-relative probes follow quaternion rotation and subsequent physical motion', () => {
  const p = bodyLocalToWorld({ position: { x: .002, y: .001, z: -.003 }, quaternion: yawQuaternion(Math.PI / 2) }, { x: .001, y: .0001, z: -.0002 });
  close(p.x, .0018); close(p.y, .0011); close(p.z, -.004);
  const { world, scent, environment } = setup(); const before = environment.sample(world, scent, 'observer');
  for (let i = 0; i < 20; i++) world.step(.004, { observer: motors({ forward: .8, yaw: .6 }) });
  const state = world.bodySnapshot('observer'); const after = environment.sample(world, scent, 'observer');
  assert.notDeepEqual(after.observations.antennae.left, before.observations.antennae.left);
  assert.deepEqual(after.observations.antennae.left, bodyLocalToWorld(state, { x: .00109, y: .00013, z: -.00015 }));
});

test('sampling is deterministic and never mutates physical bodies, source definitions or scent mass', () => {
  const { world, scent, environment } = setup(); settle(world);
  const light = { id: 'lamp', position: { x: .007, y: .002, z: 0 }, radius: .02, intensity: 1 };
  environment.setLight(light); scent.deposit('food', { x: .001, y: .0007, z: 0 }, 1e-5);
  const bodies = world.bodies(), field = scent.stats(), sources = environment.sources();
  const first = environment.sample(world, scent, 'observer'); const second = environment.sample(world, scent, 'observer');
  assert.deepEqual(first, second); assert.deepEqual(world.bodies(), bodies); assert.deepEqual(scent.stats(), field); assert.deepEqual(environment.sources(), sources);
  light.position.x = -.007; (sources.lights[0]!.position as { x: number }).x = 1;
  assert.equal(environment.sources().lights[0]!.position.x, .007);
  (first.observations.antennae.left as { x: number }).x = 42;
  assert.deepEqual(environment.sample(world, scent, 'observer'), second);
});

test('physical field validation rejects invalid updates atomically', () => {
  const { environment } = setup();
  const source = { id: 'heat', position: origin, radius: .001, delta: 5 };
  environment.setTemperature(source);
  assert.throws(() => environment.setTemperature({ ...source, delta: NaN }), /finite/);
  assert.equal(environment.sources().temperature[0]!.delta, 5);
  assert.throws(() => environment.setHumidity({ ...source, radius: 0, delta: .5 }), /finite/);
  assert.throws(() => new WorldSensorEnvironment({ scentHalfSaturation: 0 }), /finite/);
  assert.throws(() => new WorldSensorEnvironment({ ambientHumidity: 2 }), /finite/);
});
