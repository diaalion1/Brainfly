import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MotorChannels } from '../src/contracts.ts';
import { WorldSensorEnvironment, courtshipGeometry } from '../src/mapping/world-sensors.ts';
import type { WorldSensorSample } from '../src/mapping/world-sensors.ts';
import { CourtshipObserver as ActualCourtshipObserver, REPRODUCTIVE_MOTOR_THRESHOLD } from '../src/reproduction/observer.ts';
import type { ReproductiveActivity } from '../src/reproduction/neural.ts';
import { BODY_PARTS, WorldPhysics, ZERO_MOTORS, yawQuaternion } from '../src/world/physics.ts';
import type { BodyPart, BodyState, PhysicalContact } from '../src/world/physics.ts';

const mode = 'SCIENTIFIC (subgraph) — fixture label';
const neuralFixture: Record<string, ReproductiveActivity> = { male: { sex: 'male', matingDrive: 1, receptivity: 0, driveHz: 30, receptivityHz: 0 }, female: { sex: 'female', matingDrive: 0, receptivity: 1, driveHz: 0, receptivityHz: 30 } };
/** Explicit neural evidence fixture; these are observer gates, not an emergence assay. */
class CourtshipObserver extends ActualCourtshipObserver {
  override observe(tick: number, world: Parameters<ActualCourtshipObserver['observe']>[1], samples?: ReadonlyMap<string, WorldSensorSample>): void { super.observe(tick, world, samples, neuralFixture); }
}
function motors(patch: Partial<MotorChannels> = {}): MotorChannels { return { ...ZERO_MOTORS, reproductive: .7, ...patch }; }
function body(id: string, sex: 'male' | 'female', patch: Partial<BodyState> = {}): BodyState {
  const position = sex === 'male' ? { x: -.0003, y: .00141, z: 0 } : { x: 0, y: .00061, z: 0 };
  return { fly: { id, sex, position, birthMode: 'SANDBOX', structureSeed: 1 }, position, quaternion: yawQuaternion(0),
    velocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 }, joints: Array<number>(18).fill(0),
    damage: Object.fromEntries(BODY_PARTS.map(part => [part, 0])) as Record<BodyPart, number>, motors: motors(), grounded: false, ...patch };
}
function contact(other: string): PhysicalContact {
  return { other: { id: other, kind: 'fly' }, position: { x: 0, y: .001, z: 0 }, normal: { x: 0, y: 1, z: 0 }, normalForceN: 1e-6, impactSpeedMPS: 0 };
}
function fixture() {
  const states = [body('male', 'male'), body('female', 'female')];
  const contacts = new Map<string, readonly PhysicalContact[]>([['male', [contact('female')]], ['female', [contact('male')]]]);
  return { states, contacts, world: { bodies: () => states, contactObservations: (id: string) => contacts.get(id) ?? [] } };
}
const sampleWorld = new WorldPhysics();
sampleWorld.spawn({ id: 'sample-template', sex: 'male', birthMode: 'SANDBOX', position: { x: 0, y: .00061, z: 0 }, structureSeed: 1 });
const sampleTemplate = new WorldSensorEnvironment().sample(sampleWorld, { sampleScent: () => ({ status: 'ready', concentration: {} }) }, 'sample-template');
function sample(partner = 'female', options: { visual?: number; rearContact?: boolean } = {}): WorldSensorSample {
  return { ...sampleTemplate, observations: { ...sampleTemplate.observations, courtshipPartners: [{ id: partner, sex: 'female', distanceM: .001,
    visual: options.visual ?? 1, frontAlignment: 1, rearContact: options.rearContact ?? true }] } };
}
function matingEvents(observer: CourtshipObserver) { return observer.events().filter(event => event.kind === 'mating-start'); }

test('mating observer records strict mutual motor/contact geometry once, without mutating body or neural state', () => {
  const { world, states, contacts } = fixture(), observer = new CourtshipObserver({ mode: () => mode });
  assert.equal(courtshipGeometry(states[0]!, states[1]!).inContact, true, 'explicit structural fixture satisfies terminal-contact gate');
  const before = structuredClone({ states, contacts });
  observer.observe(1, world); observer.observe(2, world);
  assert.deepEqual({ states, contacts }, before);
  assert.equal(matingEvents(observer).length, 1); assert.equal(observer.stats().activeMatings, 1);
  const event = matingEvents(observer)[0]!;
  assert.equal(event.schema, 1); assert.equal(event.sender, 'male'); assert.equal(event.recipient, 'female');
  assert.equal(event.mode, mode); assert.equal(event.birthMode, 'SANDBOX'); assert.equal(event.evidence.mutualSolverContact, 1);
});

