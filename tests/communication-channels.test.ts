import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DynamicCommunicationField } from '../src/communication/channels.ts';
import { CommunicationStudy } from '../src/communication/study.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, encodeSensoryFrame } from '../src/mapping/sensory.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

function setup() {
  const world = new WorldPhysics({ gravity: 0 }), scent = new ParticleScentField({ turbulenceMPS: 0 }), environment = new WorldSensorEnvironment({ ambientLight: 0 });
  world.spawn({ id: 'a', sex: 'male', birthMode: 'SANDBOX', structureSeed: 1, position: { x: 0, y: .001, z: 0 } });
  world.spawn({ id: 'b', sex: 'female', birthMode: 'SANDBOX', structureSeed: 2, position: { x: .003, y: .001, z: 0 } });
  const field = new DynamicCommunicationField();
  const sample = () => field.sample(world, 'a', environment.sample(world, scent, 'a'));
  return { world, scent, environment, field, sample };
}
const close = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) <= 1e-12, `${actual} != ${expected}`);

test('dynamic sources are silent with zero actual motors, are deterministic in neural time, and never mutate samples or bodies', () => {
  const { world, scent, field, environment, sample } = setup();
  for (let tick = 0; tick < 20; tick++) { field.advance(tick / 1000, .001, world, scent); assert.ok(field.emissions().every(value => value.wingEnvelope === 0 && value.sine === 0 && value.pulse === 0 && value.flash === 0 && value.chemicalRate === 0)); }
  const base = environment.sample(world, scent, 'a'), before = structuredClone({ bodies: world.bodies(), base, scent: scent.snapshot() });
  const received = field.sample(world, 'a', base);
  assert.deepEqual({ bodies: world.bodies(), base, scent: scent.snapshot() }, before);
  assert.deepEqual(received.observations.communication.deliveries, []); assert.equal(scent.sources().length, 0);
  assert.deepEqual(sample(), received); assert.ok(Object.isFrozen(received.observations.communication));
  assert.throws(() => field.advance(0, .001, world, scent), /Reset/); field.reset(scent); field.advance(0, .001, world, scent);
});

test('actual bilateral wing amplitudes gate varying sine, pulse, reflectance, airflow and mass source rates', () => {
  const { world, scent, field, sample } = setup();
  world.apply('b', { ...ZERO_MOTORS, wingLeft: 1, wingRight: .5, reproductive: .6 }, .001);
  const emissions = [], receptions = [];
  for (let tick = 0; tick < 160; tick++) { field.advance(tick / 1000, .001, world, scent); emissions.push(field.emissions().find(value => value.sender === 'b')!); receptions.push(sample()); }
  assert.ok(emissions.some(value => value.sine > 0) && emissions.some(value => value.sine < 0));
  assert.ok(emissions.some(value => value.pulse > 0) && emissions.some(value => value.pulse < 0));
  assert.ok(emissions.some(value => value.pulseGate === 0 && value.pulse === 0));
  assert.ok(emissions.some(value => value.flash > 0) && emissions.some(value => value.flash === 0));
  assert.ok(receptions.some(value => value.observations.communication.flashes.left > 0));
  assert.ok(receptions.some(value => value.observations.communication.deliveries.some(delivery => delivery.channel === 'airflow' && delivery.value > 0 && /sensory receptors/.test(delivery.detail))));
  close(emissions[0]!.chemicalRate, .048); assert.equal(scent.sources().find(source => source.id === 'communication:b')!.chemical, 'female');
  world.apply('b', ZERO_MOTORS, .001); field.advance(.16, .001, world, scent);
  assert.equal(field.emissions().find(value => value.sender === 'b')!.carrier, 0); assert.equal(sample().observations.communication.deliveries.length, 0); assert.equal(scent.sources().length, 0);
});

