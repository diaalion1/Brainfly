import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { BrainBackend, MotorChannels } from '../src/contracts.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges } from '../src/brain/graph.ts';
import { buildScientificSubgraph } from '../src/brain/subgraph.ts';
import { SANDBOX_RANGES } from '../src/brain/sandbox.ts';
import { buildScientificMotorProfile, projectScientificMotorProfile } from '../src/mapping/motor.ts';
import { SENSORY_MODALITIES, buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, deliverSensoryFrame } from '../src/mapping/sensory.ts';
import type { ReceptorProfile, SensoryFrame } from '../src/mapping/sensory.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';

const ID_BASE = 720575940000000001n;
function fixture() {
  const count = 19, roles = new Uint8Array(count); roles[0] = 1; roles[1] = 2; roles.fill(3, 2);
  const graph = graphFromEdges({ release: 'Motor mapping fixture, not FlyWire', scope: 'fixture', neuronCount: count,
    neuronIds: BigUint64Array.from({ length: count }, (_, index) => ID_BASE + BigInt(index)), roles, edges: [] });
  const annotations = { schema: 1, release: 'Motor annotation fixture', fields: ['rootId', 'superClass', 'cellClass', 'cellSubClass', 'cellType', 'side'],
    neurons: Array.from({ length: count }, (_, index) => [(ID_BASE + BigInt(index)).toString(), index === 0 ? 'sensory' : index === 1 ? 'descending' : 'motor', '', '', `type-${index}`, index === 18 ? 'center' : index % 2 ? 'right' : 'left']) };
  return { graph, annotations };
}
let assetsLoad: ReturnType<typeof loadAssets> | null = null;
async function loadAssets() {
  const folder = new URL('../public/data/fafb-783/', import.meta.url);
  const [bytes, annotationBytes] = await Promise.all([readFile(new URL('graph.bin', folder)), readFile(new URL('annotations.json', folder))]);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  assert.equal(createHash('sha256').update(annotationBytes).digest('hex'), '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37');
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const annotations: unknown = JSON.parse(annotationBytes.toString('utf8'));
  return { graph, motor: buildScientificMotorProfile(annotations, graph), sensory: buildAnnotatedReceptorProfile(annotations, graph) };
}
function assets() { assetsLoad ??= loadAssets(); return assetsLoad; }

test('fixed source-side motor partition is deterministic, inspectable, owned and role-constrained', () => {
  const { graph, annotations } = fixture(), profile = buildScientificMotorProfile(annotations, graph);
  assert.deepEqual(profile, buildScientificMotorProfile(annotations, graph));
  assert.equal(profile.policy, 'source-side-round-robin-v2-reverse-proxy'); assert.match(profile.label, /Uncalibrated engineering/);
  assert.equal(profile.motors.length, 17); assert.equal(profile.motorGroups.length, 8);
  assert.deepEqual(profile.unmappedIds, [(ID_BASE + 18n).toString()]);
  assert.equal(profile.motors.find(motor => motor.id === (ID_BASE + 18n).toString())!.channel, null);
  const indices = profile.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
  assert.equal(new Set(indices).size, 16); assert.ok(indices.every(index => graph.roles[index] === 3));
  assert.ok(!indices.includes(1), 'descending neuron stays outside body channels');
  for (const motor of profile.motors) {
    if (motor.channel === 'wingLeft') assert.equal(motor.side, 'left');
    if (motor.channel === 'wingRight') assert.equal(motor.side, 'right');
    if (motor.channel === 'lateral') assert.equal(motor.polarity, motor.side === 'right' ? 1 : -1);
    if (motor.channel === 'yaw') assert.equal(motor.polarity, motor.side === 'left' ? 1 : -1);
    if (motor.channel === 'forward') assert.equal(motor.polarity, -1);
  }
  annotations.neurons[2][5] = 'right'; graph.neuronIds[2] = 1n;
  assert.equal(profile.motors[0].id, (ID_BASE + 2n).toString()); assert.equal(profile.motors[0].side, 'left');
  assert.throws(() => (profile.motors as unknown[]).push({}), TypeError);
  assert.throws(() => (profile.motorGroups[0].positive as number[]).push(0), TypeError);
  assert.throws(() => (profile.channelIds.forward.positive as string[]).push('1'), TypeError);
});

