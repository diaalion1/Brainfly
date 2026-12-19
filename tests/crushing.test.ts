import test from 'node:test';
import assert from 'node:assert/strict';
import { Box } from 'cannon-es';
import { BODY_PARTS, WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { crushWorldObject } from '../src/world/crushing.ts';
import { createFlyMesh, disposeFlyMesh, updateFlyMesh } from '../src/world/fly-mesh.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { buildSandboxReceptorProfile, encodeSensoryFrame } from '../src/mapping/sensory.ts';
import type { Fly } from '../src/contracts.ts';

const fly: Fly = { id: 'fly', sex: 'male', birthMode: 'SANDBOX', position: { x: 0, y: .00061, z: 0 }, structureSeed: 20261024 };
const close = (a: number, b: number, epsilon = 1e-12): void => assert.ok(Math.abs(a - b) < epsilon, `${a} differs from ${b}`);
const sides = (value: unknown): { left: number; right: number } => value as { left: number; right: number };

test('object crushing compresses actual collision boxes on every axis, anchors the negative face and preserves mass', () => {
  for (const axis of ['x', 'y', 'z'] as const) {
    const world = new WorldPhysics(), spec = { id: 'object', position: { x: .003, y: .002, z: 0 }, halfExtents: { x: .001, y: .001, z: .001 }, massKg: 1e-6 };
    world.addObject(spec); const before = world.objectStates()[0]!;
    const after = world.crushObject('object', 5e-5, axis), solver = world.engine.bodies.find(body => body.mass === 1)!;
    close(after.halfExtents[axis], before.halfExtents[axis] * .55);
    close(after.position[axis] - after.halfExtents[axis], before.position[axis] - before.halfExtents[axis]);
    assert.equal(after.massKg, before.massKg); assert.equal(solver.mass, 1);
    assert.ok(solver.shapes[0] instanceof Box); close((solver.shapes[0] as Box).halfExtents[axis], after.halfExtents[axis] * 1000);
    assert.equal(after.crush?.[axis], .5); assert.equal(world.engine.broadphase.dirty, true);
    const full = world.crushObject('object', 5e-5, axis); close(full.halfExtents[axis], before.halfExtents[axis] * .1);
    close(world.crushObject('object', 1, axis).halfExtents[axis], full.halfExtents[axis]);
    for (const other of ['x', 'y', 'z'] as const) if (other !== axis) close(full.halfExtents[other], before.halfExtents[other]);
  }
});

test('crushed object raycasts and scent barriers agree with the same newly compressed geometry', () => {
  const world = new WorldPhysics(), scent = new ParticleScentField({ turbulenceMPS: 0 });
  world.addObject({ id: 'barrier', position: { x: .003, y: .001, z: 0 }, halfExtents: { x: .001, y: .001, z: .001 }, massKg: 0 });
  scent.addBarrier({ id: 'barrier', min: { x: .002, y: 0, z: -.001 }, max: { x: .004, y: .002, z: .001 } });
  assert.equal(world.raycast({ x: 0, y: .0015, z: 0 }, { x: 1, y: 0, z: 0 }, .006)?.id, 'barrier');
  const crushed = crushWorldObject(world, scent, 'barrier', 1e-4);
  close(crushed.halfExtents.y, .0001); close(crushed.position.y, .0001);
  assert.equal(world.raycast({ x: 0, y: .0015, z: 0 }, { x: 1, y: 0, z: 0 }, .006), null);
  close(scent.barriers()[0]!.max.y, .0002); close(scent.barriers()[0]!.min.y, 0);
  assert.equal(world.raycast({ x: 0, y: .0001, z: 0 }, { x: 1, y: 0, z: 0 }, .006)?.id, 'barrier');
});

test('compression invalidates sleeping support so a fly physically falls onto the lowered platform', () => {
  const world = new WorldPhysics(); world.spawn({ ...fly, position: { x: 0, y: .00261, z: 0 } });
  world.addObject({ id: 'platform', position: { x: 0, y: .001, z: 0 }, halfExtents: { x: .002, y: .001, z: .002 }, massKg: 0 });
  for (let tick = 0; tick < 1200; tick++) world.step(.001, {});
  const before = world.bodySnapshot('fly'); assert.ok(world.contactObservations('fly').some(contact => contact.other.id === 'platform'));
  world.crushObject('platform', 1e-4);
  assert.ok(world.contactObservations('fly').every(contact => contact.other.id !== 'platform'));
  for (let tick = 0; tick < 1200; tick++) world.step(.001, {});
  assert.ok(world.bodySnapshot('fly').position.y < before.position.y - .0015);
  assert.deepEqual(world.bodySnapshot('fly').motors, ZERO_MOTORS);
});

test('every named part becomes a visible deformed remnant and a previous replay state exactly restores it', () => {
  const world = new WorldPhysics({ gravity: 0 }); world.spawn(fly);
  const mesh = createFlyMesh({ sex: fly.sex, flyId: fly.id, structureSeed: fly.structureSeed }), intact = world.bodySnapshot('fly');
  try {
    for (const part of BODY_PARTS) world.damage('fly', part, 1e-4);
    updateFlyMesh(mesh, world.bodySnapshot('fly'));
    for (const part of BODY_PARTS) {
      const geometry = mesh.userData.parts[part]!; assert.ok(geometry); assert.equal(geometry.visible, true);
      assert.ok(geometry.scale.x < 1 && geometry.scale.y < 1 && geometry.scale.z < 1, `${part} visibly compressed`);
    }
    updateFlyMesh(mesh, intact);
    for (const part of BODY_PARTS) assert.deepEqual(mesh.userData.parts[part]!.scale.toArray(), [1, 1, 1]);
  } finally { disposeFlyMesh(mesh); }
});

test('partial and complete antenna damage attenuates real odor receptors without deleting chemical mass or the opposite antenna', () => {
  const world = new WorldPhysics(), scent = new ParticleScentField({ turbulenceMPS: 0 }), environment = new WorldSensorEnvironment(); world.spawn(fly);
  scent.deposit('food', { x: .00109, y: .00074, z: 0 }, 1e-4);
  const intact = environment.sample(world, scent, 'fly'), mass = scent.stats().activeMass;
  world.damage('fly', 'antennaLeft', 5e-5); const partial = environment.sample(world, scent, 'fly');
  close(sides(partial.features.foodOdor).left, sides(intact.features.foodOdor).left * .5);
  close(sides(partial.features.foodOdor).right, sides(intact.features.foodOdor).right);
  world.damage('fly', 'antennaLeft', 5e-5); const damaged = environment.sample(world, scent, 'fly');
  assert.equal(sides(damaged.features.foodOdor).left, 0); assert.ok(sides(damaged.features.foodOdor).right > 0);
  assert.deepEqual(damaged.observations.olfactoryConcentrations, intact.observations.olfactoryConcentrations); assert.equal(scent.stats().activeMass, mass);
  const profile = buildSandboxReceptorProfile(), encoded = encodeSensoryFrame(profile, { tick: 0, levels: {}, features: { foodOdor: damaged.features.foodOdor } });
  const leftIds = new Set(profile.features.foodOdor.map(receptor => receptor.side === 'left' ? receptor.id : ''));
  assert.ok(encoded.currents.length > 0); assert.ok(encoded.currents.every(current => !leftIds.has(current.receptorId)));
  world.damage('fly', 'antennaRight', 1e-4);
  assert.deepEqual(environment.sample(world, scent, 'fly').features.foodOdor, { left: 0, right: 0 });
});

test('leg injury degrades tactile and substrate vibration reception while retaining separate side-specific noxious input', () => {
  const world = new WorldPhysics(), scent = new ParticleScentField(), environment = new WorldSensorEnvironment(); world.spawn(fly);
  environment.setVibration({ id: 'shaker', position: { x: 0, y: 0, z: 0 }, radius: .003, amplitudeMPS: .01 });
  for (let tick = 0; tick < 1000; tick++) world.step(.001, {});
  const intact = environment.sample(world, scent, 'fly'); assert.ok((intact.levels.mechano as number) > 0);
  world.damage('fly', 'leg0', 1e-4); const one = environment.sample(world, scent, 'fly');
  close(one.levels.mechano as number, (intact.levels.mechano as number) * 5 / 6);
  assert.deepEqual(one.observations.noxiousDamage, { left: 1, right: 0 });
  for (let index = 1; index < 6; index++) world.damage('fly', `leg${index}`, 1e-4);
  const damaged = environment.sample(world, scent, 'fly'); assert.equal(damaged.levels.mechano, 0);
  assert.ok(damaged.observations.contactForceN > 0); assert.ok(damaged.observations.externalVibrationMPS > 0);
  assert.deepEqual(damaged.features.noxious, { left: 1, right: 1 });
});

test('destroyed legs remove traction and yaw power; destroyed wings remove lift under unchanged acknowledged motor inputs', () => {
  const run = (injury: 'none' | 'legs' | 'wings' | 'healthy-wings') => {
    const flight = injury === 'wings' || injury === 'healthy-wings';
    const world = new WorldPhysics({ gravity: flight ? 0 : 9.81 }); world.spawn(fly);
    for (let tick = 0; tick < 1000; tick++) world.step(.001, {});
    if (injury === 'legs') for (let index = 0; index < 6; index++) world.damage('fly', `leg${index}`, 1e-4);
    if (injury === 'wings') { world.damage('fly', 'wingLeft', 1e-4); world.damage('fly', 'wingRight', 1e-4); }
    const origin = world.bodySnapshot('fly').position;
    const motors = { ...ZERO_MOTORS, forward: .6, yaw: .4, ...(flight ? { lift: .5, wingLeft: .5, wingRight: .5 } : {}) };
    for (let tick = 0; tick < 200; tick++) world.step(.001, { fly: motors });
    const result = world.bodySnapshot('fly'); assert.deepEqual(result.motors, motors); return { result, distance: Math.hypot(result.position.x - origin.x, result.position.z - origin.z), height: result.position.y - origin.y };
  };
  const intact = run('none'), legs = run('legs'), wings = run('wings'), healthyWings = run('healthy-wings');
  assert.ok(intact.distance > 1e-5); assert.ok(legs.distance < 1e-10); close(legs.result.quaternion.y, 0);
  assert.ok(healthyWings.height > 1e-4); close(wings.height, 0); assert.equal(wings.result.joints[9], 0); assert.equal(wings.result.joints[10], 0);
});

test('operator injury itself supplies no movement, forces or motor override and invalid crushes reject atomically', () => {
  const world = new WorldPhysics({ gravity: 0 }); world.spawn(fly); const before = world.bodySnapshot('fly');
  assert.throws(() => world.damage('fly', 'unknown', 1e-4), /Unknown body part/);
  assert.throws(() => world.damage('fly', 'wingLeft', NaN), /finite/); assert.deepEqual(world.bodySnapshot('fly'), before);
  for (const part of ['antennaLeft', 'leg0', 'wingLeft']) world.damage('fly', part, 1e-4);
  for (let tick = 0; tick < 100; tick++) world.step(.001, {});
  assert.deepEqual(world.bodySnapshot('fly').position, before.position); assert.deepEqual(world.bodySnapshot('fly').motors, ZERO_MOTORS);
  world.addObject({ id: 'object', position: { x: .004, y: .001, z: 0 }, halfExtents: { x: .001, y: .001, z: .001 }, massKg: 0 });
  const object = world.objectStates(); assert.throws(() => world.crushObject('object', -1), /finite/);
  assert.throws(() => world.crushObject('object', 1e-4, 'bad' as 'x'), /crush axis/); assert.deepEqual(world.objectStates(), object);
});