test('nearby bodies, wrong sex, wrong orientation, absent/one-sided solver contacts, and one-sided reproductive output cannot mate', () => {
  const variants: Array<(value: ReturnType<typeof fixture>) => void> = [
    ({ contacts }) => contacts.clear(),
    ({ contacts }) => contacts.set('female', []),
    ({ states }) => { states[1] = { ...states[1]!, fly: { ...states[1]!.fly, sex: 'male' } }; },
    ({ states }) => { states[1] = { ...states[1]!, quaternion: yawQuaternion(Math.PI) }; },
    ({ states }) => { states[0] = { ...states[0]!, motors: motors({ reproductive: 0 }) }; },
    ({ states }) => { states[1] = { ...states[1]!, motors: motors({ reproductive: 0 }) }; },
    ({ states }) => { states[0] = { ...states[0]!, motors: motors({ reproductive: REPRODUCTIVE_MOTOR_THRESHOLD }) }; },
    ({ states }) => { states[1] = { ...states[1]!, motors: motors({ reproductive: REPRODUCTIVE_MOTOR_THRESHOLD }) }; },
    ({ states }) => { states[0] = { ...states[0]!, position: { x: -.0003, y: .00061, z: 0 } }; },
    ({ states }) => { states[0] = { ...states[0]!, position: { x: -.004, y: .00141, z: 0 } }; },
  ];
  for (const change of variants) {
    const value = fixture(), observer = new CourtshipObserver(); change(value);
    observer.observe(1, value.world, new Map([['male', sample()]]));
    assert.equal(matingEvents(observer).length, 0); assert.equal(observer.stats().activeMatings, 0);
  }
});

test('a sustained genuine low reproductive motor output clears the disclosed observer cutoff', () => {
  const { world, states } = fixture(), observer = new CourtshipObserver({ minimumBoutMs: 2 });
  for (let index = 0; index < states.length; index++) states[index] = { ...states[index]!, motors: motors({ reproductive: .03 }) };
  for (let tick = 0; tick <= 2; tick++) observer.observe(tick, world, new Map([['male', sample()]]));
  assert.equal(matingEvents(observer).length, 1);
  assert.equal(observer.events().filter(event => event.kind === 'copulation-attempt').length, 1);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 1);
  assert.equal(observer.events().find(event => event.kind === 'mating-complete')!.evidence.motorReproductive, .03);
});

test('zero, threshold, and nonfinite reproductive motors cannot initiate or retain mating', () => {
  for (const value of [0, REPRODUCTIVE_MOTOR_THRESHOLD, NaN, Infinity, -Infinity]) for (const index of [0, 1]) {
    const { world, states } = fixture(), observer = new CourtshipObserver({ minimumBoutMs: 2 });
    observer.observe(0, world, new Map([['male', sample()]]));
    states[index] = { ...states[index]!, motors: motors({ reproductive: value }) };
    for (let tick = 1; tick <= 3; tick++) observer.observe(tick, world, new Map([['male', sample()]]));
    assert.equal(observer.stats().activeMatings, 0, `participant ${index}, output ${value}`);
    assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0);
    const fresh = new CourtshipObserver(); fresh.observe(0, world, new Map([['male', sample()]]));
    assert.equal(matingEvents(fresh).length, 0);
    if (index === 0) assert.equal(fresh.events().filter(event => event.kind === 'copulation-attempt').length, 0);
  }
});

test('nonfinite courtship geometry cannot prove contact or a copulation attempt', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    const { world, states } = fixture(), observer = new CourtshipObserver();
    states[0] = { ...states[0]!, position: { ...states[0]!.position, x: value } };
    observer.observe(0, world, new Map([['male', sample()]]));
    assert.equal(matingEvents(observer).length, 0);
    assert.equal(observer.events().filter(event => event.kind === 'copulation-attempt').length, 0);
  }
});

