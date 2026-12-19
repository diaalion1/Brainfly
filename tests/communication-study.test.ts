import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MotorChannels } from '../src/contracts.ts';
import { CommunicationStudy, wilson95 } from '../src/communication/study.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const mode = 'SANDBOX — reduced circuit';
const motors = (patch: Partial<MotorChannels>): MotorChannels => ({ ...ZERO_MOTORS, ...patch });
const close = (actual: number, expected: number, epsilon = 1e-12): void => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
function setup() {
  const world = new WorldPhysics({ gravity: 0 }), scent = new ParticleScentField({ turbulenceMPS: 0 }), environment = new WorldSensorEnvironment({ ambientLight: 1 });
  world.spawn({ id: 'a', sex: 'male', birthMode: 'SANDBOX', structureSeed: 1, position: { x: 0, y: .001, z: 0 } });
  world.spawn({ id: 'b', sex: 'female', birthMode: 'SANDBOX', structureSeed: 2, position: { x: .003, y: .001, z: 0 } });
  world.apply('b', motors({ wingLeft: .8, wingRight: .4 }), .001);
  const sample = () => new Map(world.bodies().map(body => [body.fly.id, environment.sample(world, scent, body.fly.id)]));
  return { world, scent, environment, sample };
}

test('study logs source-resolved actual acoustic envelopes and ray visibility without mutating world or source state', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy(), samples = sample();
  const before = structuredClone({ bodies: world.bodies(), scent: scent.snapshot() }); study.capture(7, world, scent, samples, mode);
  assert.deepEqual({ bodies: world.bodies(), scent: scent.snapshot() }, before);
  const records = study.records(); assert.ok(records.length > 0); assert.ok(records.every(record => record.sender !== record.recipient));
  const acoustic = records.find(record => record.channel === 'acoustic' && record.recipient === 'a')!;
  assert.equal(acoustic.sender, 'b'); assert.equal(acoustic.tick, 7); assert.equal(acoustic.mode, mode);
  const observation = samples.get('a')!.observations.acousticWingActivity;
  close(acoustic.rawValue, (observation.left + observation.right) / 2);
  const auditory = samples.get('a')!.levels.auditory as { left: number; right: number };
  close(acoustic.value, (auditory.left + auditory.right) / 2);
  const visual = records.find(record => record.channel === 'visual' && record.recipient === 'a')!;
  assert.equal(visual.sender, 'b'); assert.ok(visual.rawValue > 0);
  close(visual.value, samples.get('a')!.observations.courtshipPartners.find(partner => partner.id === 'b')!.visual);
  assert.ok(records.find(record => record.channel === 'airflow')!.detail.includes('no receptor mapping yet'));
  assert.deepEqual(study.study(), { status: 'ready', label: 'Statistical inference', hypotheses: [] });
});

test('chemical concentrations retain untracked source identity even when exactly one or several flies are painted', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  scent.paint('b', 'female', .5); scent.deposit('female', { x: .00109, y: .00113, z: 0 }, 1e-4);
  let samples = sample(); study.capture(1, world, scent, samples, mode);
  let record = study.records().find(value => value.channel === 'chemical' && value.recipient === 'a')!;
  assert.equal(record.sender, null); assert.deepEqual(record.candidateSenders, ['b']); assert.ok(record.detail.includes('candidates only'));
  const concentrations = samples.get('a')!.observations.olfactoryConcentrations;
  close(record.rawValue, ((concentrations.left.female ?? 0) + (concentrations.right.female ?? 0)) / 2);
  scent.paint('a', 'female', .5); samples = sample(); study.capture(2, world, scent, samples, mode);
  record = study.records().filter(value => value.channel === 'chemical' && value.recipient === 'a').at(-1)!;
  assert.equal(record.sender, null); assert.deepEqual(record.candidateSenders, ['a', 'b'], 'self paint remains an ambiguous possible field contributor, never a sender link');
  assert.ok(Object.isFrozen(record.candidateSenders)); assert.ok(Object.isFrozen(record)); assert.ok(Object.isFrozen(study.records()));
  assert.throws(() => { (record.candidateSenders as string[]).push('fiction'); }, TypeError);
});

