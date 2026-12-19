import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { sandboxMotorGroups } from '../src/brain/sandbox.ts';
import { buildSandboxReceptorProfile, deliverSensoryFrame } from '../src/mapping/sensory.ts';
import type { SensoryFeature, SensoryFrame } from '../src/mapping/sensory.ts';
import { WorldSensorEnvironment, bodyLocalToWorld } from '../src/mapping/world-sensors.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const SEED = 20261021, TICKS = 600;
const profile = buildSandboxReceptorProfile();
const motorIndices = sandboxMotorGroups().flatMap(group => [...group.positive, ...group.negative]);
const sum = (counts: Uint32Array, indices: readonly number[]): number => indices.reduce((total, index) => total + counts[index], 0);
function settledWorld(): WorldPhysics {
  const world = new WorldPhysics();
  world.spawn({ id: 'fly', sex: 'female', birthMode: 'SANDBOX', structureSeed: SEED, position: { x: 0, y: .00061, z: 0 } });
  for (let tick = 0; tick < 500; tick++) world.step(.001, {});
  return world;
}
async function response(brain: SandboxBackend, features: SensoryFrame['features'], ablation: 'none' | 'receptors' | 'motors' = 'none', feature?: SensoryFeature) {
  await brain.resetToBaseline();
  const silenced = ablation === 'motors' ? motorIndices : ablation === 'receptors' && feature ? profile.features[feature].map(cell => Number(cell.id) - 1) : [];
  for (const index of silenced) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: TICKS });
  const world = settledWorld(), initial = world.bodySnapshot('fly');
  await deliverSensoryFrame(brain, profile, { tick: brain.describeDiagnostics(0).tick, levels: {}, features });
  let yaw = 0, forward = 0, lateral = 0, peak = 0, otherPeak = 0;
  for (let tick = 0; tick < TICKS; tick++) {
    const result = await brain.step(1), motors = await brain.readMotor();
    assert.deepEqual(motors, result.motors);
    assert.equal(result.lastTick - result.firstTick, 1);
    yaw += motors.yaw; forward += motors.forward; lateral += motors.lateral;
    peak = Math.max(peak, ...Object.values(motors).map(Math.abs));
    const { forward: _forward, yaw: _yaw, lateral: _lateral, ...others } = motors;
    otherPeak = Math.max(otherPeak, ...Object.values(others).map(Math.abs));
    world.step(.001, { fly: motors });
  }
  const counts = brain.readSpikeCounts().counts, final = world.bodySnapshot('fly');
  const direction = bodyLocalToWorld(final, { x: 1, y: 0, z: 0 });
  return { yaw: yaw / TICKS, forward: forward / TICKS, lateral: lateral / TICKS, peak, otherPeak, counts,
    motorSpikes: sum(counts, motorIndices), internalSpikes: counts.slice(192, 4048).reduce((a, b) => a + b, 0),
    horizontalDisplacementM: Math.hypot(final.position.x - initial.position.x, final.position.z - initial.position.z),
    headingRad: Math.atan2(-(direction.z - final.position.z), direction.x - final.position.x) };
}

test('quiet inputs and actual resting floor support do not activate the escape effectors', async () => {
  const brain = new SandboxBackend(); await brain.initialize({ seed: SEED, tickMs: 1 });
  try {
    const quiet = await response(brain, {});
    assert.equal(quiet.motorSpikes, 0); assert.equal(quiet.peak, 0);
    const world = settledWorld(), scent = new ParticleScentField(), environment = new WorldSensorEnvironment();
    const sample = environment.sample(world, scent, 'fly');
    assert.ok(sample.observations.contactForceN > 0, 'control includes genuine body-weight support');
    assert.deepEqual(sample.features.noxious, { left: 0, right: 0 });
    await brain.resetToBaseline();
    await deliverSensoryFrame(brain, profile, { tick: brain.describeDiagnostics(0).tick, levels: sample.levels, features: sample.features });
    const result = await brain.step(TICKS);
    assert.ok(result.spikes > 0, 'ordinary mechanosensory input still propagates');
    assert.equal(sum(brain.readSpikeCounts().counts, motorIndices), 0);
    assert.ok(Object.values(result.motors).every(value => value === 0));
  } finally { await brain.dispose(); }
});

