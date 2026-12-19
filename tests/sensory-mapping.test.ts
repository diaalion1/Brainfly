import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { BrainBackend, Stimulus } from '../src/contracts.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges } from '../src/brain/graph.ts';
import { buildScientificSubgraph } from '../src/brain/subgraph.ts';
import { SANDBOX_RANGES } from '../src/brain/sandbox.ts';
import {
  SENSORY_MODALITIES, buildAnnotatedReceptorProfile, buildSandboxReceptorProfile,
  projectReceptorProfile, encodeSensoryFrame, deliverSensoryFrame,
} from '../src/mapping/sensory.ts';
import type { SensoryEncoderOptions, SensoryFrame, SensoryLevel } from '../src/mapping/sensory.ts';

const ID_BASE = 720575940000000001n;
function fixture() {
  const labels = [
    ['sensory', 'olfactory', '', 'ORN_test', 'left'],
    ['sensory', 'visual', '', 'R1-6', 'right'],
    ['sensory', 'gustatory', 'sugar/water', 'LB3', 'center'],
    ['sensory', 'mechanosensory', '', 'JO-E', 'left'],
    ['sensory', 'mechanosensory', 'auditory', 'JO-A', 'left'],
    ['sensory', 'mechanosensory', 'auditory', 'JO-B', 'right'],
    ['sensory', 'hygrosensory', '', 'HRN_test', 'na'],
    ['sensory', 'thermosensory', '', 'TRN_test', 'center'],
    ['sensory', 'unknown_sensory', '', '', ''],
    ['motor', '', '', 'CB_test', 'right'],
    ['descending', '', '', 'DN_test', 'center'],
    ['central', 'olfactory', '', 'central_test', 'left'],
  ];
  const graph = graphFromEdges({ release: 'sensory annotation validation fixture; not FlyWire', scope: 'fixture', neuronCount: labels.length,
    neuronIds: BigUint64Array.from(labels, (_, index) => ID_BASE + BigInt(index)),
    roles: new Uint8Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 2, 0]),
    edges: [{ from: 0, to: 11, sites: 200 }, { from: 11, to: 9, sites: 200 }] });
  const annotations: { schema: number; release: string; fields: string[]; neurons: unknown[][] } = {
    schema: 1, release: 'Development annotation fixture', fields: ['rootId', 'superClass', 'cellClass', 'cellSubClass', 'cellType', 'side'],
    neurons: labels.map((row, index) => [(ID_BASE + BigInt(index)).toString(), ...row]),
  };
  return { graph, annotations };
}
function fixtureProfile() { const { graph, annotations } = fixture(); return buildAnnotatedReceptorProfile(annotations, graph); }

let assetsLoad: ReturnType<typeof loadAssets> | null = null;
async function loadAssets() {
  const folder = new URL('../public/data/fafb-783/', import.meta.url);
  const [bytes, annotationBytes] = await Promise.all([readFile(new URL('graph.bin', folder)), readFile(new URL('annotations.json', folder))]);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  assert.equal(createHash('sha256').update(annotationBytes).digest('hex'), '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37');
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const profile = buildAnnotatedReceptorProfile(JSON.parse(annotationBytes.toString('utf8')), graph);
  return { graph, profile };
}
function assets() { assetsLoad ??= loadAssets(); return assetsLoad; }

test('annotation profiles classify all seven modalities using source labels and retain unassigned afferents', () => {
  const { graph, annotations } = fixture(), profile = buildAnnotatedReceptorProfile(annotations, graph);
  assert.equal(profile.origin, 'annotation'); assert.equal(profile.scope, 'full');
  assert.equal(profile.graphRootIds.length, 12); assert.equal(profile.receptors.length, 9);
  assert.deepEqual(profile.unknownIds, [(ID_BASE + 8n).toString()]);
  assert.deepEqual(profile.unavailableModalities, []);
  assert.deepEqual(profile.populations.auditory.map(receptor => receptor.cellType), ['JO-A', 'JO-B']);
  assert.deepEqual(profile.populations.mechano.map(receptor => receptor.cellType), ['JO-E']);
  const assigned = SENSORY_MODALITIES.flatMap(name => profile.populations[name].map(receptor => receptor.id));
  assert.equal(assigned.length, 8); assert.equal(new Set(assigned).size, 8);
  assert.ok(profile.receptors.every(receptor => graph.roles[Number(BigInt(receptor.id) - ID_BASE)] === 1));
  assert.ok(!profile.receptors.some(receptor => receptor.cellType === 'central_test'));
  // Field positions are declared by the source, never assumed by the parser.
  const order = [5, 4, 3, 2, 1, 0];
  const reordered = { ...annotations, fields: order.map(index => annotations.fields[index]), neurons: annotations.neurons.map(row => order.map(index => row[index])) };
  assert.deepEqual(buildAnnotatedReceptorProfile(reordered, graph), profile);
});

