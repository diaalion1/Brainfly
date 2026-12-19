import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ScientificBackend, SandboxBackend } from '../src/brain/backends.ts';
import { graphFromEdges, decodeGraph } from '../src/brain/graph.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { buildAnnotatedReceptorProfile, deliverSensoryFrame, SENSORY_MODALITIES } from '../src/mapping/sensory.ts';

function fixture(normalizationHz?: number) {
  const graph = graphFromEdges({ release: 'Two genuine fixture motor cells; not FlyWire', scope: 'fixture', neuronCount: 2,
    roles: new Uint8Array([3, 3]), edges: [] });
  return new ScientificBackend(graph, { motorGroups: [{ channel: 'yaw', positive: [0], negative: [1], normalizationHz }] });
}

test('negative-only signed groups decode real motor spikes without NaNs; empty and unsigned-negative groups reject', async () => {
  const graph = graphFromEdges({ release: 'Signed source motor decoder fixture', scope: 'fixture', neuronCount: 1, roles: new Uint8Array([3]), edges: [] });
  for (const channel of ['forward', 'lateral', 'yaw'] as const) {
    const brain = new ScientificBackend(graph, { motorGroups: [{ channel, positive: [], negative: [0] }] });
    await brain.initialize({ seed: 1, tickMs: 1 });
    try {
      assert.equal((await brain.step(1)).motors[channel], 0);
      await brain.perturb({ kind: 'stimulate', id: '1', value: 1, ticks: 20 });
      assert.ok((await brain.step(20)).motors[channel] < 0);
      assert.ok(brain.readSpikeCounts().counts[0] > 0);
      await brain.resetToBaseline();
      await brain.perturb({ kind: 'silence', id: '1', value: 1, ticks: 20 });
      assert.ok(Object.values((await brain.step(20)).motors).every(value => value === 0));
    } finally { await brain.dispose(); }
  }
  for (const group of [{ channel: 'forward' as const, positive: [], negative: [] }, { channel: 'lift' as const, positive: [], negative: [0] }]) {
    const brain = new ScientificBackend(graph, { motorGroups: [group] });
    await assert.rejects(brain.initialize({ seed: 1, tickMs: 1 }), /valid population|signed channel/); await brain.dispose();
  }
});

test('fixed motor normalization changes only actual spike-rate decoding, preserves default100 and clamps amplified outputs', async () => {
  const normal = fixture(), explicit = fixture(100), amplified = fixture(10);
  const brains = [normal, explicit, amplified];
  try {
    for (const brain of brains) { await brain.initialize({ seed: 1, tickMs: 1 }); await brain.perturb({ kind: 'stimulate', id: '1', value: .1, ticks: 40 }); }
    let unclamped = false, clamped = false;
    for (let tick = 0; tick < 150; tick++) {
      const [a, b, c] = await Promise.all(brains.map(brain => brain.step(1)));
      assert.deepEqual(a, b, 'omitting normalization is bit-identical to explicit100 Hz');
      assert.equal(c.spikes, a.spikes); assert.equal(c.firstTick, a.firstTick); assert.equal(c.lastTick, a.lastTick);
      assert.ok(Math.abs(c.motors.yaw - Math.min(1, a.motors.yaw * 10)) < 1e-14);
      if (a.motors.yaw > 0 && a.motors.yaw < .1) unclamped = true;
      if (c.motors.yaw === 1) clamped = true;
      for (const value of Object.values(c.motors)) assert.ok(value >= -1 && value <= 1);
    }
    assert.ok(unclamped); assert.ok(clamped);
    assert.deepEqual(normal.readSpikeCounts(), amplified.readSpikeCounts(), 'gain never changes LIF activity');
    assert.deepEqual(normal.auditWeights(), amplified.auditWeights());
  } finally { for (const brain of brains) await brain.dispose(); }
});

test('motor normalization is validated before initialization and insulated from caller mutation', async () => {
  for (const value of [0, .9, 1001, NaN, Infinity, -Infinity, null, '10']) assert.throws(() => fixture(value as number), /motor normalization/);
  const graph = graphFromEdges({ release: 'Motor group ownership fixture', scope: 'fixture', neuronCount: 2, roles: new Uint8Array([3, 3]), edges: [] });
  const group = { channel: 'yaw' as const, positive: [0], negative: [1], normalizationHz: 100 };
  const owned = new ScientificBackend(graph, { motorGroups: [group] }), control = fixture(100);
  group.normalizationHz = 10; group.positive[0] = 1; group.negative[0] = 0;
  try {
    for (const brain of [owned, control]) { await brain.initialize({ seed: 1, tickMs: 1 }); await brain.perturb({ kind: 'stimulate', id: '1', value: .1, ticks: 40 }); }
    assert.deepEqual(await owned.step(80), await control.step(80));
  } finally { await owned.dispose(); await control.dispose(); }
});

test('amplified decoding stays zero when actual motor cells are silenced; SANDBOX discloses its gains', async () => {
  const brain = fixture(10), sandbox = new SandboxBackend();
  try {
    await brain.initialize({ seed: 1, tickMs: 1 });
    await brain.perturb({ kind: 'stimulate', id: '1', value: 1, ticks: 100 });
    for (const id of ['1', '2']) await brain.perturb({ kind: 'silence', id, value: 1, ticks: 100 });
    assert.equal((await brain.step(100)).spikes, 0);
    assert.ok(Object.values(await brain.readMotor()).every(value => value === 0));
    await sandbox.initialize({ seed: 1, tickMs: 1 });
    assert.match(sandbox.describeDiagnostics(0).motorMapping, /yaw 10 Hz/);
    assert.match(sandbox.descriptor().approximations.join(' '), /other channels at 100 Hz/);
  } finally { await brain.dispose(); await sandbox.dispose(); }
});

test('all full scientific neural events and motor outputs retain exact default100 normalization', async () => {
  const [bytes, annotationBytes] = await Promise.all([
    readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)),
    readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url)),
  ]);
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const annotations = JSON.parse(annotationBytes.toString('utf8'));
  const motor = buildScientificMotorProfile(annotations, graph), sensory = buildAnnotatedReceptorProfile(annotations, graph);
  const normal = new ScientificBackend(graph, { motorGroups: motor.motorGroups });
  const explicit = new ScientificBackend(graph, { motorGroups: motor.motorGroups.map(group => ({ ...group, normalizationHz: 100 })) });
  try {
    for (const brain of [normal, explicit]) {
      await brain.initialize({ seed: 20261021, tickMs: 1 });
      await deliverSensoryFrame(brain, sensory, { tick: 0, levels: Object.fromEntries(SENSORY_MODALITIES.map(name => [name, .8])) });
    }
    let peak = 0;
    for (let tick = 0; tick < 200; tick++) {
      const a = await normal.step(1), b = await explicit.step(1);
      assert.deepEqual(a, b); peak = Math.max(peak, ...Object.values(a.motors).map(Math.abs));
    }
    assert.ok(peak > .1, 'equivalence includes nonzero genuine scientific motor output');
    assert.deepEqual(normal.readSpikeCounts(), explicit.readSpikeCounts());
    assert.deepEqual(normal.auditWeights(), explicit.auditWeights());
    assert.equal(normal.describeDiagnostics(0).neuronCount, 139255);
  } finally { await normal.dispose(); await explicit.dispose(); }
});