test('losing receptive motor output ends mating immediately and returning output creates a fresh rising edge', () => {
  const { world, states } = fixture(), observer = new CourtshipObserver(); observer.observe(1, world);
  states[1] = { ...states[1]!, motors: motors({ reproductive: 0 }) };
  observer.observe(2, world); observer.observe(3, world);
  assert.equal(observer.stats().activeMatings, 0);
  assert.equal(observer.events().filter(event => event.kind === 'mating-end').length, 1);
  states[1] = { ...states[1]!, motors: motors() }; observer.observe(4, world);
  assert.equal(matingEvents(observer).length, 2);
});

test('despawn and later reuse of an ID remove active and pending courtship edges', () => {
  const { world, states } = fixture(), observer = new CourtshipObserver();
  observer.observe(1, world, new Map([['male', sample()]]));
  const female = states.pop()!; observer.observe(2, world, new Map([['male', sample()]]));
  assert.equal(observer.stats().activeMatings, 0);
  assert.equal(observer.events().find(event => event.kind === 'mating-end')?.reason, 'participant-removed');
  states.push(female); observer.observe(3, world, new Map([['male', sample()]]));
  assert.equal(matingEvents(observer).length, 2);
  assert.equal(observer.events().filter(event => event.kind === 'copulation-attempt').length, 2);
});

test('orientation requires observed recipient plus actual yaw toward it, and wing labels require undamaged motor activity', () => {
  const { world, states, contacts } = fixture(), observer = new CourtshipObserver(); contacts.clear();
  states[0] = body('male', 'male', { position: { x: 0, y: .001, z: 0 }, angularVelocity: { x: 0, y: 2, z: 0 }, motors: motors({ yaw: .4, wingLeft: .6, wingRight: .2 }) });
  states[1] = body('female', 'female', { position: { x: .001, y: .001, z: -.001 }, motors: motors({ reproductive: 0 }) });
  const samples = new Map([['male', sample('female', { rearContact: false })]]);
  observer.observe(1, world, samples); observer.observe(2, world, samples);
  assert.equal(observer.events().filter(event => event.kind === 'orienting').length, 1);
  assert.equal(observer.events().filter(event => event.kind === 'wing-song').length, 1);
  assert.equal(observer.events().filter(event => event.kind === 'copulation-attempt').length, 0);
  assert.ok(observer.events().find(event => event.kind === 'wing-song')!.evidence.wingActivity > 0);
  const isolated = new CourtshipObserver(); isolated.observe(1, world);
  assert.equal(isolated.events().length, 0, 'no recipient attribution from motors alone');
  states[0] = { ...states[0]!, damage: { ...states[0]!.damage, wingLeft: 1, wingRight: 1 }, angularVelocity: { x: 0, y: 0, z: 0 } };
  const disabled = new CourtshipObserver(); disabled.observe(1, world, samples); assert.equal(disabled.events().length, 0);
  states[0] = { ...states[0]!, angularVelocity: { x: 0, y: -2, z: 0 }, motors: motors({ yaw: -.4 }) };
  const away = new CourtshipObserver(); away.observe(1, world, samples); assert.equal(away.events().length, 0, 'turning away is not orientation toward a partner');
});

test('copulation attempt requires male reproductive spikes and that particular opposite-sex rear-contact observation', () => {
  const { world, states, contacts } = fixture(), observer = new CourtshipObserver(); contacts.clear();
  states[1] = { ...states[1]!, motors: motors({ reproductive: 0 }) };
  observer.observe(1, world, new Map([['male', sample('unrelated')]])); assert.equal(observer.events().length, 0);
  observer.observe(2, world, new Map([['male', sample('female', { visual: 0, rearContact: false })]])); assert.equal(observer.events().length, 0);
  observer.observe(3, world, new Map([['male', sample('female', { visual: 0 })]]));
  observer.observe(4, world, new Map([['male', sample('female', { visual: 0 })]]));
  assert.deepEqual(observer.events().map(event => event.kind), ['copulation-attempt']); assert.equal(observer.stats().activeMatings, 0);
});

