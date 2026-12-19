import test from 'node:test';
import assert from 'node:assert/strict';
import type { Fly, Mode } from '../src/contracts.ts';
import { EggLineage, inheritStructure, createNaiveOffspringBrain } from '../src/reproduction/offspring.ts';
import type { CourtshipEvent } from '../src/reproduction/observer.ts';

const pair = (mode: Mode = 'SANDBOX'): readonly Fly[] => [
  { id: 'mother', sex: 'female', birthMode: mode, structureSeed: 0x55555555, position: { x: 0, y: .0007, z: 0 } },
  { id: 'father', sex: 'male', birthMode: mode, structureSeed: 0xaaaaaaaa, position: { x: -.002, y: .0007, z: 0 } },
];
const completion = (tick = 0, mode: Mode = 'SANDBOX'): CourtshipEvent => ({ schema: 1, tick, kind: 'mating-complete', sender: 'father', recipient: 'mother', mode, birthMode: mode, evidence: { durationMs: 1000, mutualSolverContact: 1 } });
function tick(model: EggLineage, first: number, last: number, motherMotor = 1, mode: Mode = 'SANDBOX', flies = pair(mode), events = [completion(0, mode)]): readonly Fly[] {
  let births: readonly Fly[] = [];
  for (let at = first; at <= last; at++) { model.observe(at, flies, events, mode); births = model.evaluate(at, { mother: motherMotor, father: 1 }).offspring; }
  return births;
}

test('egg lifecycle requires a completed bout and uninterrupted actual female motor frames, then incubation', () => {
  const model = new EggLineage({ settings: { eggMotorDwellMs: 2, incubationMs: 3 } });
  tick(model, 0, 5, 1, 'SANDBOX', pair(), []); assert.equal(model.eggs().length, 0, 'motor alone cannot fertilize');
  tick(model, 6, 8, 0); assert.equal(model.eggs().length, 0, 'male motor alone cannot lay an egg');
  tick(model, 9, 9); tick(model, 11, 12); assert.equal(model.eggs().length, 0, 'missing tick cannot earn dwell time');
  assert.equal(tick(model, 13, 13).length, 0); assert.equal(model.eggs().length, 1);
  assert.equal(model.eggs()[0].laidTick, 13); assert.equal(model.eggs()[0].hatchTick, 16);
  assert.equal(tick(model, 14, 15, 0).length, 0, 'incubation does not finish early');
  const births = tick(model, 16, 16, 0); assert.equal(births.length, 1); assert.equal(model.lineage().links.length, 0, 'birth transaction is not yet committed');
  assert.deepEqual(Object.keys(births[0]).sort(), ['birthMode', 'id', 'position', 'sex', 'structureSeed']);
  model.confirmBirth(births[0].id); assert.equal(model.eggs()[0].state, 'hatched'); assert.equal(model.lineage().links.length, 2);
  assert.equal(tick(model, 17, 30, 0).length, 0); assert.equal(model.eggs().length, 1, 'repeated bounded observer events cannot create another clutch');
  assert.throws(() => model.confirmBirth(births[0].id), /ready/);
});

test('zero/dropped/duplicate female frames and explicit reset cannot manufacture laying', () => {
  const model = new EggLineage({ settings: { eggMotorDwellMs: 3, incubationMs: 1 } });
  tick(model, 0, 1); tick(model, 1, 1); tick(model, 2, 2, 0); tick(model, 3, 3); tick(model, 10, 11);
  assert.equal(model.eggs().length, 0);
  model.segment(11, 'SANDBOX', 'Neural reset'); tick(model, 12, 25); assert.equal(model.eggs().length, 0, 'reset clears unlaid fertility');
  assert.throws(() => model.evaluate(10, {}), /lineage evaluation tick/);
  assert.throws(() => model.evaluate(25, { mother: NaN }), /finite/);
});