test('receiver antenna and head injuries attenuate delivered currents once; destroyed sender wings suppress every wing channel', () => {
  const { world, scent, field, sample } = setup(); world.apply('b', { ...ZERO_MOTORS, wingLeft: 1, wingRight: 1 }, .001); field.advance(.004, .001, world, scent);
  const before = sample(), initial = before.levels.auditory as { left: number; right: number }; assert.ok(initial.left > 0 && initial.right > 0);
  world.damage('a', 'antennaLeft', .00005); const half = sample().levels.auditory as { left: number; right: number }; close(half.left, initial.left * .5); close(half.right, initial.right);
  world.damage('a', 'head', .00005); const head = sample().levels.auditory as { left: number; right: number }; close(head.left, initial.left * .25); close(head.right, initial.right * .5);
  world.damage('b', 'wingLeft', .0001); world.damage('b', 'wingRight', .0001); field.advance(.005, .001, world, scent);
  assert.equal(field.emissions().find(value => value.sender === 'b')!.wingEnvelope, 0); assert.deepEqual(sample().observations.communication.deliveries, []);
});

test('actual object occlusion blocks visual flashes and near-field airflow without substituting visibility for an emitted flash', () => {
  const { world, scent, field, sample } = setup(); world.apply('b', { ...ZERO_MOTORS, wingLeft: 1, wingRight: 1 }, .001);
  let flashTime = 0;
  for (let tick = 0; tick < 80; tick++) { field.advance(tick / 1000, .001, world, scent); if (sample().observations.communication.flashes.left > 0) { flashTime = tick / 1000; break; } }
  const visible = sample(); assert.ok(visible.observations.communication.flashes.left > 0);
  world.addObject({ id: 'screen', position: { x: .0017, y: .001, z: 0 }, halfExtents: { x: .00008, y: .002, z: .003 }, massKg: 0 });
  const blocked = sample(); assert.equal(blocked.observations.communication.flashes.left, 0); assert.equal(blocked.observations.communication.flashes.right, 0);
  assert.equal(blocked.observations.communication.airflow.left, 0); assert.ok(flashTime >= 0);
  assert.ok(blocked.observations.communication.deliveries.every(value => value.channel !== 'visual' && value.channel !== 'airflow'));
});

test('motor-gated pheromone source emits actual field mass and logs measured concentration with unknown parcel origin', () => {
  const { world, scent, field, environment } = setup(), study = new CommunicationStudy();
  world.apply('b', { ...ZERO_MOTORS, reproductive: 1 }, .001);
  for (let tick = 1; tick <= 100; tick++) { field.advance(tick / 1000, .001, world, scent); scent.step(.001, { x: -.01, y: 0, z: 0 }); }
  assert.ok(scent.stats().emittedMass > 0); assert.ok(scent.particles().every(value => value.chemical === 'female'));
  // Transport remains the sole chemical sensor: a deliberately deposited source parcel resolves the receiver geometry.
  scent.deposit('female', environment.sample(world, scent, 'a').observations.antennae.left, .0001);
  const received = field.sample(world, 'a', environment.sample(world, scent, 'a'));
  study.capture(100, world, scent, new Map([['a', received]]), 'SANDBOX');
  const chemical = study.records().find(value => value.channel === 'chemical')!; assert.ok(chemical.rawValue > 0); assert.equal(chemical.sender, null); assert.deepEqual(chemical.candidateSenders, ['b']); assert.match(chemical.detail, /motor-gated emitters/);
  assert.ok(!study.records().some(value => value.channel === 'visual' || value.channel === 'acoustic'), 'reproductive output alone never invents wing activity');
  world.remove('b'); field.advance(.101, .001, world, scent); assert.equal(scent.sources().length, 0); assert.equal(field.emissions().length, 1);
});

