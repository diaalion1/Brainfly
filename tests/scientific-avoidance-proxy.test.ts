import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { buildAnnotatedReceptorProfile, deliverSensoryFrame, encodeSensoryFrame } from '../src/mapping/sensory.ts';
import type { ReceptorProfile, SensoryFeature } from '../src/mapping/sensory.ts';

const TICKS = 200;
const sum = (counts: Uint32Array, indices: readonly number[]): number => indices.reduce((total, index) => total + counts[index], 0);

test('full SCIENTIFIC aversive proxy requires actual recruited sensory and source motor spikes; native alarm/heat limitation remains visible', async t => {
  const [bytes, annotationBytes] = await Promise.all([
    readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)),
    readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url)),
  ]);
  const hash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
  assert.equal(hash(bytes), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  assert.equal(hash(annotationBytes), '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37');
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const annotations: unknown = JSON.parse(annotationBytes.toString('utf8'));
  const profile = buildAnnotatedReceptorProfile(annotations, graph);
  const native = buildAnnotatedReceptorProfile(annotations, graph, { aversiveRecruitment: false });
  const motor = buildScientificMotorProfile(annotations, graph);
  assert.equal(profile.aversiveRecruitment, 'mechanosensory-max-v1'); assert.equal(native.aversiveRecruitment, 'none');
  assert.equal(motor.channelIds.forward.positive.length, 0); assert.equal(motor.channelIds.forward.negative.length, 16);
  assert.equal(profile.features.noxious.length, 2255);
  const indexById = new Map(profile.graphRootIds.map((id, index) => [id, index]));
  const indices = (ids: readonly string[]): number[] => ids.map(id => indexById.get(id)!);
  const proxyIndices = indices(profile.features.noxious.map(cell => cell.id));
  const motorIndices = motor.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
  assert.ok(proxyIndices.every(index => graph.roles[index] === 1));
  assert.ok(motorIndices.every(index => graph.roles[index] === 3));
  const brain = new ScientificBackend(graph, { motorGroups: motor.motorGroups });
  await brain.initialize({ seed: 20261021, tickMs: 1 });
  const original = brain.auditWeights();

  async function response(inputProfile: ReceptorProfile, feature: SensoryFeature, side: 'left' | 'right',
    control: 'active' | 'absent' | 'proxy-silenced' | 'all-input-silenced' | 'motors-silenced' = 'active') {
    await brain.resetToBaseline();
    const frame = { tick: brain.describeDiagnostics(0).tick, levels: {},
      features: control === 'absent' ? {} : { [feature]: { left: side === 'left' ? .8 : 0, right: side === 'right' ? .8 : 0 } } };
    const encoded = encodeSensoryFrame(inputProfile, frame);
    const silenced = control === 'proxy-silenced' ? proxyIndices : control === 'all-input-silenced'
      ? indices(encoded.currents.map(current => current.receptorId)) : control === 'motors-silenced' ? motorIndices : [];
    for (const index of silenced) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: TICKS });
    await deliverSensoryFrame(brain, inputProfile, frame);
    let peakYaw = 0, minForward = 0, peakOutput = 0;
    for (let tick = 0; tick < TICKS; tick++) {
      const result = await brain.step(1);
      assert.deepEqual(result.motors, await brain.readMotor());
      assert.ok(result.motors.forward <= 0, 'global reverse policy has no sensory-dependent polarity switch');
      peakYaw = Math.max(peakYaw, Math.abs(result.motors.yaw)); minForward = Math.min(minForward, result.motors.forward);
      peakOutput = Math.max(peakOutput, ...Object.values(result.motors).map(Math.abs));
    }
    const counts = brain.readSpikeCounts().counts;
    assert.deepEqual(brain.auditWeights(), original, 'proxy stimulation cannot change source or learned weights');
    return { feature, side, policy: inputProfile.aversiveRecruitment, control,
      nativeReceptorSpikes: sum(counts, indices(inputProfile.features[feature].map(cell => cell.id))),
      proxyReceptorSpikes: sum(counts, proxyIndices), motorSpikes: sum(counts, motorIndices),
      totalSpikes: counts.reduce((a, b) => a + b, 0), peakYaw, minForward, peakOutput };
  }

  try {
    for (const feature of ['alarmOdor', 'warmth', 'noxious'] as const) for (const side of ['left', 'right'] as const) {
      const active = await response(profile, feature, side);
      assert.ok(active.nativeReceptorSpikes > 0 && active.proxyReceptorSpikes > 0 && active.motorSpikes > 0);
      assert.ok(active.minForward < -.01 && active.peakYaw > .01, 'minimum reverse/yaw proxy comes only from genuine source motor activity');
      const absent = await response(profile, feature, side, 'absent');
      assert.equal(absent.totalSpikes, 0); assert.equal(absent.peakOutput, 0);
      const receptorRemoval = await response(profile, feature, side, 'all-input-silenced');
      assert.equal(receptorRemoval.totalSpikes, 0); assert.equal(receptorRemoval.peakOutput, 0);
      const motorRemoval = await response(profile, feature, side, 'motors-silenced');
      assert.ok(motorRemoval.nativeReceptorSpikes > 0 && motorRemoval.proxyReceptorSpikes > 0);
      assert.equal(motorRemoval.motorSpikes, 0); assert.equal(motorRemoval.peakOutput, 0);
      if (feature !== 'noxious') {
        const isolated = await response(native, feature, side);
        const proxyRemoval = await response(profile, feature, side, 'proxy-silenced');
        for (const row of [isolated, proxyRemoval]) {
          assert.ok(row.nativeReceptorSpikes > 0, 'native source afferents still receive their own stimulus');
          assert.equal(row.proxyReceptorSpikes, 0); assert.equal(row.motorSpikes, 0); assert.equal(row.peakOutput, 0);
        }
      }
      t.diagnostic(JSON.stringify(active));
    }
    assert.equal(brain.describeDiagnostics(0).neuronCount, 139255);
    assert.equal(brain.describeDiagnostics(0).edgeCount, 15091983);
    assert.equal(hash(bytes), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  } finally { await brain.dispose(); }
});