test('annotation and graph identities reject foreign, unsafe, duplicate, reordered and non-afferent mismatches', () => {
  for (const id of [Number(ID_BASE), '01', '0', '-1', '18446744073709551616', 'flywire:1', 'receptor:0']) {
    const { annotations, graph } = fixture(); annotations.neurons[0][0] = id;
    assert.throws(() => buildAnnotatedReceptorProfile(annotations, graph), /exact positive decimal/);
  }
  for (const change of ['foreign', 'duplicate', 'reordered', 'role'] as const) {
    const { annotations, graph } = fixture();
    if (change === 'foreign') annotations.neurons[0][0] = '999';
    if (change === 'duplicate') annotations.neurons[1][0] = annotations.neurons[0][0];
    if (change === 'reordered') [annotations.neurons[0], annotations.neurons[1]] = [annotations.neurons[1], annotations.neurons[0]];
    if (change === 'role') annotations.neurons[9][1] = 'sensory';
    assert.throws(() => buildAnnotatedReceptorProfile(annotations, graph), /align|role/);
  }
  const { annotations, graph } = fixture();
  graph.roles[0] = 3; assert.throws(() => buildAnnotatedReceptorProfile(annotations, graph), /only sensory afferents/);
  graph.roles[0] = 1; graph.neuronIds[1] = graph.neuronIds[0];
  assert.throws(() => buildAnnotatedReceptorProfile(annotations, graph), /Duplicate/);
});

test('profile parser rejects malformed schemas, fields, row lengths and non-string source labels', () => {
  const { annotations, graph } = fixture();
  assert.throws(() => buildAnnotatedReceptorProfile({ ...annotations, schema: 2 }, graph), /schema/);
  assert.throws(() => buildAnnotatedReceptorProfile({ ...annotations, release: '' }, graph), /release/);
  assert.throws(() => buildAnnotatedReceptorProfile({ ...annotations, fields: ['rootId', 'rootId'] }, graph), /duplicate/);
  assert.throws(() => buildAnnotatedReceptorProfile({ ...annotations, fields: annotations.fields.slice(1) }, graph), /Missing/);
  assert.throws(() => buildAnnotatedReceptorProfile({ ...annotations, neurons: annotations.neurons.slice(1) }, graph), /lengths/);
  annotations.neurons[0].pop(); assert.throws(() => buildAnnotatedReceptorProfile(annotations, graph), /row length/);
  const other = fixture(); other.annotations.neurons[0][2] = null;
  assert.throws(() => buildAnnotatedReceptorProfile(other.annotations, other.graph), /must be a string/);
  assert.throws(() => buildAnnotatedReceptorProfile(other.annotations, { ...other.graph, roles: new Uint8Array(1) }), /lengths/);
});

test('profile metadata is deeply immutable and insulated from caller annotation/ID mutations', () => {
  const { annotations, graph } = fixture(), profile = buildAnnotatedReceptorProfile(annotations, graph);
  const original = profile.receptors[0].id;
  annotations.neurons[0][0] = '999'; annotations.neurons[0][2] = 'visual'; annotations.fields[0] = 'changed'; graph.neuronIds[0] = 999n;
  assert.equal(profile.receptors[0].id, original); assert.equal(profile.receptors[0].modality, 'olfactory');
  for (const value of [profile, profile.graphRootIds, profile.receptors, profile.receptors[0], profile.populations, profile.populations.olfactory, profile.unknownIds, profile.unavailableModalities, profile.assumptions]) assert.ok(Object.isFrozen(value));
  assert.throws(() => { (profile.receptors as unknown[]).push(null); }, TypeError);
  assert.throws(() => { (profile.receptors[0] as { modality: string }).modality = 'visual'; }, TypeError);
  assert.match(profile.assumptions.join(' '), /not measured receptor tuning/);
});

