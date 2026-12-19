import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMUNICATION_RESPONSE_THRESHOLDS, CommunicationStudy } from '../src/communication/study.ts';
import { REPRODUCTIVE_MOTOR_THRESHOLD } from '../src/reproduction/observer.ts';
import type { CommunicationSample, SignalExchange } from '../src/communication/study.ts';
import { clusterPatterns, evaluateHypothesis, exchangeDialogue, signalsCsv } from '../src/communication/analysis.ts';
import type { HypothesisSpec } from '../src/communication/analysis.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const mode = 'SANDBOX — reduced circuit';
const observed = (tick: number, acoustic: number, wing = 0, patch: Partial<CommunicationSample> = {}): CommunicationSample => ({ tick, segment: 0, mode, recipient: 'a', channels: { acoustic, chemical: 0, visual: 0, airflow: 0 }, receivedWingEnvelope: acoustic, wingMotor: wing, reproductiveMotor: 0, ...patch });
const spec: HypothesisSpec = { text: 'Example proposed association', recipient: 'a', channel: 'acoustic', threshold: .01, outcome: 'wingMotor', lagSamples: 1 };
const signal = (tick: number, patch: Partial<SignalExchange> = {}): SignalExchange => ({ schema: 1, tick, segment: 0, mode, sender: 'b', recipient: 'a', channel: 'acoustic', value: .2, rawValue: .3, units: 'envelope', detail: 'Observed proxy', ...patch });

function setup() {
  const world = new WorldPhysics({ gravity: 0 }), scent = new ParticleScentField(), environment = new WorldSensorEnvironment({ ambientLight: 1 });
  world.spawn({ id: 'a', sex: 'male', birthMode: 'SANDBOX', structureSeed: 1, position: { x: 0, y: .001, z: 0 } });
  world.spawn({ id: 'b', sex: 'female', birthMode: 'SANDBOX', structureSeed: 2, position: { x: .003, y: .001, z: 0 } });
  const sample = () => new Map(world.bodies().map(body => [body.fly.id, environment.sample(world, scent, body.fly.id)]));
  return { world, scent, sample };
}

test('dense analysis observations include silent samples, exact raw received envelopes and bounded immutable histories', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  for (let tick = 0; tick < 260; tick++) {
    world.apply('b', { ...ZERO_MOTORS, wingLeft: tick % 2 ? 1 : 0 }, .001);
    const samples = sample(); study.capture(tick * 10, world, scent, samples, mode);
    const actual = samples.get('a')!.observations.acousticWingActivity;
    assert.equal(study.samples('a').at(-1)!.receivedWingEnvelope, (actual.left + actual.right) / 2);
  }
  assert.equal(study.samples('a').length, 256); assert.equal(study.samples('a')[0]!.tick, 40); assert.equal(study.sampleStats().dropped, 8);
  assert.ok(study.samples('a').some(sample => sample.channels.acoustic === 0)); assert.ok(study.samples('a').some(sample => sample.channels.acoustic > 0));
  assert.ok(Object.isFrozen(study.samples())); assert.ok(Object.isFrozen(study.samples('a')[0]!.channels));
  const previous = study.records(); study.segment(2600, 'reset', mode); assert.equal(study.samples().length, 0); assert.deepEqual(study.records(), previous);
  study.capture(2600, world, scent, sample(), mode); world.remove('b'); study.capture(2610, world, scent, sample(), mode); assert.equal(study.samples('b').length, 0);
});

