import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { sandboxMotorGroups } from '../src/brain/sandbox.ts';
import { buildSandboxReceptorProfile, encodeSensoryFrame } from '../src/mapping/sensory.ts';
import type { SensoryLevel } from '../src/mapping/sensory.ts';
import { WorldSensorEnvironment, bodyLocalToWorld } from '../src/mapping/world-sensors.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const SEED = 20261021;
function settledWorld() {
  const world = new WorldPhysics();
  world.spawn({ id: 'fly', sex: 'female', birthMode: 'SANDBOX', structureSeed: SEED, position: { x: 0, y: .0007, z: 0 } });
  for (let tick = 0; tick < 500; tick++) world.step(.001, { fly: ZERO_MOTORS });
  return world;
}
function bilateral(value: SensoryLevel | undefined): Readonly<{ left: number; right: number }> {
  assert.ok(value && typeof value === 'object'); return value;
}

test('mirrored actual scent deposits reach the corresponding synthetic olfactory receptor currents without a side swap', () => {
  const world = settledWorld(), environment = new WorldSensorEnvironment({ scentHalfSaturation: 1e7 });
  const profile = buildSandboxReceptorProfile();
  const left = profile.features.foodOdor.filter(cell => cell.side === 'left');
  const right = profile.features.foodOdor.filter(cell => cell.side === 'right');
  assert.equal(left.length, 32); assert.equal(right.length, 32);
  assert.deepEqual(left.map(cell => cell.currentGain), right.map(cell => cell.currentGain), 'matched sensory gain cannot introduce a lateral bias');
  assert.ok(left.every(cell => cell.currentGain > 0 && cell.currentGain <= 1));
  const results = [];
  for (const side of ['left', 'right'] as const) {
    const field = new ParticleScentField({ seed: SEED, turbulenceMPS: 0 });
    const neutral = environment.sample(world, field, 'fly');
    assert.deepEqual(neutral.levels.olfactory, { left: 0, right: 0 });
    const receptorPosition = neutral.observations.antennae[side];
    assert.ok(side === 'left' ? receptorPosition.z < world.bodySnapshot('fly').position.z : receptorPosition.z > world.bodySnapshot('fly').position.z);
    // This is a transduction fixture, not an autonomous food-seeking test:
    // actual parcel mass is placed at one antenna, and no body input is applied.
    field.deposit('food', receptorPosition, .01);
    const before = world.bodySnapshot('fly'), sample = environment.sample(world, field, 'fly');
    const levels = bilateral(sample.levels.olfactory);
    assert.ok(levels[side] > levels[side === 'left' ? 'right' : 'left']);
    const currents = new Map(encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: sample.levels.olfactory! } }).currents.map(current => [current.receptorId, current.currentNA]));
    for (const receptor of left) assert.equal(currents.get(receptor.id), levels.left * receptor.currentGain);
    for (const receptor of right) assert.equal(currents.get(receptor.id), levels.right * receptor.currentGain);
    const meanLeft: number = left.reduce((sum, receptor) => sum + currents.get(receptor.id)!, 0) / left.length;
    const meanRight: number = right.reduce((sum, receptor) => sum + currents.get(receptor.id)!, 0) / right.length;
    assert.ok(side === 'left' ? meanLeft > meanRight : meanRight > meanLeft);
    assert.deepEqual(world.bodySnapshot('fly'), before, 'sampling and encoding cannot actuate the body');
    results.push(levels);
  }
  assert.ok(Math.abs(results[0]!.left - results[1]!.right) < 1e-12);
  assert.ok(Math.abs(results[0]!.right - results[1]!.left) < 1e-12);
});

test('actual positive yaw motor spikes turn physical forward toward left (-Z); the negative group mirrors right (+Z)', async () => {
  const yaw = sandboxMotorGroups().find(group => group.channel === 'yaw')!;
  const headings = [];
  for (const direction of ['positive', 'negative'] as const) {
    const brain = new SandboxBackend(), world = settledWorld();
    await brain.initialize({ seed: SEED, tickMs: 1 });
    try {
      // Explicitly stimulating the genuine yaw motor cells isolates polarity
      // from navigation circuitry; spontaneous/sensory drive is absent.
      for (const index of yaw[direction]) await brain.perturb({ kind: 'stimulate', id: brain.neuronIdAt(index), value: 1, ticks: 100 });
      let peakYaw = 0;
      for (let tick = 0; tick < 100; tick++) {
        const result = await brain.step(1);
        peakYaw = Math.max(peakYaw, Math.abs(result.motors.yaw));
        assert.ok(direction === 'positive' ? result.motors.yaw >= 0 : result.motors.yaw <= 0);
        assert.equal(result.motors.forward, 0); assert.equal(result.motors.lift, 0);
        world.step(.001, { fly: result.motors });
      }
      assert.ok(peakYaw > 0);
      const counts = brain.readSpikeCounts();
      assert.ok(yaw[direction].every(index => counts.counts[index] > 0));
      const state = world.bodySnapshot('fly'), forward = bodyLocalToWorld(state, { x: 1, y: 0, z: 0 });
      const z = forward.z - state.position.z;
      assert.ok(direction === 'positive' ? z < -1e-4 : z > 1e-4);
      headings.push(Math.atan2(-z, forward.x - state.position.x));
    } finally { await brain.dispose(); }
  }
  assert.ok(headings[0]! > 0); assert.ok(headings[1]! < 0);
  assert.ok(Math.abs(headings[0]! + headings[1]!) < 1e-8, 'opponent motor rates produce mirrored physical headings');
});