test('segmentation clears active and rising-edge state while preserving frozen logs and a truthful new mode', () => {
  const { world } = fixture(); let currentMode = 'SANDBOX — reduced circuit';
  const observer = new CourtshipObserver({ mode: () => currentMode }), samples = new Map([['male', sample()]]);
  observer.observe(10, world, samples); observer.segment(0, 'memory-reset');
  assert.equal(observer.stats().activeMatings, 0); observer.observe(1, world, samples);
  assert.equal(matingEvents(observer).length, 2);
  assert.equal(observer.events().filter(event => event.kind === 'copulation-attempt').length, 2);
  currentMode = 'SCIENTIFIC — full connectome'; observer.observe(2, world, samples);
  assert.equal(matingEvents(observer).length, 3);
  assert.equal(observer.events().at(-1)?.mode, currentMode);
  assert.equal(observer.events().filter(event => event.kind === 'segment').at(-1)?.reason, 'mode-changed');
  const snapshot = observer.events(); assert.ok(Object.isFrozen(snapshot)); assert.ok(Object.isFrozen(snapshot[0])); assert.ok(Object.isFrozen(snapshot[0]!.evidence));
  assert.throws(() => { (snapshot[0]!.evidence as Record<string, number>).motorReproductive = 99; }, TypeError);
  observer.segment(3, 'test'); assert.ok(snapshot.length < observer.events().length, 'returned arrays are independent snapshots');
});

test('study history is bounded to 512 RAM events and reports exact dropped events', () => {
  const observer = new CourtshipObserver(); for (let tick = 0; tick < 600; tick++) observer.segment(tick, 'test-segment');
  assert.equal(observer.events().length, 512); assert.equal(observer.stats().dropped, 88); assert.equal(observer.events()[0]!.tick, 88);
  assert.equal(observer.events().at(-1)!.tick, 599); assert.equal(observer.events()[0]!.mode, 'unknown');
  assert.throws(() => new CourtshipObserver({ capacity: 513 }), /capacity/);
  assert.throws(() => observer.segment(-1, 'invalid'), /tick/); assert.throws(() => observer.segment(600, ''), /reason/);
});

test('tick rollback needs an explicit segment and neutral reproductive output cannot retain mating across it', () => {
  const { world, states } = fixture(), observer = new CourtshipObserver(); observer.observe(20, world);
  assert.throws(() => observer.observe(0, world), /Segment/);
  states[0] = { ...states[0]!, motors: ZERO_MOTORS }; states[1] = { ...states[1]!, motors: ZERO_MOTORS };
  observer.segment(0, 'world-reset'); observer.observe(0, world);
  assert.equal(observer.stats().activeMatings, 0); assert.equal(matingEvents(observer).length, 1);
});

test('mating requires acknowledged neural drive/receptivity as well as body outputs; imposed zero and silent neural populations reject', () => {
  const { world } = fixture();
  const missing = new ActualCourtshipObserver(); missing.observe(1, world); assert.equal(missing.stats().activeMatings, 0);
  for (const patch of [{ matingDrive: 0 }, { driveHz: 0 }, { driveHz: NaN }]) {
    const observer = new ActualCourtshipObserver(); observer.observe(1, world, undefined, { ...neuralFixture, male: { ...neuralFixture.male!, ...patch } }); assert.equal(observer.stats().activeMatings, 0);
  }
  for (const patch of [{ receptivity: 0 }, { receptivityHz: 0 }, { receptivityHz: NaN }]) {
    const observer = new ActualCourtshipObserver(); observer.observe(1, world, undefined, { ...neuralFixture, female: { ...neuralFixture.female!, ...patch } }); assert.equal(observer.stats().activeMatings, 0);
  }
  const acknowledged = new ActualCourtshipObserver(); acknowledged.observe(1, world, undefined, neuralFixture); assert.equal(acknowledged.stats().activeMatings, 1);
});

test('modeled mating completion requires one full second of continuously acknowledged gate evidence and emits once', () => {
  const { world, states } = fixture(), observer = new CourtshipObserver();
  const before = structuredClone({ states, neuralFixture });
  for (let tick = 0; tick < 1000; tick++) observer.observe(tick, world);
  assert.equal(matingEvents(observer).length, 1, 'instantaneous contact retains its existing rising edge');
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0, '999 ms is short of the engineering threshold');
  observer.observe(1000, world);
  const complete = observer.events().find(event => event.kind === 'mating-complete')!;
  assert.equal(complete.tick, 1000); assert.equal(complete.evidence.durationMs, 1000); assert.equal(complete.evidence.minimumBoutMs, 1000);
  for (let tick = 1001; tick <= 1010; tick++) observer.observe(tick, world);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 1);
  assert.deepEqual({ states, neuralFixture }, before, 'observer never changes physical or neural state');
  states[0] = { ...states[0]!, motors: motors({ reproductive: 0 }) }; observer.observe(1011, world);
  assert.equal(observer.events().at(-1)!.kind, 'mating-end'); assert.equal(observer.events().at(-1)!.evidence.durationMs, 1010);
});