test('envelope spectrogram uses uniform actual windows, exposes gaps and never invents carrier or silent power', () => {
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  for (let index = 0; index < 40; index++) {
    world.apply('b', { ...ZERO_MOTORS, wingLeft: index % 2 ? 1 : 0 }, .001);
    study.capture(index * 10 + (index >= 33 ? 1 : 0), world, scent, sample(), mode);
  }
  const spectrogram = study.envelopeSpectrogram('a'); assert.equal(spectrogram.frames.length, 3); assert.equal(spectrogram.omittedWindows, 1);
  assert.ok(Object.isFrozen(spectrogram.frames)); assert.match(spectrogram.label, /no carrier/);
  for (const frame of spectrogram.frames) { assert.equal(frame.sampleCount, 16); assert.equal(frame.intervalMs, 10); assert.equal(frame.frequenciesHz[frame.power.indexOf(Math.max(...frame.power))], 50); }
  study.segment(0, 'new mode', 'SCIENTIFIC (subgraph)'); assert.equal(study.envelopeSpectrogram('a').frames.length, 0);
  world.apply('b', ZERO_MOTORS, .001); for (let tick = 0; tick < 16; tick++) study.capture(tick, world, scent, sample(), 'SCIENTIFIC (subgraph)');
  assert.ok(study.envelopeSpectrogram('a').frames.every(frame => frame.power.every(value => value === 0)));
  assert.throws(() => study.envelopeSpectrogram('a', 7), /window/);
});

test('hypothesis compares actual exposed and absent cues against lagged motors with real variable neural delays', () => {
  const history = Array.from({ length: 10 }, (_, index) => observed(index * 32 + (index >= 6 ? 1 : 0), index < 5 ? .4 : 0, index > 0 && index <= 5 ? .8 : 0));
  const before = structuredClone(history), result = evaluateHypothesis(history, spec);
  assert.equal(result.exposed.trials, 5); assert.equal(result.exposed.active, 5); assert.equal(result.unexposed.trials, 4); assert.equal(result.unexposed.active, 0);
  assert.equal(result.rateDifference, 1); assert.deepEqual(result.observedLagTicks, [32, 33]); assert.ok(result.differenceBounds![0] < 1); assert.ok(result.differenceBounds![1] <= 1);
  assert.match(result.label, /not a calibrated causal confidence interval/); assert.deepEqual(history, before); assert.ok(Object.isFrozen(result));
  assert.throws(() => evaluateHypothesis(history, { ...spec, threshold: NaN }), /finite/); assert.throws(() => evaluateHypothesis(history, { ...spec, lagSamples: 33 }), /lag/);
});

test('hypothesis never joins modes, segments or recipients and reports missing controls rather than a conclusion', () => {
  const history = [observed(0, 1), observed(32, 1, 1), observed(64, 0, 1, { recipient: 'b' }), observed(0, 1, 1, { segment: 1, mode: 'SCIENTIFIC full' }), observed(32, 1, 1, { segment: 1, mode: 'SCIENTIFIC full' })];
  const result = evaluateHypothesis(history, spec); assert.equal(result.exposed.trials, 1); assert.equal(result.unexposed.trials, 0); assert.equal(result.segment, 1); assert.equal(result.mode, 'SCIENTIFIC full');
  assert.equal(result.rateDifference, null); assert.equal(result.differenceBounds, null); assert.equal(evaluateHypothesis([], spec).observedLagTicks, null);
  assert.equal(evaluateHypothesis([observed(0, 1)], spec).exposed.trials, 0);
});

test('pattern vocabulary groups fixed measured strengths including silence, labels exact bins and exposes descriptive uncertainty', () => {
  const history = [observed(0, 0), observed(1, .01), observed(2, .02, .8), observed(3, .249), observed(4, .25, .8)];
  const clusters = clusterPatterns(history, 'a', 'acoustic'); assert.equal(clusters.length, 3); assert.equal(clusters.reduce((sum, cluster) => sum + cluster.samples, 0), 5);
  const silent = clusters.find(cluster => cluster.id === 'acoustic:0')!; assert.equal(silent.samples, 2); assert.equal(silent.fraction, .4); assert.match(silent.description, /≤0.01/);
  const high = clusters.find(cluster => cluster.id === 'acoustic:2')!; assert.equal(high.wingResponses.active, 1); assert.ok(high.fractionWilson95[0] < .2); assert.ok(high.fractionWilson95[1] > .2);
  assert.ok(Object.isFrozen(clusters)); assert.equal(clusterPatterns(history, 'missing').length, 0);
  const segmented = [...history, observed(0, 0, 0, { segment: 1 })]; assert.equal(clusterPatterns(segmented, 'a')[0]!.samples, 1);
});

