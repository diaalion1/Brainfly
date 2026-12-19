import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import type { MountNeuralActivity } from '../src/world/physics.ts';
import { courtshipGeometry } from '../src/mapping/world-sensors.ts';
import { CourtshipObserver } from '../src/reproduction/observer.ts';

const active: Record<string, MountNeuralActivity> = {
  male: { sex: 'male', matingDrive: .8, receptivity: 0, driveHz: 120, receptivityHz: 0 },
  female: { sex: 'female', matingDrive: 0, receptivity: 1, driveHz: 0, receptivityHz: 140 },
};
const motors = { male: { ...ZERO_MOTORS, reproductive: .15 }, female: { ...ZERO_MOTORS, reproductive: .15 } };
function pair(separation = .0023) {
  const world = new WorldPhysics();
  world.spawn({ id: 'male', sex: 'male', birthMode: 'SANDBOX', structureSeed: 1, position: { x: -separation, y: .0007, z: 0 } });
  world.spawn({ id: 'female', sex: 'female', birthMode: 'SANDBOX', structureSeed: 2, position: { x: 0, y: .0007, z: 0 } });
  world.step(.001, {}); return world;
}
function commit(world: WorldPhysics, activity: typeof active | null = active, channels = motors) { world.setReproductiveActivity(activity ?? undefined); world.step(.001, channels); }

test('physical tarsal sockets converge through the solver and hold strict mating with uninterrupted neural acknowledgements', () => {
  const world = pair(), before = world.bodies(); world.setReproductiveActivity(active);
  assert.deepEqual(world.bodies(), before, 'staging neural state never moves either body');
  world.step(.001, motors); assert.equal(world.mounts().length, 1); assert.equal(world.engine.constraints.length, 2);
  const observer = new CourtshipObserver({ minimumBoutMs: 1000 }); let strictFrames = 0;
  for (let tick = 1; tick <= 1600; tick++) {
    commit(world); observer.observe(tick, world, undefined, active);
    if (courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female')).inContact) strictFrames++;
  }
  assert.ok(strictFrames >= 1000, `only ${strictFrames} strict frames`);
  assert.ok(observer.events().some(event => event.kind === 'mating-complete' && event.evidence.durationMs! >= 1000));
  assert.equal(world.mounts()[0]!.attachment, 'motor-gated-tarsal-sockets');
});

test('proximity alone, absent source motor output, or absent measured neural state never engage a socket', () => {
  const cases = [
    { activity: null, channels: motors },
    { activity: active, channels: { ...motors, male: ZERO_MOTORS } },
    { activity: active, channels: { ...motors, female: ZERO_MOTORS } },
    { activity: { ...active, male: { ...active.male!, matingDrive: 0 } }, channels: motors },
    { activity: { ...active, male: { ...active.male!, driveHz: 0 } }, channels: motors },
    { activity: { ...active, female: { ...active.female!, receptivity: 0 } }, channels: motors },
    { activity: { ...active, female: { ...active.female!, receptivityHz: 0 } }, channels: motors },
  ];
  for (const entry of cases) { const world = pair(); commit(world, entry.activity, entry.channels); assert.equal(world.mounts().length, 0); assert.equal(world.engine.constraints.length, 0); }
  const far = pair(.004); commit(far); assert.equal(far.mounts().length, 0);
  const notYetContact = new WorldPhysics();
  notYetContact.spawn({ id: 'male', sex: 'male', birthMode: 'SANDBOX', structureSeed: 1, position: { x: -.0023, y: .0007, z: 0 } });
  notYetContact.spawn({ id: 'female', sex: 'female', birthMode: 'SANDBOX', structureSeed: 2, position: { x: 0, y: .0007, z: 0 } });
  commit(notYetContact); assert.equal(notYetContact.mounts().length, 0, 'a real previous solver contact is required');
});

test('loss of any acknowledged drive, receptivity or reproductive motor releases sockets on the next commit', () => {
  const changes = [
    { activity: null, channels: motors },
    { activity: active, channels: { ...motors, male: ZERO_MOTORS } },
    { activity: active, channels: { ...motors, female: ZERO_MOTORS } },
    { activity: { ...active, male: { ...active.male!, matingDrive: 0 } }, channels: motors },
    { activity: { ...active, male: { ...active.male!, driveHz: 0 } }, channels: motors },
    { activity: { ...active, female: { ...active.female!, receptivity: 0 } }, channels: motors },
    { activity: { ...active, female: { ...active.female!, receptivityHz: 0 } }, channels: motors },
  ];
  for (const entry of changes) {
    const world = pair(); commit(world); assert.equal(world.mounts().length, 1);
    commit(world, entry.activity, entry.channels); assert.equal(world.mounts().length, 0); assert.equal(world.engine.constraints.length, 0);
  }
  const world = pair(); commit(world); world.step(.001, motors); assert.equal(world.mounts().length, 0, 'a packet cannot be reused across acknowledgements');
});

test('removal, reset and damage remove all joint resources and invalid acknowledgement data cannot create one', () => {
  for (const id of ['male', 'female']) { const world = pair(); commit(world); world.remove(id); assert.deepEqual(world.mounts(), []); assert.equal(world.engine.constraints.length, 0); }
  const world = pair(); commit(world); world.clearMounts(); assert.deepEqual(world.mounts(), []); assert.equal(world.engine.constraints.length, 0);
  assert.throws(() => world.setReproductiveActivity({ ...active, male: { ...active.male!, sex: 'female' } }), /structural body/);
  assert.throws(() => world.setReproductiveActivity({ ...active, male: { ...active.male!, driveHz: NaN } }), /finite/);
  commit(world); world.damage('male', 'abdomen', 1e-4); commit(world); assert.deepEqual(world.mounts(), []); assert.equal(world.engine.constraints.length, 0);
});