test('zero or fully damaged wings produce no acoustic or airflow exchange and self-wing activity is excluded', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy(); world.apply('b', ZERO_MOTORS, .001);
  study.capture(1, world, scent, sample(), mode);
  assert.ok(study.records().every(record => !['acoustic', 'airflow'].includes(record.channel)));
  world.apply('a', motors({ wingLeft: 1, wingRight: 1 }), .001); world.remove('b');
  study.capture(2, world, scent, sample(), mode);
  assert.ok(study.records().every(record => !['acoustic', 'airflow'].includes(record.channel)));
  const damaged = setup(), disabled = new CommunicationStudy(); damaged.world.damage('b', 'wingLeft', 1e-4); damaged.world.damage('b', 'wingRight', 1e-4);
  disabled.capture(1, damaged.world, damaged.scent, damaged.sample(), mode);
  assert.ok(disabled.records().every(record => !['acoustic', 'airflow'].includes(record.channel)));
});

test('acoustic source attribution falls back to the actual aggregate sample if current motor/geometry does not reconstruct it', () => {
  const { world, scent, sample } = setup(), samples = sample(), study = new CommunicationStudy();
  world.apply('b', ZERO_MOTORS, .001); study.capture(1, world, scent, samples, mode);
  const records = study.records().filter(record => record.channel === 'acoustic');
  assert.equal(records.length, 1); assert.equal(records[0]!.sender, null); assert.ok(records[0]!.rawValue > 0);
  assert.match(records[0]!.detail, /sender unavailable/);
});

test('capture uses only submitted neural sample boundaries and never duplicates a tick or fills a batch with fabricated samples', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  study.capture(0, world, scent, sample(), mode); const first = study.stats().total;
  study.capture(0, world, scent, sample(), mode); assert.equal(study.stats().total, first);
  study.capture(100, world, scent, sample(), mode); assert.equal(study.stats().total, 2 * first);
  assert.deepEqual([...new Set(study.records().map(record => record.tick))], [0, 100]); assert.equal(study.envelopeSpectrum('a'), null);
  assert.throws(() => study.capture(99, world, scent, sample(), mode), /Segment/);
});

test('bounded RAM exchange history counts exact drops and returns independent frozen snapshots', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy({ capacity: 5 }), samples = sample();
  for (let tick = 0; tick < 10; tick++) study.capture(tick, world, scent, samples, mode);
  assert.equal(study.records().length, 5); assert.equal(study.stats().dropped, study.stats().total - 5);
  const snapshot = study.records(); study.capture(10, world, scent, samples, mode);
  assert.notEqual(snapshot, study.records()); assert.ok(snapshot.at(-1)!.tick < study.records().at(-1)!.tick);
  assert.throws(() => new CommunicationStudy({ capacity: 2049 }), /capacity/);
  assert.throws(() => new CommunicationStudy({ acousticRadiusM: 0 }), /radius/);
  assert.throws(() => study.envelopeSpectrum('a', 1000), /samples/);
});

test('mode switches and explicit resets segment analysis without erasing prior logs or translating their modes', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  for (let tick = 0; tick < 8; tick++) study.capture(tick, world, scent, sample(), mode);
  assert.ok(study.envelopeSpectrum('a')); const previous = study.records().length;
  const scientific = 'SCIENTIFIC (subgraph) — assumptions active'; study.capture(8, world, scent, sample(), scientific);
  assert.equal(study.envelopeSpectrum('a'), null); assert.equal(study.segments()[0]!.reason, 'mode-changed');
  assert.equal(study.records()[0]!.mode, mode); assert.equal(study.records().at(-1)!.mode, scientific); assert.ok(study.records().length > previous);
  study.segment(0, 'memory-reset', scientific); assert.equal(study.associations().length, 0);
  study.capture(0, world, scent, sample(), scientific); assert.equal(study.records().at(-1)!.segment, 2);
  assert.ok(Object.isFrozen(study.segments()[0])); assert.throws(() => study.segment(0, '', mode), /reason/);
});

