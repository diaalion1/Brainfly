import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldPhysics, ZERO_MOTORS, createFlyMesh, disposeFlyMesh, updateFlyMesh, ParticleScentField } from '../src/world/index.ts';
import type { Fly, MotorChannels, ScentField, WorldBackend, BodyBackend } from '../src/contracts.ts';
import type { Chemical } from '../src/world/scent.ts';

const seed = 20261021;
const fly = (id = 'fly-1', x = 0): Fly => ({ id, sex: 'male', birthMode: 'SANDBOX', position: { x, y: .00061, z: 0 }, structureSeed: seed });
const still = { x: 0, y: 0, z: 0 };
const origin = { x: 0, y: .004, z: 0 };
function motors(patch: Partial<MotorChannels>): MotorChannels { return { ...ZERO_MOTORS, ...patch }; }
const passive: Chemical = { id: 'test', label: 'Transport control', color: 0xffffff, diffusionM2S: 0, decayPerSecond: 0 };
function scent(options: ConstructorParameters<typeof ParticleScentField>[0] = {}): ParticleScentField { const value = new ParticleScentField({ seed, turbulenceMPS: 0, ...options }); value.registerChemical(passive); return value; }
function advance(field: ParticleScentField, seconds: number, wind = still): void { for (let i = 0; i < Math.round(seconds / .02); i++) field.step(.02, wind); }
function close(a: number, b: number, tolerance = 1e-10): void { assert.ok(Math.abs(a - b) < tolerance, `${a} differs from ${b}`); }

test('world implements both frozen contracts; defensive snapshots do not mutate bodies', () => {
  const world = new WorldPhysics(); const contract: WorldBackend = world; const body: BodyBackend = world;
  contract.spawn(fly()); body.apply('fly-1', ZERO_MOTORS, .01);
  assert.equal(contract.snapshot().status, 'ready'); assert.equal(body.snapshot('fly-1').joints.length, 18);
  const state = world.bodySnapshot('fly-1'); (state.position as { x: number }).x = 42;
  assert.equal(world.getFly('fly-1').position.x, 0);
});

test('zero motors cause no horizontal or joint motion after floor settling', () => {
  const world = new WorldPhysics(); world.spawn(fly());
  // Let the gravity/contact solve settle first; that is physical motion, not a motor response.
  for (let i = 0; i < 240; i++) world.step(1 / 240, {});
  const settled = world.bodySnapshot('fly-1');
  for (let i = 0; i < 480; i++) world.step(1 / 240, {});
  const state = world.bodySnapshot('fly-1');
  close(state.position.x, settled.position.x, 1e-9); close(state.position.z, settled.position.z, 1e-9);
  assert.ok(state.position.y > .0005 && state.position.y < .0007);
  assert.deepEqual(state.joints, Array(18).fill(0));
});

test('only supplied signed motor channels drive translation/yaw/joints', () => {
  const world = new WorldPhysics(); world.spawn(fly());
  for (let i = 0; i < 60; i++) world.step(1 / 240, { 'fly-1': motors({ forward: 1, wingLeft: .8, proboscis: 1 }) });
  const state = world.bodySnapshot('fly-1'); assert.ok(state.position.x > .00001); assert.ok(state.joints[9]! > .7); assert.ok(state.joints[10] === 0);
  const before = state.position.x;
  for (let i = 0; i < 60; i++) world.step(1 / 240, { 'fly-1': motors({ forward: -1, yaw: .5 }) });
  assert.ok(world.bodySnapshot('fly-1').position.x < before + .001); assert.notEqual(world.bodySnapshot('fly-1').quaternion.y, 0);
});

test('rigid-body solver collides with floor, fly and static box', () => {
  const world = new WorldPhysics(); world.spawn(fly('fly-1', -.003)); world.spawn(fly('fly-2', .003));
  world.addObject({ id: 'wall', position: { x: 0, y: .001, z: 0 }, halfExtents: { x: .0005, y: .001, z: .003 }, massKg: 0 });
  for (let i = 0; i < 600; i++) world.step(1 / 240, { 'fly-1': motors({ forward: 1 }) });
  const state = world.bodySnapshot('fly-1'); assert.ok(state.position.x < -.001); assert.ok(state.position.y > .0004);
  assert.deepEqual(world.snapshot().objectIds, ['wall']); world.remove('wall'); assert.equal(world.objectStates().length, 0);
});