test('SANDBOX exposes 192 receptors with preserved food pools and separately disclosed alarm/noxious/thermal inputs', () => {
  const profile = buildSandboxReceptorProfile();
  assert.equal(profile.origin, 'synthetic'); assert.equal(profile.graphRootIds.length, 4096); assert.equal(profile.receptors.length, 192);
  assert.deepEqual(profile.unknownIds, []); assert.deepEqual(profile.unavailableModalities, []);
  assert.match(profile.assumptions.join(' '), /synthetic receptors|engineering circuit/);
  for (const name of SENSORY_MODALITIES) {
    const [start, end] = SANDBOX_RANGES[name];
    const expected = Array.from({ length: end - start }, (_, index) => String(start + index + 1));
    if (name === 'olfactory') expected.push(...Array.from({ length: 16 }, (_, index) => String(113 + index)));
    assert.deepEqual(profile.populations[name].map(receptor => receptor.id), expected);
    if (name === 'olfactory') assert.deepEqual(profile.populations[name].map(receptor => receptor.side), [...Array(32).fill('left'), ...Array(32).fill('right'), ...Array(8).fill('left'), ...Array(8).fill('right')]);
    else if (name !== 'mechano' && name !== 'thermo') assert.ok(profile.populations[name].every(receptor => receptor.side === 'unknown'));
  }
  assert.deepEqual(Object.fromEntries(Object.entries(profile.features).map(([name, cells]) => [name, cells.length])), { foodOdor: 64, alarmOdor: 16, noxious: 8, warmth: 4, cooling: 4 });
});

test('exact-ID selection retains source labels in selected graph order and rejects unknown/duplicate/unsafe IDs', () => {
  const profile = fixtureProfile(), ids = [profile.graphRootIds[5], profile.graphRootIds[9], profile.graphRootIds[0], profile.graphRootIds[8]];
  const selected = projectReceptorProfile(profile, ids);
  ids[0] = '999';
  assert.equal(selected.scope, 'selection');
  assert.deepEqual(selected.receptors.map(receptor => receptor.id), [(ID_BASE + 5n).toString(), ID_BASE.toString(), (ID_BASE + 8n).toString()]);
  assert.deepEqual(selected.populations.auditory.map(receptor => receptor.cellType), ['JO-B']);
  assert.equal(selected.receptors.length, 3, 'a retained motor remains a graph member, never a receptor');
  assert.ok(selected.unavailableModalities.includes('thermo')); assert.ok(Object.isFrozen(selected.graphRootIds));
  assert.throws(() => projectReceptorProfile(profile, [profile.graphRootIds[0], profile.graphRootIds[0]]), /Duplicate/);
  assert.throws(() => projectReceptorProfile(profile, ['999']), /absent/);
  assert.throws(() => projectReceptorProfile(profile, [Number(ID_BASE)] as unknown as string[]), /exact positive decimal/);
  assert.deepEqual(projectReceptorProfile(profile, []).unavailableModalities, SENSORY_MODALITIES);
  assert.throws(() => encodeSensoryFrame(selected, { tick: 0, levels: { thermo: 1 } }), /unavailable.*thermo/);
  assert.deepEqual(encodeSensoryFrame(selected, { tick: 0, levels: { thermo: 0 } }).currents, []);
});

test('encoder targets distinct receptor classes, averages bilateral center/unknown inputs and clears absent modalities', () => {
  const profile = fixtureProfile();
  const auditory = encodeSensoryFrame(profile, { tick: 7, levels: { auditory: { left: 1, right: 0 } } }, { maxCurrentNA: .4 });
  assert.deepEqual(auditory, { tick: 7, currents: [{ receptorId: (ID_BASE + 4n).toString(), currentNA: .4 }] });
  const central = encodeSensoryFrame(profile, { tick: 8, levels: { gustatory: { left: .2, right: .6 }, hygro: { left: 0, right: .8 } } });
  assert.deepEqual(central.currents.map(current => current.receptorId), [(ID_BASE + 2n).toString(), (ID_BASE + 6n).toString()]);
  assert.ok(central.currents.every(current => Math.abs(current.currentNA - .4) < 1e-12));
  const combined = encodeSensoryFrame(profile, { tick: 9, levels: Object.fromEntries(SENSORY_MODALITIES.map(name => [name, .5])) });
  assert.equal(combined.currents.length, 8); assert.equal(new Set(combined.currents.map(current => current.receptorId)).size, 8);
  assert.ok(!combined.currents.some(current => profile.unknownIds.includes(current.receptorId)));
  assert.deepEqual(encodeSensoryFrame(profile, { tick: 10, levels: {} }), { tick: 10, currents: [] });
  assert.deepEqual(encodeSensoryFrame(profile, { tick: 10, levels: { olfactory: 0 } }).currents, []);
  assert.deepEqual(encodeSensoryFrame(profile, { tick: 10, levels: { olfactory: 1 } }, { maxCurrentNA: 0 }).currents, []);
  assert.ok(Object.isFrozen(auditory)); assert.ok(Object.isFrozen(auditory.currents)); assert.ok(Object.isFrozen(auditory.currents[0]));
  const synthetic = buildSandboxReceptorProfile();
  assert.ok(encodeSensoryFrame(synthetic, { tick: 0, levels: { visual: { left: 1, right: 0 } } }).currents.every(current => current.currentNA === .5));
});