test('malformed annotations, unsafe IDs and role substitutions reject before creating a motor profile', () => {
  for (const mutate of [
    (data: ReturnType<typeof fixture>) => { data.annotations.neurons[1][1] = 'motor'; },
    (data: ReturnType<typeof fixture>) => { data.graph.roles[2] = 2; },
    (data: ReturnType<typeof fixture>) => { data.annotations.neurons[2][0] = Number(ID_BASE) as unknown as string; },
    (data: ReturnType<typeof fixture>) => { data.annotations.neurons[2][0] = '18446744073709551616'; },
    (data: ReturnType<typeof fixture>) => { data.annotations.neurons[2][0] = (ID_BASE + 3n).toString(); },
    (data: ReturnType<typeof fixture>) => { data.annotations.fields[1] = 'rootId'; },
    (data: ReturnType<typeof fixture>) => { data.annotations.neurons.pop(); },
    (data: ReturnType<typeof fixture>) => { data.annotations.neurons[2].pop(); },
    (data: ReturnType<typeof fixture>) => { data.graph.neuronIds[3] = data.graph.neuronIds[2]; },
  ]) {
    const data = fixture(); mutate(data); assert.throws(() => buildScientificMotorProfile(data.annotations, data.graph));
  }
  const { graph } = fixture();
  for (const annotations of [null, [], new Date(), { schema: 2 }, Object.create({ schema: 1 })]) assert.throws(() => buildScientificMotorProfile(annotations, graph));
});

test('exact-ID projection preserves source assignments and retained signed negative-only output', () => {
  const { graph, annotations } = fixture(), parent = buildScientificMotorProfile(annotations, graph);
  const selectedIds = [graph.neuronIds[0].toString(), graph.neuronIds[2].toString(), graph.neuronIds[4].toString()];
  const selected = projectScientificMotorProfile(parent, selectedIds);
  assert.deepEqual(selected.motors, parent.motors.filter(motor => selectedIds.includes(motor.id)));
  assert.deepEqual(selected.motorGroups, [{ channel: 'forward', positive: [], negative: [1] }, { channel: 'lateral', positive: [], negative: [2] }]);
  assert.equal(selected.motors[1].channel, 'lateral'); assert.equal(selected.motors[1].polarity, -1);
  assert.ok(!selected.unavailableChannels.includes('lateral')); assert.deepEqual(selected.unmappedIds, []);
  assert.throws(() => projectScientificMotorProfile(parent, ['1']), /absent/);
  assert.throws(() => projectScientificMotorProfile(parent, [selectedIds[1], selectedIds[0]]), /sorted/);
  assert.throws(() => projectScientificMotorProfile(parent, [selectedIds[0], selectedIds[0]]), /unique/);
});

test('pinned scientific profile maps all 106 genuine motors exactly once and subgraph keeps source assignments', async () => {
  const { graph, motor } = await assets();
  assert.equal(motor.motors.length, 106); assert.equal(motor.motors.filter(cell => cell.side === 'left').length, 52); assert.equal(motor.motors.filter(cell => cell.side === 'right').length, 54);
  assert.deepEqual(motor.unmappedIds, []); assert.deepEqual(motor.unavailableChannels, []);
  assert.deepEqual(motor.motorGroups.map(group => [group.channel, group.positive.length, group.negative.length]), [
    ['forward', 0, 16], ['lateral', 8, 8], ['yaw', 8, 8], ['lift', 15, 0], ['wingLeft', 7, 0], ['wingRight', 8, 0], ['proboscis', 14, 0], ['reproductive', 14, 0],
  ]);
  const mapped = motor.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
  assert.equal(mapped.length, 106); assert.equal(new Set(mapped).size, 106); assert.ok(mapped.every(index => graph.roles[index] === 3));
  const selected = buildScientificSubgraph(graph), projected = projectScientificMotorProfile(motor, selected.neuronIds);
  assert.deepEqual(projected.motors, motor.motors);
  for (const group of projected.motorGroups) for (const polarity of ['positive', 'negative'] as const) {
    assert.deepEqual(group[polarity].map(index => selected.neuronIds[index].toString()), motor.channelIds[group.channel][polarity]);
  }
});

