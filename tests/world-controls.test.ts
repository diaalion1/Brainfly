import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile, encodeSensoryFrame } from '../src/mapping/sensory.ts';
import { InternalStateInputs } from '../src/mapping/internal-state.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { WorldExtras } from '../src/world/controls.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { prepareSensorySnapshot } from '../src/runtime/sensory-delivery.ts';

function setup() {
  const world = new WorldPhysics(), environment = new WorldSensorEnvironment(), scent = new ParticleScentField({ turbulenceMPS: 0 });
  world.spawn({ id: 'fly', position: { x: 0, y: .00061, z: 0 }, sex: 'female', birthMode: 'SANDBOX', structureSeed: 20261023 });
  return { world, environment, scent, extras: new WorldExtras(world, environment) };
}

test('water is physical contact plus moisture, with distinct exposure and no sugar or training reward', () => {
  const { world, environment, scent, extras } = setup();
  extras.add('water', 'water:1', { x: 0, y: 0, z: 0 });
  const before = environment.sample(world, scent, 'fly');
  assert.equal(before.observations.waterContact, 0, 'proximity alone cannot count as a contact');
  assert.ok(before.observations.humidity.left > .5, 'a nearby water surface also contributes moisture');
  for (let tick = 0; tick < 750; tick++) world.step(.001, {});
  const wet = environment.sample(world, scent, 'fly');
  assert.ok(wet.observations.contacts.some(contact => contact.other.id === 'water:1'));
  assert.ok(wet.observations.waterContact > .5);
  assert.equal(wet.observations.sugarConcentration, 0); assert.equal(wet.levels.gustatory, 0);
  assert.equal(scent.stats().activeMass, 0);
  const currents = encodeSensoryFrame(buildSandboxReceptorProfile(), { tick: 0, levels: { hygro: wet.levels.hygro } });
  assert.ok(currents.currents.length > 0); assert.ok(currents.currents.every(current => Number(current.receptorId) >= 177 && Number(current.receptorId) <= 184));
  world.remove('water:1');
  for (let tick = 0; tick < 750; tick++) world.step(.001, {});
  const sourceOnly = environment.sample(world, scent, 'fly');
  assert.ok(sourceOnly.observations.contacts.some(contact => contact.other.id === 'floor'));
  assert.equal(sourceOnly.observations.waterContact, 0, 'floor contacts inside a retained source cannot invent a water surface');
  extras.remove('water:1');
  assert.equal(world.objectStates().length, 0); assert.equal(environment.sources().water.length, 0);
  const dry = environment.sample(world, scent, 'fly'); assert.equal(dry.observations.waterContact, 0); assert.deepEqual(dry.levels.hygro, { left: 0, right: 0 });
});

test('physical predator threat follows actual visibility, occlusion, position, damage and removal', () => {
  const { world, environment, scent, extras } = setup();
  extras.add('predator', 'predator:1', { x: .005, y: 0, z: -.001 });
  const before = world.bodies(), sources = environment.sources();
  const visible = environment.sample(world, scent, 'fly');
  assert.ok(visible.observations.predatorThreat.left > visible.observations.predatorThreat.right);
  assert.ok(visible.observations.predatorThreat.right > 0);
  assert.deepEqual(visible.features.noxious, visible.observations.predatorThreat);
  assert.deepEqual(world.bodies(), before); assert.deepEqual(environment.sources(), sources);
  world.addObject({ id: 'screen', position: { x: .0028, y: .0015, z: 0 }, halfExtents: { x: .0001, y: .0015, z: .004 }, massKg: 0 });
  assert.deepEqual(environment.sample(world, scent, 'fly').observations.predatorThreat, { left: 0, right: 0 });
  world.remove('screen');
  world.damage('fly', 'head', 1e-4); assert.deepEqual(environment.sample(world, scent, 'fly').observations.predatorThreat, { left: 0, right: 0 });
  extras.remove('predator:1'); assert.equal(environment.sources().predators.length, 0);
  environment.setPredator({ id: 'absent-object', contrast: 1 }); assert.deepEqual(environment.sample(world, scent, 'fly').observations.predatorThreat, { left: 0, right: 0 }, 'a source registration cannot invent geometry');
  const behind = setup(); behind.extras.add('predator', 'behind', { x: -.005, y: 0, z: 0 });
  assert.deepEqual(behind.environment.sample(behind.world, behind.scent, 'fly').observations.predatorThreat, { left: 0, right: 0 });
});