test('mirrored alarm and warming inputs propagate through neurons and turn physical headings away', async t => {
  const brain = new SandboxBackend(); await brain.initialize({ seed: SEED, tickMs: 1 });
  try {
    const audit = brain.auditWeights();
    for (const feature of ['alarmOdor', 'warmth'] as const) {
      const left = await response(brain, { [feature]: { left: .8, right: 0 } });
      const right = await response(brain, { [feature]: { left: 0, right: .8 } });
      for (const row of [left, right]) {
        assert.ok(row.motorSpikes > 0 && row.internalSpikes > 0);
        assert.equal(row.otherPeak, 0, 'aversive wiring cannot author unrelated lift, wing or reproductive activity');
        assert.ok(row.horizontalDisplacementM > 1e-6);
      }
      assert.equal(left.forward, 0); assert.equal(right.forward, 0);
      assert.ok(left.lateral > 0 && right.lateral < 0, 'aversive translation uses opposite lateral motor populations');
      assert.equal(left.lateral, -right.lateral);
      assert.ok(left.yaw < -.01 && right.yaw > .01, `${feature}: the hazard-side opponent signal is repulsive`);
      assert.equal(left.yaw, -right.yaw); assert.equal(left.forward, right.forward);
      assert.ok(left.headingRad < 0 && right.headingRad > 0, 'actual physical heading mirrors the motor polarity');
      assert.deepEqual(brain.auditWeights(), audit, 'no learned weight change creates the avoidance signal');
      t.diagnostic(JSON.stringify({ feature, leftMeanYaw: left.yaw, rightMeanYaw: right.yaw,
        leftHeadingRad: left.headingRad, rightHeadingRad: right.headingRad, forward: left.forward,
        lateral: left.lateral, motorSpikes: left.motorSpikes }));
      // Exact neural mirror symmetry is asserted above. Simultaneous translation
      // and compound-body contacts are resolved iteratively by Cannon, so physical
      // headings are compared within 0.02 rad (1.15 degrees), not bit-for-bit.
      assert.ok(Math.abs(left.headingRad + right.headingRad) < .02);
    }
  } finally { await brain.dispose(); }
});