type ConcreteBackend = SandboxBackend | ScientificBackend;
async function causalTrial(backend: ConcreteBackend, sensory: ReceptorProfile, motorIndices: readonly number[], mode: 'SANDBOX' | 'SCIENTIFIC', input: boolean, silenced: boolean,
  control: { gravity?: number; levels?: SensoryFrame['levels']; startHeightM?: number } = {}) {
  const brain: BrainBackend = backend;
  await brain.resetToBaseline();
  if (silenced) for (const index of motorIndices) await brain.perturb({ kind: 'silence', id: backend.neuronIdAt(index), value: 1, ticks: 200 });
  await deliverSensoryFrame(brain, sensory, { tick: backend.describeDiagnostics().tick, levels: input ? control.levels ?? { olfactory: .8 } : {} });
  // Zero gravity is an experimental control: any displacement here is active
  // actuation, independent of falling. It makes no claim of normal-gravity gait.
  const world = new WorldPhysics({ gravity: control.gravity ?? 0 });
  const fly = { id: 'causal', sex: 'female', birthMode: mode, position: { x: 0, y: control.startHeightM ?? (control.gravity ? .00061 : .003), z: 0 }, structureSeed: 20261021 } as const;
  world.spawn(fly); const start = world.bodySnapshot(fly.id);
  let peakOutput = 0, spikes = 0;
  for (let batch = 0; batch < 20; batch++) {
    const result = await brain.step(10); spikes += result.spikes;
    const motors: MotorChannels = await brain.readMotor(); assert.deepEqual(motors, result.motors);
    peakOutput = Math.max(peakOutput, ...Object.values(motors).map(Math.abs));
    world.step(.01, { [fly.id]: motors });
  }
  const end = world.bodySnapshot(fly.id), counts = backend.readSpikeCounts().counts;
  const motorSpikes = motorIndices.reduce((sum, index) => sum + counts[index], 0);
  const displacementM = Math.hypot(end.position.x - start.position.x, end.position.y - start.position.y, end.position.z - start.position.z);
  const horizontalDisplacementM = Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z);
  return { spikes, motorSpikes, peakOutput, displacementM, horizontalDisplacementM, motors: end.motors, joints: end.joints };
}

for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) test(`${mode}: sensory currents cause actual motor spikes and physics actuation; silence and zero-input ablations remove actuation`, async t => {
  const full = mode === 'SCIENTIFIC' ? await assets() : null;
  const backend = full ? new ScientificBackend(full.graph, { motorGroups: full.motor.motorGroups }) : new SandboxBackend();
  const sensory = full?.sensory ?? buildSandboxReceptorProfile();
  const motorIndices = full ? full.motor.motorGroups.flatMap(group => [...group.positive, ...group.negative]) : Array.from({ length: SANDBOX_RANGES.motor[1] - SANDBOX_RANGES.motor[0] }, (_, index) => SANDBOX_RANGES.motor[0] + index);
  await backend.initialize({ seed: 20261021, tickMs: 1 });
  try {
    // The bilateral SANDBOX circuit drives ground locomotion without wings or
    // lift. Its old 3 mm airborne fixture implicitly demanded olfactory flight
    // before forward force could gain traction. Preserve the independent
    // zero-gravity control, but give this pathway its supported ground pose.
    // SCIENTIFIC retains the original airborne proxy-motor experiment.
    const control = mode === 'SANDBOX' ? { startHeightM: .00061 } : {};
    const before = backend.auditWeights();
    const quiet = await causalTrial(backend, sensory, motorIndices, mode, false, false, control);
    assert.equal(quiet.spikes, 0); assert.equal(quiet.motorSpikes, 0); assert.equal(quiet.peakOutput, 0); assert.equal(quiet.displacementM, 0); assert.deepEqual(quiet.motors, ZERO_MOTORS); assert.ok(quiet.joints.every(value => value === 0));
    const active = await causalTrial(backend, sensory, motorIndices, mode, true, false, control);
    assert.ok(active.spikes > 0); assert.ok(active.motorSpikes > 0); assert.ok(active.peakOutput > 0); assert.ok(active.displacementM > 1e-8, 'unmodified motor output alone produces measurable body displacement');
    const ablated = await causalTrial(backend, sensory, motorIndices, mode, true, true, control);
    assert.ok(ablated.spikes > 0, 'receptors and upstream circuit still fire'); assert.equal(ablated.motorSpikes, 0); assert.equal(ablated.peakOutput, 0); assert.equal(ablated.displacementM, 0); assert.deepEqual(ablated.motors, ZERO_MOTORS); assert.ok(ablated.joints.every(value => value === 0));
    assert.deepEqual(backend.auditWeights(), before, 'no graph/learned-weight edits manufactured the response');
    t.diagnostic(JSON.stringify({ mode, durationNeuralMs: 200, physicsGravityMPerS2: 0, startHeightM: control.startHeightM ?? .003, motorCount: motorIndices.length, quiet, active, ablated, normalGravityForagingEstablished: false }));
  } finally { await backend.dispose(); }
});