test('envelope spectrum uses actual uniform neural-time samples including zeros, and never reconstructs pulse song', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy({ tickMs: 1, includeAirflow: false });
  for (let tick = 0; tick < 16; tick++) {
    world.apply('b', motors({ wingLeft: tick % 2 === 0 ? 1 : 0, wingRight: tick % 2 === 0 ? 1 : 0 }), .001);
    study.capture(tick * 10, world, scent, sample(), mode);
  }
  const spectrum = study.envelopeSpectrum('a')!; assert.equal(spectrum.sampleCount, 16); assert.equal(spectrum.intervalMs, 10);
  assert.equal(spectrum.firstTick, 0); assert.equal(spectrum.lastTick, 150); assert.match(spectrum.label, /no pulse\/sine song/);
  const peak = spectrum.power.indexOf(Math.max(...spectrum.power)); close(spectrum.frequenciesHz[peak]!, 50);
  assert.ok(spectrum.power[peak]! > 0); close(spectrum.power[0]!, 0);
  assert.ok(Object.isFrozen(spectrum.power)); assert.ok(Object.isFrozen(spectrum.frequenciesHz));
  study.capture(171, world, scent, sample(), mode); assert.equal(study.envelopeSpectrum('a'), null, 'irregular sampling gets no interpolated spectrum');
  study.segment(0, 'reset', mode); for (let tick = 0; tick < 8; tick++) { world.apply('b', ZERO_MOTORS, .001); study.capture(tick, world, scent, sample(), mode); }
  assert.ok(study.envelopeSpectrum('a')!.power.every(value => value === 0), 'zero neural activity has no invented acoustic frequency');
});

test('association counts are same-sample observations with descriptive Wilson intervals and no intent hypotheses', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  for (let tick = 0; tick < 10; tick++) {
    world.apply('a', motors({ reproductive: tick < 3 ? .6 : 0, wingLeft: tick < 5 ? .5 : 0 }), .001);
    study.capture(tick, world, scent, sample(), mode);
  }
  const row = study.associations().find(value => value.recipient === 'a' && value.channel === 'acoustic')!;
  assert.equal(row.exposures, 10); assert.equal(row.reproductiveCoincidences, 3); assert.equal(row.wingCoincidences, 5);
  close(row.reproductiveRate, .3); close(row.wingRate, .5);
  assert.ok(row.reproductiveWilson95[0] < .3 && row.reproductiveWilson95[1] > .3); assert.match(row.label, /may be correlated/);
  assert.deepEqual(study.study().hypotheses, []); assert.ok(Object.isFrozen(row));
  const zero = wilson95(0, 10), all = wilson95(10, 10); close(zero[0], 0); close(all[1], 1);
  close(wilson95(5, 10)[0], .236593090512564, 1e-12); assert.throws(() => wilson95(2, 1), /successes/);
  world.remove('a'); study.capture(11, world, scent, sample(), mode); assert.ok(study.associations().every(value => value.recipient !== 'a'));
});

test('identical neural observations produce identical logs and spectra regardless of host execution timing', () => {
  const left = setup(), right = setup(), first = new CommunicationStudy(), second = new CommunicationStudy();
  for (let tick = 0; tick < 8; tick++) {
    first.capture(tick * 4, left.world, left.scent, left.sample(), mode);
    second.capture(tick * 4, right.world, right.scent, right.sample(), mode);
  }
  assert.deepEqual(first.records(), second.records()); assert.deepEqual(first.envelopeSpectrum('a'), second.envelopeSpectrum('a'));
  assert.equal(first.envelopeSpectrum('a')!.intervalMs, 4);
});