test('fly-to-fly collisions transfer physical momentum without direct motor commands to the neighbor', () => {
  const world = new WorldPhysics(); world.spawn(fly('pusher', -.003)); world.spawn(fly('passive', 0));
  for (let i = 0; i < 240; i++) world.step(1 / 240, {});
  const before = world.bodySnapshot('passive').position;
  for (let i = 0; i < 180; i++) world.step(1 / 240, { pusher: motors({ forward: 1 }) });
  const after = world.bodySnapshot('passive').position;
  assert.ok(Math.hypot(after.x - before.x, after.z - before.z) > .00005);
  assert.deepEqual(world.bodySnapshot('passive').motors, ZERO_MOTORS);
  assert.ok(world.bodySnapshot('pusher').position.x < world.bodySnapshot('passive').position.x);
});

test('neutral bodies sleep after settling and active motor force wakes them', () => {
  const world = new WorldPhysics(); world.spawn(fly());
  for (let i = 0; i < 720; i++) world.step(1 / 240, {});
  const body = world.engine.bodies.find(candidate => candidate.mass > 0)!;
  assert.equal(body.sleepState, 2);
  world.step(.02, { 'fly-1': motors({ lift: 1 }) }); assert.equal(body.sleepState, 0);
});

test('seeded identical motor input sequence yields identical same-engine body states', () => {
  const a = new WorldPhysics(), b = new WorldPhysics(); a.spawn(fly()); b.spawn(fly());
  for (let i = 0; i < 100; i++) { const input = { 'fly-1': motors({ forward: .8, yaw: i < 50 ? .2 : -.3 }) }; a.step(.004, input); b.step(.004, input); }
  assert.deepEqual(a.bodies(), b.bodies());
});

test('structural damage scales mechanics; thorax destroyed prevents active motor force', () => {
  const world = new WorldPhysics(); world.spawn(fly()); world.damage('fly-1', 'thorax', 1e-4);
  for (let i = 0; i < 60; i++) world.step(1 / 240, { 'fly-1': motors({ forward: 1, lift: 1 }) });
  assert.equal(world.bodySnapshot('fly-1').damage.thorax, 1); close(world.bodySnapshot('fly-1').position.x, 0, 1e-7);
  assert.throws(() => world.damage('fly-1', 'imaginary', 1), /part/); assert.throws(() => world.damage('fly-1', 'head', -1), /finite/);
});

test('invalid extreme input rejects atomically; missing IDs and duplicate bodies reject', () => {
  const world = new WorldPhysics(); world.spawn(fly());
  assert.throws(() => world.step(.01, { 'fly-1': motors({ forward: NaN }) }), /finite/);
  assert.deepEqual(world.bodySnapshot('fly-1').motors, ZERO_MOTORS); assert.equal(world.snapshot().tick, 0);
  assert.throws(() => world.step(Infinity, {}), /finite/); assert.throws(() => world.spawn(fly()), /Duplicate/);
  assert.throws(() => world.getFly('missing'), /Unknown/); world.remove('fly-1'); assert.equal(world.bodies().length, 0);
});

test('procedural sexed fly meshes contain six legs, two wings, antennae and direct motor joints', () => {
  const world = new WorldPhysics(); world.spawn(fly());
  const male = createFlyMesh({ sex: 'male', structureSeed: seed, flyId: 'fly-1' }); const female = createFlyMesh({ sex: 'female', structureSeed: seed });
  for (const mesh of [male, female]) { for (let i = 0; i < 6; i++) assert.ok(mesh.userData.parts[`leg${i}`]); assert.ok(mesh.userData.parts.wingLeft); assert.ok(mesh.userData.parts.wingRight); }
  world.apply('fly-1', motors({ wingLeft: 1, wingRight: .2 }), .1); updateFlyMesh(male, world.bodySnapshot('fly-1'));
  assert.ok(male.userData.parts.wingLeft!.rotation.x > 1); assert.ok(male.userData.parts.wingRight!.rotation.x > -.3);
  world.damage('fly-1', 'wingLeft', 1e-4); updateFlyMesh(male, world.bodySnapshot('fly-1')); assert.equal(male.userData.parts.wingLeft!.visible, true); assert.ok(male.userData.parts.wingLeft!.scale.z < .2, 'crumpled wing fragment remains visible');
  assert.ok(female.getObjectByName('Pointed ovipositor region')); assert.ok(male.getObjectByName('Male black terminal segments'));
  disposeFlyMesh(male); disposeFlyMesh(female);
});

test('scent frozen contract is ready; particles and raster conserve the same deposited mass', () => {
  const field = scent(); const contract: ScentField = field; field.deposit('test', origin, 2, 100);
  assert.equal(contract.snapshot().status, 'ready'); close(field.stats().activeMass, 2); close(field.fieldMass('test'), 2);
  close(field.particles().reduce((total, particle) => total + particle.mass, 0), 2);
  assert.ok(contract.sampleScent(origin).concentration.test! > 0);
  advance(field, 1); close(field.fieldMass('test'), 2); close(field.stats().activeMass, 2);
});