test('bounded clutch, pending egg, session birth and live population sliders defer excess offspring', () => {
  const model = new EggLineage({ settings: { clutchSize: 3, eggMotorDwellMs: 1, incubationMs: 1, maxPendingEggs: 1, maxOffspring: 2, maxPopulation: 2 } });
  tick(model, 0, 8); assert.equal(model.eggs().length, 1); assert.equal(model.eggs()[0].state, 'incubating');
  assert.ok(model.events().some(event => event.reason.includes('Population cap')));
  model.configure({ maxPopulation: 3 }); const births = tick(model, 9, 9); assert.equal(births.length, 1);
  model.rejectBirth(births[0].id, 'fixture factory failure'); assert.equal(model.lineage().links.length, 0);
  assert.equal(tick(model, 10, 10).length, 1, 'failed creation is retryable'); model.confirmBirth(births[0].id);
  tick(model, 11, 14); assert.equal(model.eggs().length, 2); const next = tick(model, 15, 15); assert.equal(next.length, 1); model.confirmBirth(next[0].id);
  tick(model, 16, 22); assert.equal(model.eggs().length, 2, 'session offspring cap bounds retained egg/lineage state');
  assert.equal(model.lineage().links.length, 4);
  assert.throws(() => model.configure({ clutchSize: 0 })); assert.throws(() => model.configure({ mutationRate: 1.01 }));
  assert.throws(() => model.configure({ maxPopulation: Infinity })); assert.equal(model.settings().maxPopulation, 3, 'failed settings do not partially apply');
});

test('birth-mode provenance blocks mixed parentage and hatching in another backend without translating', async () => {
  const model = new EggLineage({ settings: { eggMotorDwellMs: 1, incubationMs: 1 } });
  const mixed = pair().map(fly => fly.id === 'father' ? { ...fly, birthMode: 'SCIENTIFIC' as const } : fly);
  tick(model, 0, 4, 1, 'SANDBOX', mixed); assert.equal(model.eggs().length, 0); assert.ok(model.events().some(event => event.reason.includes('no structural or weight translation')));
  tick(model, 5, 6, 1, 'SANDBOX', pair(), [completion(5)]); assert.equal(model.eggs().length, 1);
  const seed = model.eggs()[0].structureSeed;
  tick(model, 7, 10, 1, 'SCIENTIFIC', pair()); assert.equal(model.eggs()[0].structureSeed, seed); assert.equal(model.eggs()[0].birthMode, 'SANDBOX');
  assert.ok(model.events().some(event => event.reason.includes('Egg remains in its birth mode')));
  const births = tick(model, 11, 11, 0); assert.equal(births.length, 1); assert.equal(births[0].birthMode, 'SANDBOX');
  let factoryCalls = 0;
  await assert.rejects(createNaiveOffspringBrain(births[0], 'SCIENTIFIC', async () => { factoryCalls++; throw new Error('should not reach factory'); }), /cannot translate/);
  assert.equal(factoryCalls, 0);
});

test('structural recombination is deterministic, bounded and cannot receive a learned-weight payload', () => {
  assert.equal(inheritStructure(0, 0, 10, 0), 0); assert.equal(inheritStructure(0, 0, 10, 1), 0xffffffff);
  const child = inheritStructure(0x55555555, 0xaaaaaaaa, 100, .01); assert.equal(child, inheritStructure(0x55555555, 0xaaaaaaaa, 100, .01));
  assert.ok(Number.isInteger(child) && child >= 0 && child <= 0xffffffff);
  assert.throws(() => inheritStructure(-1, 0, 0, 0));
  const model = new EggLineage({ settings: { eggMotorDwellMs: 1, incubationMs: 1 } });
  const contaminated = pair().map(fly => ({ ...fly, learnedWeights: [999], memories: { food: 'here' } }));
  const births = tick(model, 0, 2, 1, 'SANDBOX', contaminated);
  assert.equal(births.length, 1); assert.doesNotMatch(JSON.stringify({ births, eggs: model.eggs(), links: model.lineage() }), /learnedWeights|memories|999/);
});
