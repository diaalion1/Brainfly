import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeGraph } from '../src/brain/graph.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { deliverWorldSnapshot } from '../src/runtime/sensory-delivery.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

async function fullAssets() {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const annotations = JSON.parse(await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url), 'utf8'));
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { graph, sensory: buildAnnotatedReceptorProfile(annotations, graph), motor: buildScientificMotorProfile(annotations, graph) };
}

for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) test(`${mode}: real world samples cause neural motor actuation; disabled inputs and motor silence preserve passive control`, async t => {
  const full = mode === 'SCIENTIFIC' ? await fullAssets() : null;
  const backend = full ? new ScientificBackend(full.graph, { motorGroups: full.motor.motorGroups }) : new SandboxBackend();
  const profile = full?.sensory ?? buildSandboxReceptorProfile();
  await backend.initialize({ seed: 20261021, tickMs: 1 });
  async function trial(condition: 'active' | 'disabled' | 'motor-silenced') {
    await backend.resetToBaseline();
    if (condition === 'motor-silenced') {
      const ids = full ? full.motor.motors.map(cell => cell.id) : Array.from({ length: 48 }, (_, index) => String(index + 4049));
      for (const id of ids) await backend.perturb({ kind: 'silence', id, value: 1, ticks: 1000 });
    }
    const world = new WorldPhysics(), scent = new ParticleScentField({ seed: 20261021 });
    world.spawn({ id: 'fly', sex: 'female', birthMode: mode, structureSeed: 20261021, position: { x: 0, y: .0007, z: 0 } });
    for (let index = 0; index < 400; index++) world.step(.001, { fly: ZERO_MOTORS });
    const start = world.bodySnapshot('fly'), environment = new WorldSensorEnvironment();
    environment.setLight({ id: 'lamp', position: { x: .003, y: .002, z: 0 }, radius: .02, intensity: 10 });
    environment.setSugar({ id: 'sugar', position: { x: 0, y: 0, z: 0 }, radius: .004, concentration: 100 });
    environment.setHumidity({ id: 'moist', position: start.position, radius: .02, delta: .7 });
    environment.setTemperature({ id: 'warm', position: start.position, radius: .02, delta: 30 });
    environment.setVibration({ id: 'substrate', position: { x: 0, y: 0, z: 0 }, radius: .01, amplitudeMPS: .03 });
    scent.deposit('food', { x: .0011, y: start.position.y + .00013, z: 0 }, .05, 300);
    let totalSpikes = 0, peakMotor = 0, sampledOlfaction = 0, sampledTaste = 0;
    for (let batch = 0; batch < 12; batch++) {
      const sample = environment.sample(world, scent, 'fly');
      const olfactory = sample.levels.olfactory!;
      sampledOlfaction = Math.max(sampledOlfaction, typeof olfactory === 'number' ? olfactory : olfactory.left, typeof olfactory === 'number' ? olfactory : olfactory.right);
      sampledTaste = Math.max(sampledTaste, sample.levels.gustatory as number);
      await deliverWorldSnapshot(backend, profile, backend.describeDiagnostics().tick, { levels: condition === 'disabled' ? {} : sample.levels });
      const frames = [];
      for (let tick = 0; tick < 32; tick++) { const result = await backend.step(1); totalSpikes += result.spikes; frames.push(result.motors); }
      for (const motors of frames) { peakMotor = Math.max(peakMotor, ...Object.values(motors).map(Math.abs)); world.step(.001, { fly: motors }); scent.step(.001, { x: 0, y: 0, z: 0 }); }
    }
    const end = world.bodySnapshot('fly');
    return { totalSpikes, peakMotor, sampledOlfaction, sampledTaste, start, end,
      horizontalM: Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z) };
  }
  try {
    const weights = backend.auditWeights();
    const disabled = await trial('disabled'), active = await trial('active'), ablated = await trial('motor-silenced');
    assert.ok(active.sampledOlfaction > 0, 'actual scent field reaches the antenna probes');
    assert.ok(active.sampledTaste > 0, 'actual contact points overlap a sugar region');
    assert.equal(disabled.totalSpikes, 0); assert.equal(disabled.peakMotor, 0);
    assert.ok(active.totalSpikes > 0); assert.ok(active.peakMotor > 0);
    assert.ok(active.end.joints.some(value => Math.abs(value) > 1e-8));
    assert.ok(active.horizontalM > disabled.horizontalM + 1e-6, 'normal-gravity body translation follows actual neural motors');
    assert.ok(ablated.totalSpikes > 0, 'upstream neurons still respond after motor ablation');
    assert.equal(ablated.peakMotor, 0); assert.deepEqual(ablated.end.joints, disabled.end.joints);
    assert.deepEqual(ablated.end.position, disabled.end.position, 'passive settling matches; no world-to-body shortcut remains');
    assert.deepEqual(backend.auditWeights(), weights);
    t.diagnostic(JSON.stringify({ mode, neuralMs: 384, holdMs: 32, gravity: 9.81, active: { spikes: active.totalSpikes, peakMotor: active.peakMotor, horizontalM: active.horizontalM, olfactory: active.sampledOlfaction, taste: active.sampledTaste }, disabled: { spikes: disabled.totalSpikes, horizontalM: disabled.horizontalM }, motorSilenced: { spikes: ablated.totalSpikes, peakMotor: ablated.peakMotor, horizontalM: ablated.horizontalM } }));
  } finally { await backend.dispose(); }
});