test('decay follows exp(-lambda t) and has explicit mass accounting', () => {
  const field = scent(); field.registerChemical({ ...passive, decayPerSecond: .4 }); field.deposit('test', origin, 3, 10); advance(field, 2);
  close(field.stats().activeMass, 3 * Math.exp(-.8)); close(field.fieldMass('test'), field.stats().activeMass);
  close(field.stats().activeMass + field.stats().decayedMass + field.stats().escapedMass, field.stats().emittedMass);
});

test('constant wind advects visible parcel and sampled peak by the same displacement', () => {
  const field = scent(); field.deposit('test', origin, 1); advance(field, 1, { x: .002, y: 0, z: 0 });
  close(field.particles()[0]!.position.x, .002); close(field.particles()[0]!.position.y, .004);
  assert.ok(field.sampleScent({ ...origin, x: .002 }).concentration.test! > (field.sampleScent(origin).concentration.test ?? 0));
});

test('seeded diffusion is repeatable and variance agrees with 2Dt', () => {
  const a = scent({ maxParticles: 10000 }), b = scent({ maxParticles: 10000 });
  for (const field of [a, b]) { field.registerChemical({ ...passive, diffusionM2S: 1e-7 }); field.deposit('test', origin, 1, 6000); advance(field, .2); }
  assert.deepEqual(a.particles(), b.particles());
  const variance = a.particles().reduce((sum, particle) => sum + particle.position.x ** 2, 0) / a.particles().length;
  assert.ok(Math.abs(variance - 4e-8) < 4e-9, `variance ${variance}`); close(a.fieldMass('test'), 1, 1e-9);
});

test('zero wind and zero diffusion keep positions fixed; analytic eddies move parcels deterministically', () => {
  const frozen = scent(); frozen.deposit('test', origin, 1); advance(frozen, 1); assert.deepEqual(frozen.particles()[0]!.position, origin);
  const moving = scent({ turbulenceMPS: .0005 }); moving.deposit('test', origin, 1); advance(moving, 1); assert.notDeepEqual(moving.particles()[0]!.position, origin);
});

test('barriers reject through-wall transport including thin-barrier tunnelling and return no interior concentration', () => {
  const field = scent(); field.addBarrier({ id: 'barrier', min: { x: -.0001, y: 0, z: -.01 }, max: { x: .0001, y: .008, z: .01 } });
  field.deposit('test', { ...origin, x: -.001 }, 1); advance(field, .5, { x: .1, y: 0, z: 0 });
  assert.ok(field.particles()[0]!.position.x < -.0001); assert.equal(field.sampleScent(origin).concentration.test, undefined);
  assert.throws(() => field.deposit('test', origin, 1), /solid/); close(field.fieldMass('test'), 1);
});

test('wind source inside solid is safely suppressed', () => {
  const field = scent(); field.addBarrier({ id: 'block', min: { x: -.0002, y: .003, z: -.0002 }, max: { x: .0002, y: .005, z: .0002 } });
  field.addWindSource({ id: 'fan', position: origin, velocity: { x: .1, y: 0, z: 0 }, radius: .01 });
  const start = { ...origin, x: -.002 }; field.deposit('test', start, 1); advance(field, .1); assert.deepEqual(field.particles()[0]!.position, start);
});

test('reflecting bounds preserve mass and sampleScent outside returns empty safely', () => {
  const field = scent(); field.deposit('test', { x: .0099, y: .0079, z: -.0099 }, 1); advance(field, 1, { x: 1, y: 1, z: -1 });
  const p = field.particles()[0]!.position; assert.ok(p.x >= -.01 && p.x <= .01 && p.y >= 0 && p.y <= .008 && p.z >= -.01 && p.z <= .01);
  close(field.fieldMass('test'), 1); assert.deepEqual(Object.keys(field.sampleScent({ x: .02, y: 0, z: 0 }).concentration), []);
});

test('custom chemistry, continuous sources and updates retain ID and emit requested mass', () => {
  const field = scent(); field.registerChemical({ ...passive, id: 'custom-signal' });
  field.emit({ id: 'source', chemical: 'custom-signal', position: origin, emissionPerSecond: 2 }); advance(field, 1);
  close(field.stats().activeMass, 2); assert.equal(field.snapshot().sources.length, 1);
  field.emit({ id: 'source', chemical: 'custom-signal', position: { ...origin, x: .003 }, emissionPerSecond: 0 }); advance(field, 1); close(field.stats().activeMass, 2);
  field.removeSource('source'); assert.equal(field.snapshot().sources.length, 0);
});

