import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeGraph } from '../src/brain/graph.ts';
import { buildScientificSubgraph } from '../src/brain/subgraph.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, encodeSensoryFrame, projectReceptorProfile } from '../src/mapping/sensory.ts';
import type { SensoryFrame, SensoryLevel } from '../src/mapping/sensory.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const position = { x: 0, y: .00061, z: 0 };
function setup() {
  const world = new WorldPhysics();
  world.spawn({ id: 'observer', position, sex: 'male', birthMode: 'SANDBOX', structureSeed: 20261022 });
  return { world, scent: new ParticleScentField({ turbulenceMPS: 0 }), environment: new WorldSensorEnvironment() };
}
function bilateral(value: SensoryLevel | undefined): { left: number; right: number } {
  assert.equal(typeof value, 'object'); return value as { left: number; right: number };
}
function ids(frame: ReturnType<typeof encodeSensoryFrame>): string[] { return frame.currents.map(current => current.receptorId); }

test('selective zero-hazard food input preserves every original food current and never drives alarm receptors', () => {
  const profile = buildSandboxReceptorProfile(), levels = { olfactory: { left: .32, right: .2 }, mechano: .4 };
  const legacy = encodeSensoryFrame(profile, { tick: 0, levels });
  const selective = encodeSensoryFrame(profile, { tick: 0, levels,
    features: { foodOdor: levels.olfactory, alarmOdor: 0, noxious: 0, warmth: 0, cooling: 0 } });
  assert.deepEqual(selective, legacy);
  const alarmIds = new Set(profile.features.alarmOdor.map(receptor => receptor.id));
  assert.ok(legacy.currents.every(current => !alarmIds.has(current.receptorId)));
  assert.deepEqual(ids(encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: 1 } })), Array.from({ length: 64 }, (_, index) => String(index + 1)));
});

test('food and alarm use disjoint sensory entries and retain antenna laterality without double counting', () => {
  const profile = buildSandboxReceptorProfile();
  const food = encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: 1 }, features: { foodOdor: { left: .3, right: 0 }, alarmOdor: 0 } });
  const alarm = encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: 1 }, features: { foodOdor: 0, alarmOdor: { left: 0, right: .7 } } });
  assert.deepEqual(ids(food), Array.from({ length: 32 }, (_, index) => String(index + 1)));
  assert.deepEqual(ids(alarm), Array.from({ length: 8 }, (_, index) => String(index + 121)));
  assert.ok(alarm.currents.every(current => current.currentNA === .7));
  assert.equal(new Set([...ids(food), ...ids(alarm)]).size, food.currents.length + alarm.currents.length);
});

test('actual food/alarm mass fields transduce independently before encoding at physical antennae', () => {
  const { world, scent, environment } = setup(), profile = buildSandboxReceptorProfile();
  const initial = environment.sample(world, scent, 'observer');
  scent.deposit('alarm', initial.observations.antennae.left, 1e-4);
  const alarm = environment.sample(world, scent, 'observer');
  assert.deepEqual(alarm.features.foodOdor, { left: 0, right: 0 });
  assert.ok(bilateral(alarm.features.alarmOdor).left > 0);
  const encoded = encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: alarm.levels.olfactory! }, features: alarm.features });
  assert.ok(encoded.currents.length > 0);
  assert.ok(encoded.currents.every(current => profile.features.alarmOdor.some(receptor => receptor.id === current.receptorId)));
  scent.deposit('food', initial.observations.antennae.right, 2e-4);
  const combined = environment.sample(world, scent, 'observer');
  assert.deepEqual(combined.features.alarmOdor, alarm.features.alarmOdor);
  assert.ok(bilateral(combined.features.foodOdor).right > 0);
  assert.ok(Math.abs(scent.stats().activeMass - 3e-4) < 1e-15);
});