test('duplicate ticks do not accrue mating duration and skipped frames reset unproven continuity', () => {
  const { world } = fixture(), observer = new CourtshipObserver({ minimumBoutMs: 3 });
  for (const tick of [0, 1, 1, 1, 2]) observer.observe(tick, world);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0);
  for (const tick of [4, 5, 6]) observer.observe(tick, world);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0, 'unobserved tick 3 must not complete a bout');
  observer.observe(7, world);
  assert.equal(observer.events().find(event => event.kind === 'mating-complete')!.evidence.durationMs, 3);
  for (const tick of [7, 8, 10, 11, 12, 13]) observer.observe(tick, world);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 1, 'a still-active start/end bout completes only once');
  assert.equal(matingEvents(observer).length, 1, 'duration gaps do not fabricate additional immediate contact edges');
});

test('lost body or exact-frame neural gates and removed partners discard pending completion time', () => {
  for (const interruption of ['motor', 'missing-neural', 'silent-neural', 'removed-partner'] as const) {
    const { world, states } = fixture(), observer = new ActualCourtshipObserver({ minimumBoutMs: 3 });
    for (let tick = 0; tick <= 2; tick++) observer.observe(tick, world, undefined, neuralFixture);
    const male = states[0]!, female = states[1]!;
    if (interruption === 'motor') states[0] = { ...male, motors: motors({ reproductive: 0 }) };
    if (interruption === 'removed-partner') states.pop();
    const frame = interruption === 'missing-neural' ? undefined : interruption === 'silent-neural' ? { ...neuralFixture, female: { ...neuralFixture.female!, receptivityHz: 0 } } : neuralFixture;
    observer.observe(3, world, undefined, frame);
    assert.equal(observer.stats().activeMatings, 0, interruption);
    const end = observer.events().at(-1)!;
    assert.equal(end.kind, 'mating-end'); assert.equal(end.evidence.durationMs, 2);
    states.splice(0, states.length, male, female);
    for (let tick = 4; tick <= 6; tick++) observer.observe(tick, world, undefined, neuralFixture);
    assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0, interruption);
    observer.observe(7, world, undefined, neuralFixture);
    assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 1, interruption);
  }
});

test('reset and mode segmentation end duration evidence and require a fresh uninterrupted bout', () => {
  const { world } = fixture(); let currentMode = 'SANDBOX';
  const observer = new CourtshipObserver({ minimumBoutMs: 3, mode: () => currentMode });
  for (let tick = 0; tick <= 2; tick++) observer.observe(tick, world);
  observer.segment(0, 'all-neural-baselines-reset');
  const resetEnd = observer.events().find(event => event.kind === 'mating-end')!;
  assert.equal(resetEnd.evidence.durationMs, 2); assert.equal(resetEnd.reason, 'all-neural-baselines-reset');
  for (let tick = 0; tick <= 2; tick++) observer.observe(tick, world);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0);
  currentMode = 'SCIENTIFIC'; observer.observe(3, world);
  const modeEnd = observer.events().filter(event => event.kind === 'mating-end').at(-1)!;
  assert.equal(modeEnd.evidence.durationMs, 2); assert.equal(modeEnd.reason, 'mode-changed');
  for (let tick = 4; tick <= 5; tick++) observer.observe(tick, world);
  assert.equal(observer.events().filter(event => event.kind === 'mating-complete').length, 0);
  observer.observe(6, world);
  const complete = observer.events().find(event => event.kind === 'mating-complete')!;
  assert.equal(complete.mode, 'SCIENTIFIC'); assert.equal(complete.evidence.durationMs, 3);
});

test('the modeled completion observation threshold accepts positive integer milliseconds only', () => {
  for (const minimumBoutMs of [0, -1, .5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => new CourtshipObserver({ minimumBoutMs }), /mating bout ms/);
  assert.doesNotThrow(() => new CourtshipObserver({ minimumBoutMs: 1 }));
});