test('paint follows current fly position, removes idempotently and persists independently of brain modes', () => {
  const field = scent(); field.paint('fly-1', 'test', 1); advance(field, .1); assert.equal(field.particles().length, 0);
  field.updateFlyPosition('fly-1', { ...origin, x: -.004 }); advance(field, .1); assert.ok(field.particles().every(p => p.position.x === -.004));
  field.updateFlyPosition('fly-1', { ...origin, x: .004 }); advance(field, .1); assert.ok(field.particles().some(p => p.position.x === .004));
  const before = field.stats().activeMass; field.removePaint('fly-1', 'test'); field.removePaint('fly-1', 'test'); advance(field, .1); close(field.stats().activeMass, before);
  field.paint('fly-1', 'test', 1); field.removeFlyPaint('fly-1'); assert.equal(field.snapshot().paint.length, 0);
});

test('particle capacity coalesces parcels and conserves mass rather than clipping clouds', () => {
  const field = scent({ maxParticles: 64 }); for (let i = 0; i < 200; i++) field.deposit('test', origin, .01);
  assert.equal(field.particles().length, 64); assert.equal(field.stats().coalescedParticles, 136); close(field.stats().activeMass, 2); close(field.fieldMass('test'), 2);
});

test('new chemical after particle saturation gets a real parcel and mass is conserved', () => {
  const field = scent({ maxParticles: 64 }); field.deposit('test', origin, 1, 64);
  field.deposit('alarm', { ...origin, x: .002 }, .5);
  assert.equal(field.particles().length, 64); close(field.stats().activeMass, 1.5);
  assert.ok(field.particles().some(p => p.chemical === 'alarm')); close(field.fieldMass('test'), 1); close(field.fieldMass('alarm'), .5);
});

test('raster interpolation and capacity merging never transfer concentration through an impermeable wall', () => {
  const field = scent({ maxParticles: 64 });
  field.addBarrier({ id: 'thin', min: { x: -.00001, y: 0, z: -.01 }, max: { x: .00001, y: .008, z: .01 } });
  field.deposit('test', { ...origin, x: -.00005 }, 1, 64);
  assert.equal(field.sampleScent({ ...origin, x: .00005 }).concentration.test, undefined);
  field.deposit('test', { ...origin, x: .001 }, 1);
  close(field.fieldMass('test'), 2); assert.ok(field.particles().some(p => p.position.x > 0));
  close(field.particles().filter(p => p.position.x < 0).reduce((sum, p) => sum + p.mass, 0), 1);
});

test('scent extreme input, invalid chemistry and occupied barrier reject without NaNs', () => {
  const field = scent(); assert.throws(() => field.step(.1, { x: NaN, y: 0, z: 0 }), /finite/);
  assert.throws(() => field.emit({ id: 'bad', chemical: 'missing', position: origin, emissionPerSecond: 1 }), /Register/);
  assert.throws(() => field.paint('fly', 'test', -1), /finite/); assert.throws(() => field.deposit('test', { ...origin, x: .1 }, 1), /outside/);
  field.deposit('test', origin, 1); assert.throws(() => field.addBarrier({ id: 'bad', min: { x: -.001, y: .003, z: -.001 }, max: { x: .001, y: .005, z: .001 } }), /overlapping/);
  assert.equal(field.stats().activeMass, 1); assert.equal(field.barriers().length, 0); assert.throws(() => field.sampleScent({ x: Infinity, y: 0, z: 0 }), /finite/);
});

test('50 flies and dense fields stay finite under repeated motor/paint/damage/remove stress', () => {
  const world = new WorldPhysics({ arenaHalfSize: .04 }); const field = scent({ bounds: { min: { x: -.04, y: 0, z: -.04 }, max: { x: .04, y: .02, z: .04 } }, maxParticles: 1000 });
  const commands: Record<string, MotorChannels> = {};
  for (let i = 0; i < 50; i++) { const id = `fly-${i}`; world.spawn({ ...fly(id), position: { x: (i % 10 - 5) * .004, y: .00061, z: (Math.floor(i / 10) - 2) * .004 } }); commands[id] = motors({ forward: .7, yaw: .3 }); field.paint(id, 'test', 1); }
  for (let tick = 0; tick < 20; tick++) { world.step(.02, commands); for (const state of world.bodies()) field.updateFlyPosition(state.fly.id, state.position); field.step(.02, { x: .001, y: 0, z: 0 }); }
  for (const state of world.bodies()) assert.ok(Object.values(state.position).every(Number.isFinite));
  assert.ok(Number.isFinite(field.fieldMass('test'))); assert.ok(field.stats().activeMass > 0);
  for (let i = 0; i < 50; i++) { world.damage(`fly-${i}`, 'wingLeft', 1e-4); world.remove(`fly-${i}`); field.removeFlyPaint(`fly-${i}`); }
  assert.equal(world.bodies().length, 0); assert.equal(field.snapshot().paint.length, 0);
});