test('study preserves signed received carrier and source samples, reports aliasing and bounds emission memory with exact drops', () => {
  const { world, scent, field, sample } = setup(), study = new CommunicationStudy(); world.apply('b', { ...ZERO_MOTORS, wingLeft: 1, wingRight: .5 }, .001);
  for (let tick = 0; tick < 1030; tick++) { field.advance(tick / 1000, .001, world, scent); const received = sample(); study.capture(tick, world, scent, new Map([['a', received]]), 'SANDBOX'); const latest = study.samples('a').at(-1)!; close(latest.receivedCarrier!, (received.observations.communication.carrier.left + received.observations.communication.carrier.right) / 2); }
  assert.equal(study.transmissions().length, 2048); assert.equal(study.transmissionStats().dropped, 12); assert.ok(Object.isFrozen(study.transmissions()[0]));
  assert.ok(study.samples('a').some(value => value.receivedCarrier! < 0)); assert.match(study.carrierSpectrum('a')!.label, /Sampling resolves/);
  assert.ok(study.records().some(value => value.channel === 'acoustic' && value.rawValue < 0));
  study.segment(0, 'coarse sampling', 'SCIENTIFIC'); field.reset(scent);
  for (let tick = 0; tick < 8; tick++) { field.advance(tick * .032, .001, world, scent); study.capture(tick * 32, world, scent, new Map([['a', sample()]]), 'SCIENTIFIC'); }
  assert.match(study.carrierSpectrum('a')!.label, /Under-sampled/); assert.match(study.carrierSpectrum('a')!.label, /Nyquist 15.6 Hz/);
  assert.deepEqual(study.samples('a').map(value => value.tick), [0, 32, 64, 96, 128, 160, 192, 224]);
});

test('spatial hash finds boundary-near emitters and excludes remote candidates while exact support rejects out-of-range signals', () => {
  const { world, scent, environment } = setup();
  for (let index = 0; index < 12; index++) world.spawn({ id: `far:${index}`, sex: 'male', birthMode: 'SANDBOX', structureSeed: index, position: { x: .008, y: .001, z: .006 + index * .0001 } });
  world.apply('b', { ...ZERO_MOTORS, wingLeft: 1, wingRight: 1 }, .001);
  const field = new DynamicCommunicationField({ acousticRadiusM: .003, airflowRadiusM: .003, flashRadiusM: .003 }); field.advance(.004, .001, world, scent);
  const received = field.sample(world, 'a', environment.sample(world, scent, 'a'));
  assert.ok(received.observations.communication.deliveries.some(value => value.sender === 'b'));
  assert.ok(received.observations.communication.deliveries.every(value => value.sender === 'b'));
  assert.equal(field.spatialStats().indexedSenders, 14); assert.ok(field.spatialStats().lastCandidateCount < 13);
});

for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) test(`${mode}: dynamic airflow/song delivers actual source receptor currents and spikes without graph/weight changes; disabled input stays silent`, async () => {
  const { world, scent, field, sample } = setup(); world.apply('b', { ...ZERO_MOTORS, wingLeft: 1, wingRight: 1 }, .001); field.advance(.004, .001, world, scent);
  let graph = null, annotations = null;
  if (mode === 'SCIENTIFIC') {
    const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)); graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    annotations = JSON.parse(await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url), 'utf8'));
  }
  const profile = graph ? buildAnnotatedReceptorProfile(annotations, graph) : buildSandboxReceptorProfile(), backend = graph ? new ScientificBackend(graph) : new SandboxBackend();
  await backend.initialize({ seed: 20261021, tickMs: 1 });
  try {
    const baseline = backend.auditWeights(), received = sample(), frame = encodeSensoryFrame(profile, { tick: 0, levels: { auditory: received.levels.auditory } });
    assert.ok(frame.currents.length > 0); const auditoryIds = new Set(profile.populations.auditory.map(value => value.id)); assert.ok(frame.currents.every(value => auditoryIds.has(value.receptorId)));
    assert.deepEqual(encodeSensoryFrame(profile, { tick: 0, levels: {} }).currents, []);
    await backend.stimulate({ tick: 0, currents: [] }); const disabled = await backend.step(32); assert.equal(disabled.spikes, 0);
    await backend.resetToBaseline(); await backend.stimulate({ ...frame, tick: backend.describeDiagnostics().tick }); const active = await backend.step(32); assert.ok(active.spikes > 0);
    assert.deepEqual(backend.auditWeights(), baseline); assert.equal(backend.descriptor().mode, mode);
  } finally { await backend.dispose(); }
});