test('world entity validation is atomic and snapshots cannot mutate physical sources', () => {
  const { world, environment, extras } = setup();
  extras.add('water', 'water:1', { x: .004, y: 0, z: 0 });
  const objects = world.objectStates(), sources = environment.sources();
  assert.throws(() => extras.add('predator', 'water:1', { x: .004, y: 0, z: 0 }), /Duplicate/);
  assert.throws(() => extras.add('predator', 'out-of-bounds', { x: .0095, y: 0, z: 0 }), /fully inside/);
  assert.throws(() => environment.setWater({ id: 'water:1', position: { x: 0, y: 0, z: 0 }, radius: 1, humidityDelta: NaN }), /finite/);
  assert.deepEqual(world.objectStates(), objects); assert.deepEqual(environment.sources(), sources);
  const copy = extras.entries(); (copy[0].position as { x: number }).x = 42; assert.equal(extras.entries()[0].position.x, .004);
  assert.throws(() => extras.remove('unregistered'), /existing/);
});

test('per-fly hunger and stress compose sensory currents, preserve zero baseline, isolate training and reset', () => {
  const states = new InternalStateInputs(), profile = buildSandboxReceptorProfile();
  const frame = { levels: { gustatory: .2, olfactory: .4 }, features: { foodOdor: { left: .3, right: .4 }, alarmOdor: .1, noxious: { left: .7, right: 0 } } };
  assert.deepEqual(states.apply('fly', frame), frame);
  const untouched = structuredClone(frame);
  states.set('fly', { hunger: .5, stress: .4 });
  const modulated = states.apply('fly', frame);
  assert.ok(Math.abs((modulated.levels.gustatory as number) - .3) < 1e-12);
  const food = modulated.features?.foodOdor as { left: number; right: number };
  assert.ok(Math.abs(food.left - .45) < 1e-12); assert.ok(Math.abs(food.right - .6) < 1e-12);
  assert.equal(modulated.features?.alarmOdor, .1); assert.deepEqual(modulated.features?.noxious, { left: .7, right: .4 });
  assert.deepEqual(frame, untouched); assert.deepEqual(states.read('other'), { hunger: 0, stress: 0 });
  const encoded = prepareSensorySnapshot(profile, 0, modulated);
  assert.ok(encoded.currents.length > 0);
  assert.deepEqual(prepareSensorySnapshot(profile, 0, { ...modulated, isolatedTraining: true }), { tick: 0, currents: [] });
  assert.deepEqual(states.apply('fly', { levels: {}, features: { noxious: 0 } }, 0).features?.noxious, { left: 0, right: 0 });
  const noFood = states.apply('fly', { levels: { gustatory: 0 }, features: { foodOdor: 0 } });
  assert.equal(noFood.levels.gustatory, 0); assert.equal(noFood.features?.foodOdor, 0);
  assert.throws(() => states.set('fly', { hunger: NaN, stress: .8 }), /finite/); assert.deepEqual(states.read('fly'), { hunger: .5, stress: .4 });
  states.reset('fly'); assert.deepEqual(states.apply('fly', frame), frame); assert.deepEqual(new InternalStateInputs().snapshot(), {});
});

test('visible predator and imposed stress require afferent and genuine motor spikes for body movement', async () => {
  const profile = buildSandboxReceptorProfile();
  for (const source of ['predator', 'stress'] as const) for (const condition of ['intact', 'no-input', 'receptors-silenced', 'motors-silenced'] as const) {
    const { world, environment, scent, extras } = setup();
    for (let tick = 0; tick < 500; tick++) world.step(.001, {});
    const origin = world.bodySnapshot('fly').position;
    if (source === 'predator') extras.add('predator', 'threat', { x: .005, y: 0, z: -.001 });
    const states = new InternalStateInputs(); if (source === 'stress') states.set('fly', { hunger: 0, stress: .5 });
    const brain = new SandboxBackend(); await brain.initialize({ seed: 20261023, tickMs: 1 });
    try {
      if (condition === 'receptors-silenced') for (const receptor of profile.receptors) await brain.perturb({ kind: 'silence', id: receptor.id, value: 1, ticks: 400 });
      if (condition === 'motors-silenced') for (const id of brain.describeDiagnostics(10000).motorIds) await brain.perturb({ kind: 'silence', id, value: 1, ticks: 400 });
      let maxMotor = 0;
      for (let tick = 0; tick < 200; tick++) {
        const sample = environment.sample(world, scent, 'fly'), input = states.apply('fly', sample);
        await brain.stimulate(prepareSensorySnapshot(profile, tick, condition === 'no-input' ? { levels: {} } : input));
        const result = await brain.step(1);
        maxMotor = Math.max(maxMotor, ...Object.values(result.motors).map(Math.abs));
        world.step(.001, { fly: result.motors });
      }
      const final = world.bodySnapshot('fly').position, displacement = Math.hypot(final.x - origin.x, final.z - origin.z);
      if (condition === 'intact') { assert.ok(maxMotor > 0, `${source}: genuine motor response`); assert.ok(displacement > 1e-8, `${source}: motor-driven displacement`); }
      else { assert.equal(maxMotor, 0, `${source}/${condition}: removed causal path`); assert.ok(displacement < 1e-8, `${source}/${condition}: no authored movement`); }
      assert.equal(brain.auditWeights().changedSynapses, 0, 'state and world controls never invoke learning');
    } finally { await brain.dispose(); }
  }
});
