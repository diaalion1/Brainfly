import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';

function platformWorld() {
  const world = new WorldPhysics();
  world.addObject({ id: 'platform', position: { x: 0, y: .0015, z: 0 }, halfExtents: { x: .004, y: .0015, z: .004 }, massKg: 0 });
  world.spawn({ id: 'walker', sex: 'male', birthMode: 'SANDBOX', structureSeed: 20261023, position: { x: -.001, y: .00361, z: 0 } });
  for (let i = 0; i < 600; i++) world.step(.001, {});
  return world;
}

test('upright bodies expose the same locked axes to the collision solver and integrator', () => {
  const world = platformWorld(), body = world.engine.bodies.find(value => value.mass > 0)!;
  body.wakeUp(); body.updateSolveMassProperties();
  assert.equal(body.invInertiaSolve.x, 0); assert.equal(body.invInertiaSolve.z, 0);
  assert.ok(body.invInertiaSolve.y > 0, 'yaw remains a real dynamic degree of freedom');
  const matrix = body.invInertiaWorldSolve.elements;
  assert.deepEqual([matrix[0], matrix[2], matrix[6], matrix[8]], [0, 0, 0, 0]);
  const before = world.bodySnapshot('walker').quaternion;
  for (let i = 0; i < 100; i++) world.step(.001, { walker: { ...ZERO_MOTORS, yaw: .7 } });
  const after = world.bodySnapshot('walker').quaternion;
  assert.equal(after.x, 0); assert.equal(after.z, 0); assert.notEqual(after.y, before.y);
});

test('upward solver contact provides leg traction on an elevated object without wing motors', () => {
  const world = platformWorld(), start = world.bodySnapshot('walker');
  assert.ok(start.position.y > .0035);
  assert.ok(world.contactObservations('walker').some(contact => contact.other.id === 'platform' && contact.normal.y > .3));
  assert.equal(start.grounded, true);
  for (let i = 0; i < 150; i++) world.step(.001, { walker: { ...ZERO_MOTORS, forward: .7 } });
  const end = world.bodySnapshot('walker');
  assert.ok(end.position.x > start.position.x + .00002, `${start.position.x} -> ${end.position.x}`);
  assert.equal(end.motors.wingLeft, 0); assert.equal(end.motors.wingRight, 0);
});

test('an elevated passive support does not manufacture movement or survive removal', () => {
  const world = platformWorld(), before = world.bodySnapshot('walker');
  for (let i = 0; i < 200; i++) world.step(.001, {});
  const after = world.bodySnapshot('walker');
  assert.ok(Math.abs(after.position.x - before.position.x) < 1e-9);
  assert.deepEqual(after.motors, ZERO_MOTORS);
  world.remove('platform'); world.step(.001, {});
  assert.equal(world.bodySnapshot('walker').grounded, false);
  assert.equal(world.contactObservations('walker').some(contact => contact.other.id === 'platform'), false);
});

test('removing a sleeping fly support wakes passive gravity and restores floor contact without motor drive', () => {
  const world = platformWorld(), body = world.engine.bodies.find(value => value.mass > 0)!;
  for (let tick = 0; tick < 600; tick++) world.step(.001, {});
  const supported = world.bodySnapshot('walker'); assert.equal(body.sleepState, 2);
  world.remove('platform'); assert.equal(body.sleepState, 0);
  for (let tick = 0; tick < 1000; tick++) world.step(.001, {});
  const fallen = world.bodySnapshot('walker');
  assert.ok(fallen.position.y < supported.position.y - .002);
  assert.ok(fallen.position.y < .0007);
  assert.ok(world.contactObservations('walker').some(contact => contact.other.kind === 'boundary' && contact.other.id === 'floor'));
  assert.ok(Math.abs(fallen.position.x - supported.position.x) < 1e-9); assert.ok(Math.abs(fallen.position.z - supported.position.z) < 1e-9);
  assert.deepEqual(fallen.motors, ZERO_MOTORS);
});

test('floor friction preserves a force threshold across different fixed timesteps', () => {
  function displacement(fixedSeconds: number, forward: number) {
    const world = new WorldPhysics({ fixedSeconds });
    world.spawn({ id: 'walker', sex: 'male', birthMode: 'SANDBOX', structureSeed: 20261023, position: { x: -.002, y: .00061, z: 0 } });
    for (let i = 0; i < 1000; i++) world.step(.001, {});
    const before = world.bodySnapshot('walker').position.x;
    for (let i = 0; i < 100; i++) world.step(.001, { walker: { ...ZERO_MOTORS, forward } });
    return world.bodySnapshot('walker').position.x - before;
  }
  for (const fixed of [.001, 1 / 240]) {
    // Male floor threshold = 0.01 × 9.81 µN; forward .01 supplies
    // 0.06 µN below it, while forward .7 supplies 4.2 µN above it.
    const weak = displacement(fixed, .01), strong = displacement(fixed, .7);
    assert.ok(Math.abs(weak) < strong * .05, `weak versus strong drive at ${fixed}: ${weak} / ${strong}`);
    assert.ok(strong > .00005, `supra-friction drive at ${fixed}: ${strong}`);
  }
});