test('dialogue groups observed channels without fabricating replies, sender identity or merging segment boundaries', () => {
  const records = [signal(0), signal(0, { channel: 'visual' }), signal(0, { sender: null, channel: 'chemical', candidateSenders: ['b'] }), signal(0, { segment: 1 }), signal(32, { sender: 'a', recipient: 'b' })];
  const turns = exchangeDialogue(records); assert.equal(turns.length, 4); assert.equal(turns[0]!.signals.length, 2); assert.equal(turns[1]!.sender, null); assert.equal(turns.at(-1)!.segment, 1);
  assert.equal(exchangeDialogue(records, 1).length, 1); assert.ok(Object.isFrozen(turns[0]!.signals)); assert.throws(() => exchangeDialogue(records, 0), /limit/);
});

test('CSV preserves provenance and raw values, escapes quotes and protects spreadsheet formula-like strings', () => {
  const csv = signalsCsv([signal(42, { sender: null, detail: 'female: actual "cue", sampled', candidateSenders: ['b', 'c'], mode: '=unsafe' })]);
  assert.match(csv, /schema,tick,segment,sender,recipient/); assert.ok(csv.includes('"female: actual ""cue"", sampled"')); assert.ok(csv.includes('"b;c"')); assert.ok(csv.includes('"\'=unsafe"')); assert.ok(csv.includes('"42","0","","a","acoustic","0.2","0.3"'));
});

test('CSV sanitizes formula-like candidate arrays after joining while preserving real negative numeric values', () => {
  for (const candidate of ['=SUM(1,2)', '+SUM(1,2)', '@SUM(1,2)', '-SUM(1,2)', '\t=SUM(1,2)', '\r=SUM(1,2)']) {
    const csv = signalsCsv([signal(0, { candidateSenders: [candidate, 'b'], rawValue: -.3 })]);
    assert.ok(csv.includes(`"'${candidate};b"`), `candidate array must be sanitized: ${candidate}`);
    assert.ok(csv.includes('"-0.3"'), 'measured numeric values are not rewritten as strings with an apostrophe');
  }
});

test('associations, pattern clusters and hypothesis results use the shared reproductive cutoff and disclose both response thresholds', () => {
  assert.equal(COMMUNICATION_RESPONSE_THRESHOLDS.reproductiveMotor, REPRODUCTIVE_MOTOR_THRESHOLD);
  const { world, scent, sample } = setup(), study = new CommunicationStudy();
  world.apply('b', { ...ZERO_MOTORS, wingLeft: 1 }, .001);
  for (const [tick, value] of [.02, .021, .05, .051].entries()) {
    world.apply('a', { ...ZERO_MOTORS, wingLeft: value * 2, reproductive: value }, .001);
    study.capture(tick, world, scent, sample(), mode);
  }
  const row = study.associations().find(item => item.recipient === 'a' && item.channel === 'acoustic')!;
  assert.equal(row.exposures, 4); assert.equal(row.reproductiveCoincidences, 3); assert.equal(row.wingCoincidences, 1);
  assert.deepEqual(row.responseThresholds, { wingMotor: .05, reproductiveMotor: .02 }); assert.match(row.label, /reproductive >0.02/);
  const reproductive = evaluateHypothesis(study.samples(), { ...spec, lagSamples: 0, outcome: 'reproductiveMotor' });
  assert.equal(reproductive.exposed.active, 3); assert.equal(reproductive.responseThreshold, .02);
  const wing = evaluateHypothesis(study.samples(), { ...spec, lagSamples: 0 }); assert.equal(wing.exposed.active, 1); assert.equal(wing.responseThreshold, .05);
  const clusters = clusterPatterns(study.samples(), 'a', 'acoustic'); assert.equal(clusters.length, 1); assert.equal(clusters[0]!.reproductiveResponses.active, 3); assert.equal(clusters[0]!.wingResponses.active, 1);
});