test('airborne SANDBOX olfactory input produces neural forward/yaw channels and joints without inventing wing traction or translation', async () => {
  const backend = new SandboxBackend(), sensory = buildSandboxReceptorProfile();
  const motorIndices = Array.from({ length: 48 }, (_, index) => SANDBOX_RANGES.motor[0] + index);
  const control = { startHeightM: .003, levels: { olfactory: { left: .32, right: .2 } } };
  await backend.initialize({ seed: 20261021, tickMs: 1 });
  try {
    const before = backend.auditWeights();
    const quiet = await causalTrial(backend, sensory, motorIndices, 'SANDBOX', false, false, control);
    const active = await causalTrial(backend, sensory, motorIndices, 'SANDBOX', true, false, control);
    const ablated = await causalTrial(backend, sensory, motorIndices, 'SANDBOX', true, true, control);
    assert.ok(active.spikes > 0); assert.ok(active.motorSpikes > 0); assert.ok(active.motors.forward > 0); assert.ok(active.motors.yaw > 0);
    assert.ok(active.joints.some(value => Math.abs(value) > 1e-7));
    assert.equal(active.motors.wingLeft, 0); assert.equal(active.motors.wingRight, 0); assert.equal(active.motors.lift, 0);
    assert.equal(active.displacementM, 0); assert.equal(active.horizontalDisplacementM, 0);
    assert.equal(quiet.peakOutput, 0); assert.equal(quiet.displacementM, 0);
    assert.ok(ablated.spikes > 0); assert.equal(ablated.motorSpikes, 0); assert.equal(ablated.peakOutput, 0); assert.equal(ablated.displacementM, quiet.displacementM);
    assert.deepEqual(ablated.motors, quiet.motors); assert.deepEqual(ablated.joints, quiet.joints); assert.deepEqual(backend.auditWeights(), before);
  } finally { await backend.dispose(); }
});

test('full scientific multisensory drive reaches genuine motor cells and changes body/joints under normal gravity without tuning the source-ID partition', async t => {
  const { graph, sensory, motor } = await assets(), backend = new ScientificBackend(graph, { motorGroups: motor.motorGroups });
  const motorIndices = motor.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
  const control = { gravity: 9.81, levels: Object.fromEntries(SENSORY_MODALITIES.map(name => [name, .8])) };
  await backend.initialize({ seed: 20261021, tickMs: 1 });
  try {
    const before = backend.auditWeights();
    const quiet = await causalTrial(backend, sensory, motorIndices, 'SCIENTIFIC', false, false, control);
    const active = await causalTrial(backend, sensory, motorIndices, 'SCIENTIFIC', true, false, control);
    const ablated = await causalTrial(backend, sensory, motorIndices, 'SCIENTIFIC', true, true, control);
    assert.ok(quiet.joints.every(value => value === 0));
    assert.ok(active.motorSpikes > 0); assert.ok(active.peakOutput > 0); assert.ok(active.horizontalDisplacementM > quiet.horizontalDisplacementM + 1e-6); assert.ok(active.joints.some(value => Math.abs(value) > 1e-7));
    // Gravity/contact settling is passive and must match the no-input control;
    // the no-scripts rule concerns active actuation rather than passive motion.
    assert.ok(ablated.spikes > 0); assert.equal(ablated.motorSpikes, 0); assert.equal(ablated.peakOutput, 0); assert.equal(ablated.horizontalDisplacementM, quiet.horizontalDisplacementM); assert.equal(ablated.displacementM, quiet.displacementM); assert.ok(ablated.joints.every(value => value === 0));
    assert.deepEqual(backend.auditWeights(), before);
    t.diagnostic(JSON.stringify({ mode: 'SCIENTIFIC', normalizedAllSevenModalities: .8, durationNeuralMs: 200, physicsGravityMPerS2: 9.81, quiet, active, ablated, directionalForagingEstablished: false }));
  } finally { await backend.dispose(); }
});