test('sampled compact heat fields move both physical sides away through thermal receptors and actual motors', async t => {
  const brain = new SandboxBackend(); await brain.initialize({ seed: SEED, tickMs: 1 });
  const ticks = 1000, motorIds = motorIndices.map(index => brain.neuronIdAt(index));
  try {
    for (const side of ['left', 'right'] as const) {
      const source = { x: .0011, y: .0007, z: side === 'left' ? -.001 : .001 };
      const results = [];
      for (const condition of ['heat', 'absent', 'receptors-silenced', 'motors-silenced'] as const) {
        await brain.resetToBaseline();
        const world = settledWorld(), scent = new ParticleScentField({ seed: SEED }), environment = new WorldSensorEnvironment();
        environment.setTemperature({ id: 'heat', position: source, radius: .002, delta: condition === 'absent' ? 0 : 35 });
        const silenced = condition === 'receptors-silenced' ? profile.features.warmth.map(cell => cell.id) : condition === 'motors-silenced' ? motorIds : [];
        for (const id of silenced) await brain.perturb({ kind: 'silence', id, value: 1, ticks });
        const firstTick = brain.describeDiagnostics(0).tick, initial = world.bodySnapshot('fly');
        const initialDistance = Math.hypot(initial.position.x - source.x, initial.position.y - source.y, initial.position.z - source.z);
        let peakOutput = 0, exposed = false;
        for (let elapsed = 0; elapsed < ticks; elapsed += 20) {
          const sample = environment.sample(world, scent, 'fly'), heat = sample.features.warmth;
          assert.ok(heat !== undefined, 'world sampler provides an explicit thermal feature');
          exposed ||= typeof heat === 'number' ? heat > 0 : heat.left > 0 || heat.right > 0;
          await deliverSensoryFrame(brain, profile, { tick: firstTick + elapsed, levels: sample.levels, features: sample.features });
          for (let microtick = 0; microtick < 20; microtick++) {
            const result = await brain.step(1), motors = await brain.readMotor();
            assert.deepEqual(motors, result.motors);
            peakOutput = Math.max(peakOutput, ...Object.values(motors).map(Math.abs));
            world.step(.001, { fly: motors }); scent.step(.001, { x: 0, y: 0, z: 0 });
          }
        }
        const final = world.bodySnapshot('fly'), counts = brain.readSpikeCounts().counts;
        const distanceChangeM = Math.hypot(final.position.x - source.x, final.position.y - source.y, final.position.z - source.z) - initialDistance;
        const featureSpikes = sum(counts, profile.features.warmth.map(cell => Number(cell.id) - 1));
        const motorSpikes = sum(counts, motorIndices);
        if (condition === 'heat') assert.ok(exposed && featureSpikes > 0 && motorSpikes > 0);
        if (condition === 'receptors-silenced') assert.equal(featureSpikes, 0);
        if (condition === 'motors-silenced') {
          assert.ok(featureSpikes > 0, 'physical exposure and upstream spikes survive motor removal');
          assert.equal(motorSpikes, 0); assert.equal(peakOutput, 0);
        }
        const audit = brain.auditWeights(); assert.equal(audit.changedSynapses, 0); assert.equal(audit.baselineHash, audit.workingHash);
        results.push({ condition, distanceChangeM, featureSpikes, motorSpikes, peakOutput });
      }
      assert.ok(results[0].distanceChangeM > .0001, 'actual heat source distance increases by at least 0.1 mm');
      assert.ok(results[0].distanceChangeM - results[1].distanceChangeM > .0001);
      assert.ok(results[0].distanceChangeM - results[2].distanceChangeM > .0001);
      assert.ok(Math.abs(results[3].distanceChangeM) < 1e-10);
      t.diagnostic(JSON.stringify({ side, conditions: results }));
    }
  } finally { await brain.dispose(); }
});

test('selective receptor removal stops avoidance; genuine motor removal retains upstream spikes but stops all actuation', async () => {
  const brain = new SandboxBackend(); await brain.initialize({ seed: SEED, tickMs: 1 });
  try {
    const audit = brain.auditWeights();
    for (const feature of ['alarmOdor', 'warmth', 'noxious'] as const) {
      const input = { [feature]: { left: .8, right: 0 } };
      const active = await response(brain, input);
      assert.ok(active.motorSpikes > 0 && active.peak > 0, `${feature} must have an actual neural effector path`);
      const receptorRemoval = await response(brain, input, 'receptors', feature);
      assert.equal(receptorRemoval.motorSpikes, 0); assert.equal(receptorRemoval.peak, 0);
      const motorRemoval = await response(brain, input, 'motors');
      assert.ok(motorRemoval.internalSpikes > 0, 'motor removal cannot erase upstream propagation');
      assert.ok(sum(motorRemoval.counts, profile.features[feature].map(cell => Number(cell.id) - 1)) > 0);
      assert.equal(motorRemoval.motorSpikes, 0); assert.equal(motorRemoval.peak, 0);
      assert.ok(motorRemoval.horizontalDisplacementM < 1e-10, 'neutral passive physics does not manufacture escape translation');
    }
    assert.deepEqual(brain.auditWeights(), audit);
    await brain.resetToBaseline();
    const quiet = await brain.step(TICKS);
    assert.equal(quiet.spikes, 0); assert.ok(Object.values(quiet.motors).every(value => value === 0));
  } finally { await brain.dispose(); }
});