test('body-weight floor support and substrate vibration have no crush signal, while sided structural injury does', () => {
  const { world, scent, environment } = setup();
  for (let tick = 0; tick < 720; tick++) world.step(1 / 240, {});
  environment.setVibration({ id: 'shaker', position: { x: 0, y: 0, z: 0 }, radius: .002, amplitudeMPS: .01 });
  const resting = environment.sample(world, scent, 'observer');
  assert.ok(resting.observations.contacts.length > 0); assert.ok((resting.levels.mechano as number) > 0);
  assert.deepEqual(resting.features.noxious, { left: 0, right: 0 });
  assert.deepEqual(resting.observations.noxiousForceN, { left: 0, right: 0 });
  world.damage('observer', 'wingLeft', 1e-4);
  const before = world.bodySnapshot('observer'), injured = environment.sample(world, scent, 'observer');
  assert.deepEqual(injured.features.noxious, { left: 1, right: 0 });
  assert.deepEqual(world.bodySnapshot('observer'), before, 'transduction only observes the structural injury');
  const currents = encodeSensoryFrame(buildSandboxReceptorProfile(), { tick: 0, levels: {}, features: { noxious: injured.features.noxious! } });
  assert.deepEqual(ids(currents), ['153', '154', '155', '156']);
});

test('non-alarm presets and custom chemicals retain the disclosed coarse input instead of being silently discarded', () => {
  for (const chemical of ['aggregation', 'male', 'female', 'custom']) {
    const { world, scent, environment } = setup();
    const antenna = environment.sample(world, scent, 'observer').observations.antennae.left;
    scent.deposit(chemical, antenna, 1e-4);
    const sample = environment.sample(world, scent, 'observer');
    assert.ok(bilateral(sample.features.foodOdor).left > 0, `${chemical}: coarse non-alarm input remains available`);
    assert.deepEqual(sample.features.alarmOdor, { left: 0, right: 0 });
  }
});

test('physical thermal features distinguish warming/cooling and encode only their sided synthetic subtype', () => {
  const { world, scent, environment } = setup(), profile = buildSandboxReceptorProfile();
  const antenna = environment.sample(world, scent, 'observer').observations.antennae.left;
  environment.setTemperature({ id: 'thermal', position: antenna, radius: .0002, delta: 6 });
  const warm = environment.sample(world, scent, 'observer');
  assert.deepEqual(warm.features.warmth, { left: .4, right: 0 }); assert.deepEqual(warm.features.cooling, { left: 0, right: 0 });
  assert.deepEqual(ids(encodeSensoryFrame(profile, { tick: 0, levels: { thermo: warm.levels.thermo! }, features: warm.features })), ['185', '186']);
  environment.setTemperature({ id: 'thermal', position: antenna, radius: .0002, delta: -6 });
  const cool = environment.sample(world, scent, 'observer');
  assert.deepEqual(cool.features.warmth, { left: 0, right: 0 }); assert.deepEqual(cool.features.cooling, { left: .4, right: 0 });
  assert.deepEqual(ids(encodeSensoryFrame(profile, { tick: 0, levels: { thermo: cool.levels.thermo! }, features: cool.features })), ['189', '190']);
  assert.equal(encodeSensoryFrame(profile, { tick: 0, levels: { thermo: .4 } }).currents.length, 8, 'legacy scalar thermal experiments remain available');
});

test('missing retained feature populations reject positives without aliases, and zero features clear safely', () => {
  const parent = buildSandboxReceptorProfile(), selected = projectReceptorProfile(parent, parent.features.foodOdor.map(receptor => receptor.id));
  for (const feature of ['alarmOdor', 'noxious', 'warmth', 'cooling'] as const) {
    assert.ok(selected.unavailableFeatures.includes(feature));
    assert.throws(() => encodeSensoryFrame(selected, { tick: 0, levels: {}, features: { [feature]: 1 } }), new RegExp(`unavailable.*${feature}`));
    assert.deepEqual(encodeSensoryFrame(selected, { tick: 0, levels: {}, features: { [feature]: 0 } }).currents, []);
  }
  for (const value of [null, [], { alarmOdor: NaN }, { alarmOdor: { left: 1 } }, { invented: 1 }]) {
    assert.throws(() => encodeSensoryFrame(parent, { tick: 0, levels: {}, features: value } as unknown as SensoryFrame));
  }
});