test('invalid modality names, bilateral values, current gains and unsafe ticks fail before delivery', async () => {
  const profile = fixtureProfile(); let calls = 0;
  const receiver = { async stimulate(_stimulus: Stimulus) { calls++; } };
  for (const tick of [-1, .5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1']) {
    await assert.rejects(deliverSensoryFrame(receiver, profile, { tick: tick as number, levels: {} }), /tick/);
  }
  for (const levels of [{ olifactory: 1 }, { receptorId: ID_BASE.toString() }, [], null, new Date(), Object.create({ olfactory: 1 })]) {
    await assert.rejects(deliverSensoryFrame(receiver, profile, { tick: 0, levels } as SensoryFrame), /modality|ordinary object/);
  }
  for (const value of [-.1, 1.1, NaN, Infinity, null, [], { left: 1 }, { right: 1 }, { left: '1', right: 0 }, { left: 1, right: NaN }, { left: 0, right: -.1 }, { left: 0, right: 0, center: 1 }]) {
    await assert.rejects(deliverSensoryFrame(receiver, profile, { tick: 0, levels: { auditory: value as SensoryLevel } }));
  }
  for (const maxCurrentNA of [-1, 101, NaN, Infinity]) await assert.rejects(deliverSensoryFrame(receiver, profile, { tick: 0, levels: { olfactory: 1 } }, { maxCurrentNA }));
  for (const options of [null, [], new Date(), { maxCurrentNA: null }, { maxCurrentNA: undefined }, { maxCurrentNA: '1' }, { maxCurrentNA: 1, arbitrary: 1 }, Object.create({ maxCurrentNA: 1 })]) {
    await assert.rejects(deliverSensoryFrame(receiver, profile, { tick: 0, levels: { olfactory: 1 } }, options as SensoryEncoderOptions));
  }
  assert.equal(calls, 0);
  assert.equal(encodeSensoryFrame(profile, { tick: Number.MAX_SAFE_INTEGER, levels: {} }).tick, Number.MAX_SAFE_INTEGER);
});

test('delivery uses only the shared stimulate method, forwards clears and preserves backend rejection', async () => {
  const profile = fixtureProfile(), captured: Stimulus[] = [];
  const receiver = { async stimulate(stimulus: Stimulus) { captured.push(stimulus); } };
  const result = await deliverSensoryFrame(receiver, profile, { tick: 0, levels: { auditory: .25 } });
  await deliverSensoryFrame(receiver, profile, { tick: 1, levels: {} });
  assert.equal(captured[0], result); assert.equal(captured[0].currents.length, 2); assert.deepEqual(captured[1], { tick: 1, currents: [] });
  const unavailable = new Error('backend unavailable');
  await assert.rejects(deliverSensoryFrame({ async stimulate() { throw unavailable; } }, profile, { tick: 0, levels: {} }), error => error === unavailable);
});

test('pinned full FAFB sensory inventory is exhaustive, disjoint and preserves published auditory/unknown classes', async () => {
  const { graph, profile } = await assets();
  assert.equal(profile.graphRootIds.length, 139255); assert.equal(profile.receptors.length, 16903); assert.equal(profile.unknownIds.length, 137);
  assert.deepEqual(Object.fromEntries(SENSORY_MODALITIES.map(name => [name, profile.populations[name].length])), {
    olfactory: 2281, visual: 11391, gustatory: 343, mechano: 2255, auditory: 393, hygro: 74, thermo: 29,
  });
  assert.deepEqual(profile.unavailableModalities, []);
  assert.equal(profile.populations.auditory.filter(receptor => receptor.cellType === 'JO-A').length, 94);
  assert.equal(profile.populations.auditory.filter(receptor => receptor.cellType === 'JO-B').length, 299);
  assert.ok(profile.populations.mechano.some(receptor => receptor.cellType === 'JO-E'));
  const index = new Map(profile.graphRootIds.map((id, offset) => [id, offset])), assigned = new Set<string>();
  for (const receptor of profile.receptors) {
    assert.equal(graph.roles[index.get(receptor.id)!], 1); assert.ok(!assigned.has(receptor.id)); assigned.add(receptor.id);
  }
  assert.equal(assigned.size, graph.roles.reduce((count, role) => count + Number(role === 1), 0));
  assert.equal(profile.receptors.filter(receptor => receptor.cellClass === 'unknown_sensory').length, 135);
  assert.equal(profile.receptors.filter(receptor => receptor.cellClass === '').length, 2);
});

test('actual scientific subgraph retains exact source afferents and explicitly lacks thermal receptors', async () => {
  const { graph, profile } = await assets(), subgraph = buildScientificSubgraph(graph), selected = projectReceptorProfile(profile, subgraph.neuronIds);
  assert.equal(selected.graphRootIds.length, 4096); assert.equal(selected.receptors.length, 187); assert.equal(selected.unknownIds.length, 57);
  assert.deepEqual(Object.fromEntries(SENSORY_MODALITIES.map(name => [name, selected.populations[name].length])), {
    olfactory: 3, visual: 8, gustatory: 11, mechano: 105, auditory: 2, hygro: 1, thermo: 0,
  });
  assert.deepEqual(selected.unavailableModalities, ['thermo']);
  assert.throws(() => encodeSensoryFrame(selected, { tick: 0, levels: { thermo: { left: 0, right: 1 } } }), /unavailable.*thermo/);
  const sourceReceptors = new Map(profile.receptors.map(receptor => [receptor.id, receptor]));
  for (const receptor of selected.receptors) assert.deepEqual(receptor, sourceReceptors.get(receptor.id));
  const stimulus = encodeSensoryFrame(selected, { tick: 0, levels: { olfactory: 1 } });
  assert.equal(stimulus.currents.length, 3); assert.ok(stimulus.currents.every(current => selected.populations.olfactory.some(receptor => receptor.id === current.receptorId)));
});

for (const implementation of ['SANDBOX', 'SCIENTIFIC'] as const) test(`shared sensory delivery changes seven distinct receptor populations and propagates in real ${implementation}`, async () => {
  const full = implementation === 'SCIENTIFIC' ? await assets() : null;
  const backend = full ? new ScientificBackend(full.graph) : new SandboxBackend();
  const profile = full?.profile ?? buildSandboxReceptorProfile(), brain: BrainBackend = backend;
  await brain.initialize({ seed: 20261021, tickMs: 1 });
  try {
    assert.equal((await brain.step(1)).spikes, 0);
    for (let index = 0; index < SENSORY_MODALITIES.length; index++) {
      await brain.resetToBaseline();
      const name = SENSORY_MODALITIES[index], otherName = SENSORY_MODALITIES[(index + 1) % SENSORY_MODALITIES.length];
      const receptor = profile.populations[name][0], other = profile.populations[otherName][0];
      await deliverSensoryFrame(brain, profile, { tick: backend.describeDiagnostics().tick, levels: { [name]: 1 } });
      assert.equal((await brain.step(1)).spikes, 0, 'first tick depolarizes receptors before any synaptic propagation');
      const active = await brain.inspect(receptor.id), inactive = await brain.inspect(other.id);
      assert.ok(active.membraneMV > -52, `${name} receptor receives its own input`); assert.equal(inactive.membraneMV, -52, `${otherName} has no direct current`);
      if (profile.unknownIds.length) assert.equal((await brain.inspect(profile.unknownIds[0])).membraneMV, -52);
      await deliverSensoryFrame(brain, profile, { tick: backend.describeDiagnostics().tick, levels: {} });
      await brain.step(1);
      assert.ok((await brain.inspect(receptor.id)).membraneMV < active.membraneMV, 'empty snapshot removes the held current');
    }
    await brain.resetToBaseline();
    await deliverSensoryFrame(brain, profile, { tick: backend.describeDiagnostics().tick, levels: { olfactory: .8 } });
    const result = await brain.step(100), counters = backend.readSpikeCounts(), receptorIds = new Set(profile.receptors.map(receptor => receptor.id));
    let downstreamSpikes = 0;
    for (let index = 0; index < counters.counts.length; index++) if (!receptorIds.has(counters.neuronIds[index].toString())) downstreamSpikes += counters.counts[index];
    assert.ok(result.spikes > 0); assert.ok(downstreamSpikes > 0, 'source connectivity propagates sensory activity into non-afferent cells');
    const motors = await brain.readMotor();
    if (full) assert.ok(Object.values(motors).every(value => value === 0), 'scientific effector mapping is still unavailable; no proxy is fabricated');
    else assert.ok(Object.values(motors).some(value => Math.abs(value) > 0), 'existing synthetic motor circuitry responds without a behavior rule');
    await brain.resetToBaseline(); assert.equal((await brain.step(20)).spikes, 0, 'reset clears all delivered sensory input');
  } finally { await brain.dispose(); }
});
