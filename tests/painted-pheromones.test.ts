import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { sandboxMotorGroups } from '../src/brain/sandbox.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';

test('paint emits from the donor body pose and removal stops new mass without deleting its existing plume', () => {
  const world = new WorldPhysics(), field = new ParticleScentField({ turbulenceMPS: 0 });
  world.spawn({ id: 'donor', sex: 'female', birthMode: 'SANDBOX', structureSeed: 20261021, position: { x: .003, y: .003, z: 0 } });
  field.registerChemical({ id: 'aggregation', label: 'Transport-only zero-diffusion test fixture', color: 0,
    diffusionM2S: 0, decayPerSecond: 0 });
  field.paint('donor', 'aggregation', 1);
  const first = world.bodySnapshot('donor').position;
  field.updateFlyPosition('donor', first); field.step(.04, { x: 0, y: 0, z: 0 });
  assert.equal(field.stats().emittedMass, .025);
  assert.ok(field.particles().every(particle => particle.position.x === first.x && particle.position.y === first.y && particle.position.z === first.z));
  // Actual gravity changes this pose; the test supplies no donor steering.
  for (let tick = 0; tick < 25; tick++) world.step(.02, { donor: ZERO_MOTORS });
  const settled = world.bodySnapshot('donor').position;
  assert.ok(settled.y < first.y);
  field.updateFlyPosition('donor', settled); field.step(.04, { x: 0, y: 0, z: 0 });
  assert.ok(field.particles().some(particle => particle.position.y === settled.y));
  assert.deepEqual(field.snapshot().paint, [{ fly: 'donor', chemical: 'aggregation', amount: 1 }]);
  const beforeRemoval = field.stats(); field.removePaint('donor', 'aggregation');
  field.step(.1, { x: 0, y: 0, z: 0 });
  assert.equal(field.stats().emittedMass, beforeRemoval.emittedMass);
  assert.equal(field.stats().activeMass, beforeRemoval.activeMass);
  assert.deepEqual(field.snapshot().paint, []);
});

// The executable assay is also the regression harness, so the tests exercise
// precisely the same 20-ms input holds and 1-ms acknowledged body commits.
const assayModule = new URL('../scripts/painted-pheromone-assay.mjs', import.meta.url).href;
const { runPaintedCase, comparePaintedCases, PAINTED_CONDITIONS, PAINTED_BEARINGS } = await import(assayModule);

for (const [chemical, bearingIndex] of [['alarm', 0], ['aggregation', 1]] as const) {
  test(`painted donor ${chemical} changes a separate recipient through its own sensors and actual motor spikes`, async () => {
    const backend = new SandboxBackend(), sensory = buildSandboxReceptorProfile(), motorGroups = sandboxMotorGroups();
    await backend.initialize({ seed: 20261021, tickMs: 1 });
    try {
      const rows = [];
      for (const condition of PAINTED_CONDITIONS) {
        const result = await runPaintedCase({ mode: 'SANDBOX', seed: 20261021, bearing: PAINTED_BEARINGS[bearingIndex],
          chemical, condition, backend, sensory, motorGroups });
        rows.push(result);
        assert.equal(result.lastTick - result.firstTick, 2000);
        assert.equal(result.path.length, 100);
        assert.equal(result.weightAudit.changedSynapses, 0);
        assert.equal(result.weightAudit.baselineHash, result.weightAudit.workingHash);
        assert.ok(result.path.every((point: { donor: { motors: Record<string, number> } }) => Object.values(point.donor.motors).every(value => value === 0)));
      }
      const [painted, unpainted, receptorRemoved, motorRemoved] = rows;
      assert.deepEqual(painted.paintSnapshot, [{ fly: 'donor', chemical, amount: 1 }]);
      assert.ok(painted.fieldStats.emittedMass > 30, 'actual paint emits during prewarm and every world commit');
      assert.ok(painted.relevantReceptorSpikes > 0);
      assert.ok(painted.motorSpikes > 0);
      assert.equal(unpainted.fieldStats.emittedMass, 0);
      assert.equal(unpainted.peakRelevantFeature, 0);
      assert.equal(unpainted.peakMotorOutput, 0);
      assert.equal(receptorRemoved.olfactoryReceptorSpikes, 0);
      assert.equal(receptorRemoved.peakMotorOutput, 0);
      assert.equal(motorRemoved.motorSpikes, 0);
      assert.equal(motorRemoved.peakMotorOutput, 0);
      const pair = comparePaintedCases(rows);
      assert.equal(pair.causalSensorMotor, true);
      assert.equal(pair.directionalReactionPassed, true, JSON.stringify(pair));
      if (chemical === 'alarm') {
        assert.equal(pair.finalFacingAwayFromDonor, true);
        assert.ok(painted.minimumDistanceM >= painted.initialDistanceM - 1e-9);
        assert.equal(painted.recipientDonorContactCommits, 0);
      } else {
        assert.ok(painted.minimumDistanceM < painted.initialDistanceM - .0001);
      }
    } finally { await backend.dispose(); }
  });
}