test('pinned scientific labels supply stress/thermal inputs and a disclosed class-wide mechanosensory injury proxy', async () => {
  const folder = new URL('../public/data/fafb-783/', import.meta.url);
  const [bytes, annotations] = await Promise.all([readFile(new URL('graph.bin', folder)), readFile(new URL('annotations.json', folder), 'utf8')]);
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const source = JSON.parse(annotations), profile = buildAnnotatedReceptorProfile(source, graph, { aversiveRecruitment: false });
  assert.equal(profile.aversiveRecruitment, 'none', 'native-only experiments explicitly disable crossmodal engineering recruitment');
  const columns = new Map<string, number>(source.fields.map((name: string, index: number) => [name, index]));
  const sourceRows = new Map<string, unknown[]>(source.neurons.map((row: unknown[]) => [row[columns.get('rootId')!] as string, row]));
  assert.deepEqual(Object.fromEntries(Object.entries(profile.features).map(([name, receptors]) => [name, receptors.length])),
    { foodOdor: 2214, alarmOdor: 67, noxious: 2255, warmth: 7, cooling: 9 });
  assert.ok(profile.features.alarmOdor.every(receptor => receptor.sourceType === 'ORN_V'));
  assert.ok(profile.features.warmth.every(receptor => receptor.sourceType === 'TRN_VP2'));
  const alarm = encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: 1 }, features: { foodOdor: 0, alarmOdor: .5 } });
  assert.deepEqual(ids(alarm), profile.features.alarmOdor.map(receptor => receptor.id));
  const warm = encodeSensoryFrame(profile, { tick: 0, levels: { thermo: 1 }, features: { warmth: .4, cooling: 0 } });
  assert.deepEqual(ids(warm), profile.features.warmth.map(receptor => receptor.id));
  assert.equal(encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: 1 } }).currents.length, 2281, 'generic scientific modality experiment is unchanged');
  assert.equal(encodeSensoryFrame(profile, { tick: 0, levels: { thermo: 1 } }).currents.length, 29);
  const noxious = profile.features.noxious;
  assert.deepEqual(noxious, profile.populations.mechano, 'whole nonauditory mechanosensory class, not an outcome-selected subset');
  assert.ok(noxious.every(receptor => receptor.cellClass === 'mechanosensory' && receptor.cellSubClass !== 'auditory' && receptor.currentGain === 1));
  for (const receptor of noxious) {
    const row = sourceRows.get(receptor.id)!;
    assert.equal(row[columns.get('superClass')!], 'sensory');
    for (const label of ['cellClass', 'cellSubClass', 'cellType', 'side'] as const) assert.equal(receptor[label === 'side' ? 'sourceSide' : label], row[columns.get(label)!]);
  }
  assert.deepEqual(ids(encodeSensoryFrame(profile, { tick: 0, levels: {}, features: { noxious: 1 } })), noxious.map(receptor => receptor.id));
  assert.equal(encodeSensoryFrame(profile, { tick: 0, levels: { mechano: 1 } }).currents.length, 2255, 'legacy generic mechanosensory experiment is retained');
  assert.deepEqual(encodeSensoryFrame(profile, { tick: 0, levels: { mechano: 1 }, features: { noxious: 0 } }).currents, [], 'physical support/vibration cannot activate injury proxy');
  const leftCrush = encodeSensoryFrame(profile, { tick: 0, levels: { mechano: 1 }, features: { noxious: { left: .75, right: 0 } } });
  assert.deepEqual(ids(leftCrush), noxious.filter(receptor => receptor.side === 'left').map(receptor => receptor.id));
  assert.ok(leftCrush.currents.every(current => current.currentNA === .75));
  assert.deepEqual(encodeSensoryFrame(profile, { tick: 0, levels: {}, features: { noxious: 0 } }).currents, []);
  assert.ok(Object.isFrozen(profile.features)); assert.ok(Object.isFrozen(profile.features.alarmOdor));
  const retained = projectReceptorProfile(profile, buildScientificSubgraph(graph).neuronIds);
  assert.deepEqual(Object.fromEntries(Object.entries(retained.features).map(([name, receptors]) => [name, receptors.length])),
    { foodOdor: 3, alarmOdor: 0, noxious: 105, warmth: 0, cooling: 0 });
  assert.deepEqual(ids(encodeSensoryFrame(retained, { tick: 0, levels: {}, features: { noxious: 1 } })), retained.features.noxious.map(receptor => receptor.id));
  assert.deepEqual(encodeSensoryFrame(retained, { tick: 0, levels: { mechano: 1 }, features: { noxious: 0 } }).currents, []);
  for (const feature of ['alarmOdor', 'warmth', 'cooling'] as const) {
    assert.throws(() => encodeSensoryFrame(retained, { tick: 0, levels: {}, features: { [feature]: 1 } }), new RegExp(`unavailable.*${feature}`));
  }
  const proxy = buildAnnotatedReceptorProfile(source, graph);
  assert.equal(proxy.aversiveRecruitment, 'mechanosensory-max-v1');
  assert.ok(Object.isFrozen(proxy)); assert.equal(buildSandboxReceptorProfile().aversiveRecruitment, 'none');
  assert.deepEqual(proxy.features, profile.features, 'policy preserves native feature counts, IDs, labels and gains');
  for (const feature of ['alarmOdor', 'warmth', 'cooling'] as const) {
    const native = encodeSensoryFrame(profile, { tick: 0, levels: {}, features: { [feature]: { left: .6, right: 0 } } });
    const recruited = encodeSensoryFrame(proxy, { tick: 0, levels: {}, features: { [feature]: { left: .6, right: 0 } } });
    assert.deepEqual(new Set(ids(recruited)), new Set(proxy.receptors.filter(receptor => (receptor.feature === feature || receptor.feature === 'noxious') && receptor.side === 'left').map(receptor => receptor.id)));
    const recruitedById = new Map(recruited.currents.map(current => [current.receptorId, current.currentNA]));
    assert.ok(native.currents.every(current => recruitedById.get(current.receptorId) === current.currentNA), `${feature}: native currents preserved`);
    assert.ok(recruited.currents.length > native.currents.length);
    assert.ok(recruited.currents.every(current => current.currentNA === .6));
  }
  const combined = encodeSensoryFrame(proxy, { tick: 0, levels: { mechano: 1 }, features: { noxious: { left: .3, right: .8 }, alarmOdor: { left: .6, right: .1 }, warmth: { left: .4, right: .2 }, cooling: 0 } });
  const mechanicalIds = new Map(proxy.features.noxious.map(receptor => [receptor.id, receptor.side]));
  const mechanicalCurrents = combined.currents.filter(current => mechanicalIds.has(current.receptorId));
  assert.equal(mechanicalCurrents.length, 2255);
  assert.ok(mechanicalCurrents.every(current => current.currentNA === (mechanicalIds.get(current.receptorId) === 'left' ? .6 : .8)), 'per-side maximum preserves stronger injury and never adds feature currents');
  assert.ok(combined.currents.every(current => current.currentNA <= 1));
  assert.deepEqual(encodeSensoryFrame(proxy, { tick: 0, levels: { mechano: 1 }, features: { noxious: 0, alarmOdor: 0, warmth: 0, cooling: 0 } }).currents, [], 'zero physical hazards keep ordinary support quiet');
  assert.deepEqual(encodeSensoryFrame(proxy, { tick: 0, levels: { mechano: .4 } }), encodeSensoryFrame(profile, { tick: 0, levels: { mechano: .4 } }), 'modality-only legacy experiments do not cross-recruit');
  const retainedProxy = projectReceptorProfile(proxy, retained.graphRootIds);
  assert.equal(retainedProxy.aversiveRecruitment, proxy.aversiveRecruitment);
  for (const feature of ['alarmOdor', 'warmth', 'cooling'] as const) assert.throws(() => encodeSensoryFrame(retainedProxy, { tick: 0, levels: {}, features: { [feature]: 1 } }), new RegExp(`unavailable.*${feature}`), 'missing native populations reject before crossmodal recruitment');
});
