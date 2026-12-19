import type { BrainBackend, Fly, Mode, ReproductionBackend } from '../contracts.ts';
import { ContractError, finite, integer, SeededRandom } from '../foundation.ts';
import type { CourtshipEvent } from './observer.ts';
import { REPRODUCTIVE_MOTOR_THRESHOLD } from './observer.ts';

export type OffspringSettings = Readonly<{
  clutchSize: number; eggMotorDwellMs: number; incubationMs: number; mutationRate: number;
  maxPopulation: number; maxPendingEggs: number; maxOffspring: number;
}>;
export const DEFAULT_OFFSPRING_SETTINGS: OffspringSettings = Object.freeze({
  clutchSize: 1, eggMotorDwellMs: 25, incubationMs: 1000, mutationRate: .01,
  maxPopulation: 4, maxPendingEggs: 16, maxOffspring: 128,
});
export type EggRecord = Readonly<{
  id: string; mother: string; father: string; birthMode: Mode; structureSeed: number;
  laidTick: number; hatchTick: number; sex: Fly['sex']; position: Fly['position'];
  state: 'incubating' | 'ready' | 'hatched'; child: string;
}>;
export type LineageEvent = Readonly<{
  tick: number; kind: 'fertilized' | 'egg-laid' | 'hatch-ready' | 'hatched' | 'blocked' | 'segment';
  mother: string | null; father: string | null; egg: string | null; child: string | null;
  birthMode: Mode; reason: string;
}>;
type Fertilization = { mother: Fly; father: Fly; remaining: number; motorMs: number; lastTick: number | null };
type Link = Readonly<{ parent: string; child: string; birthMode: Mode; structureSeed: number }>;

function settings(value: OffspringSettings): OffspringSettings {
  const allowed = Object.keys(DEFAULT_OFFSPRING_SETTINGS);
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new ContractError('OFFSPRING_CONFIG', 'Unknown offspring setting');
  return Object.freeze({ clutchSize: integer(value.clutchSize, 'clutch size', 1, 8), eggMotorDwellMs: integer(value.eggMotorDwellMs, 'egg motor dwell ms', 1, 10000),
    incubationMs: integer(value.incubationMs, 'incubation ms', 1, 3600000), mutationRate: finite(value.mutationRate, 'structural mutation probability', 0, 1),
    maxPopulation: integer(value.maxPopulation, 'population cap', 1, 64), maxPendingEggs: integer(value.maxPendingEggs, 'pending egg cap', 1, 64),
    maxOffspring: integer(value.maxOffspring, 'session offspring cap', 1, 1024) });
}
function structuralCopy(fly: Fly): Fly {
  if (!fly || typeof fly.id !== 'string' || !fly.id.length || fly.id.length > 256 || !['male', 'female'].includes(fly.sex) || !['SANDBOX', 'SCIENTIFIC'].includes(fly.birthMode)) throw new ContractError('OFFSPRING_PARENT', 'Invalid structural fly record');
  integer(fly.structureSeed, 'structural seed', 0, 0xffffffff);
  for (const value of Object.values(fly.position)) finite(value, 'parent position', -100, 100);
  // Deliberately enumerate the structural DTO. Parent neural objects never enter lineage.
  return Object.freeze({ id: fly.id, sex: fly.sex, birthMode: fly.birthMode, structureSeed: fly.structureSeed,
    position: Object.freeze({ x: fly.position.x, y: fly.position.y, z: fly.position.z }) });
}

/** A disclosed 32-bit structural seed model, not a Drosophila genetics simulation.
 * SANDBOX uses the seed for a fresh baseline circuit. SCIENTIFIC retains the pinned
 * source graph; the inherited seed is provenance, never fabricated source wiring.
 */
export function inheritStructure(motherSeed: number, fatherSeed: number, nonce: number, mutationRate: number): number {
  integer(motherSeed, 'maternal seed', 0, 0xffffffff); integer(fatherSeed, 'paternal seed', 0, 0xffffffff); integer(nonce, 'inheritance nonce', 0, 0xffffffff);
  finite(mutationRate, 'structural mutation probability', 0, 1);
  const rng = new SeededRandom((motherSeed ^ fatherSeed ^ nonce) >>> 0);
  let child = 0;
  for (let bit = 0; bit < 32; bit++) {
    const parent = rng.next() < .5 ? motherSeed : fatherSeed;
    const inherited = parent >>> bit & 1, allele = rng.next() < mutationRate ? inherited ^ 1 : inherited;
    child = (child | allele << bit) >>> 0;
  }
  return child;
}

/** RAM-only lifecycle bookkeeping. This never sets motor channels, positions or neural state.
 * observe() supplies structural world snapshots and the observer's bounded event list.
 * evaluate() receives each exact acknowledged 1 ms motor frame and returns requests.
 * The caller serializes a fresh-baseline factory/spawn transaction, then confirmBirth().
 * Incubation and adult spawning intentionally compress egg/larva/pupa development.
 */
export class EggLineage implements ReproductionBackend {
  #settings: OffspringSettings;
  #flies = new Map<string, Fly>();
  #fertilizations = new Map<string, Fertilization>();
  #eggs = new Map<string, EggRecord>();
  #links: Link[] = [];
  #events: LineageEvent[] = [];
  #lastCompletion = new Map<string, number>();
  #mode: Mode = 'SANDBOX';
  #tick = 0;
  #ordinal = 0;
  #seed: number;
  #blocked = new Set<string>();
  constructor(options: { seed?: number; settings?: Partial<OffspringSettings> } = {}) {
    this.#seed = integer(options.seed ?? 20261023, 'lineage seed', 0, 0xffffffff);
    this.#settings = settings({ ...DEFAULT_OFFSPRING_SETTINGS, ...options.settings });
  }
  configure(patch: Partial<OffspringSettings>): void { this.#settings = settings({ ...this.#settings, ...patch }); }
  settings(): OffspringSettings { return this.#settings; }

  observe(tick: number, flies: readonly Fly[], completed: readonly CourtshipEvent[], activeMode: Mode): void {
    integer(tick, 'lineage tick', this.#tick);
    if (activeMode !== 'SANDBOX' && activeMode !== 'SCIENTIFIC') throw new ContractError('MODE', 'Unknown active brain mode');
    const population = new Map<string, Fly>();
    for (const fly of flies) {
      const record = structuralCopy(fly);
      if (population.has(record.id)) throw new ContractError('DUPLICATE', 'Duplicate structural fly');
      population.set(record.id, record);
    }
    this.#tick = tick; this.#flies = population;
    if (activeMode !== this.#mode) this.segment(tick, activeMode, 'Mode changed; fertilization drive cleared, egg birth provenance retained');
    this.#mode = activeMode;
    for (const event of completed) {
      if (event.kind !== 'mating-complete' || !event.sender || !event.recipient || event.tick > tick) continue;
      const key = JSON.stringify([event.sender, event.recipient]);
      if (event.tick <= (this.#lastCompletion.get(key) ?? -1)) continue;
      this.#lastCompletion.set(key, event.tick);
      const father = population.get(event.sender), mother = population.get(event.recipient);
      if (!father || !mother || father.sex !== 'male' || mother.sex !== 'female') continue;
      if (father.birthMode !== activeMode || mother.birthMode !== activeMode || event.birthMode !== activeMode) {
        this.#block('cross-mode-mating', mother.id, father.id, null, 'Parents and completed mating must share the active birth mode; no structural or weight translation'); continue;
      }
      if (this.#fertilizations.has(mother.id)) continue;
      this.#fertilizations.set(mother.id, { mother, father, remaining: this.#settings.clutchSize, motorMs: 0, lastTick: null });
      this.#append('fertilized', mother.id, father.id, null, 'Logged sustained mating completion; no motor commands generated');
    }
  }

  evaluate(tick: number, outputs: Readonly<Record<string, number>>): { status: 'ready'; offspring: readonly Fly[] } {
    integer(tick, 'lineage evaluation tick', this.#tick);
    for (const [id, output] of Object.entries(outputs)) finite(output, `reproductive motor ${id}`, -1, 1);
    this.#tick = tick;
    for (const [motherId, state] of this.#fertilizations) {
      const mother = this.#flies.get(motherId), father = this.#flies.get(state.father.id);
      if (!mother || !father || mother.birthMode !== this.#mode || father.birthMode !== this.#mode) { this.#fertilizations.delete(motherId); continue; }
      const elapsed = state.lastTick === null ? 0 : tick - state.lastTick;
      const driven = (outputs[motherId] ?? 0) > REPRODUCTIVE_MOTOR_THRESHOLD;
      // Skipped/duplicate frames earn no dwell; a missing positive frame breaks continuity.
      state.motorMs = driven ? (state.lastTick !== null && elapsed <= 1 ? state.motorMs + elapsed : 0) : 0;
      state.lastTick = driven ? tick : null;
      if (state.motorMs < this.#settings.eggMotorDwellMs) continue;
      const pending = [...this.#eggs.values()].filter(egg => egg.state !== 'hatched').length;
      if (pending >= this.#settings.maxPendingEggs || this.#ordinal >= this.#settings.maxOffspring) {
        this.#block('egg-cap', motherId, state.father.id, null, 'Pending egg or total session offspring cap reached'); continue;
      }
      const ordinal = ++this.#ordinal, id = `egg:${this.#seed}:${ordinal}`, child = `offspring:${this.#seed}:${ordinal}`;
      const structureSeed = inheritStructure(state.mother.structureSeed, state.father.structureSeed, (this.#seed + ordinal) >>> 0, this.#settings.mutationRate);
      const egg: EggRecord = Object.freeze({ id, mother: motherId, father: state.father.id, birthMode: this.#mode, structureSeed, laidTick: tick,
        hatchTick: integer(tick + this.#settings.incubationMs, 'hatch tick'), sex: new SeededRandom((structureSeed ^ ordinal) >>> 0).next() < .5 ? 'female' : 'male',
        position: Object.freeze({ ...mother.position }), state: 'incubating', child });
      this.#eggs.set(id, egg); state.motorMs = 0; state.lastTick = null; state.remaining--;
      this.#append('egg-laid', motherId, state.father.id, egg, 'Female reproductive motor exceeded threshold for the configured uninterrupted neural dwell');
      if (!state.remaining) this.#fertilizations.delete(motherId);
    }
    const offspring: Fly[] = [];
    let reserved = this.#flies.size;
    for (const [id, egg] of this.#eggs) {
      if (egg.state === 'hatched' || tick < egg.hatchTick) continue;
      if (egg.birthMode !== this.#mode) { this.#block(`egg-mode:${id}`, egg.mother, egg.father, egg, 'Egg remains in its birth mode; hatch blocked until that mode is active'); continue; }
      if (reserved >= this.#settings.maxPopulation) { this.#block(`population:${id}`, egg.mother, egg.father, egg, 'Population cap reached; egg retained without spawning a brain'); continue; }
      if (this.#flies.has(egg.child)) throw new ContractError('OFFSPRING_DUPLICATE', 'Child exists before its birth was confirmed');
      if (egg.state === 'incubating') {
        const ready = Object.freeze({ ...egg, state: 'ready' as const }); this.#eggs.set(id, ready);
        this.#append('hatch-ready', egg.mother, egg.father, ready, 'Compressed development complete; independent naive baseline brain required');
      }
      reserved++;
      // Children start at the laid egg's location; spawn height is the body's ordinary floor support height.
      offspring.push(structuralCopy({ id: egg.child, sex: egg.sex, birthMode: egg.birthMode, structureSeed: egg.structureSeed,
        position: { x: egg.position.x, y: Math.max(.0007, egg.position.y), z: egg.position.z } }));
    }
    return { status: 'ready', offspring: Object.freeze(offspring) };
  }

  confirmBirth(child: string): void {
    const egg = [...this.#eggs.values()].find(record => record.child === child);
    if (!egg || egg.state !== 'ready') throw new ContractError('OFFSPRING_BIRTH', 'Only a ready, unconfirmed egg can hatch');
    if (egg.birthMode !== this.#mode) throw new ContractError('OFFSPRING_MODE', 'Cannot confirm a hatch in another mode');
    this.#eggs.set(egg.id, Object.freeze({ ...egg, state: 'hatched' }));
    for (const parent of [egg.mother, egg.father]) this.#links.push(Object.freeze({ parent, child, birthMode: egg.birthMode, structureSeed: egg.structureSeed }));
    this.#append('hatched', egg.mother, egg.father, egg, 'Spawn transaction committed with a fresh baseline brain; no inherited learning');
  }
  /** Failed factories leave an egg ready for an explicit retry; no duplicate lineage links. */
  rejectBirth(child: string, reason: string): void {
    const egg = [...this.#eggs.values()].find(record => record.child === child);
    if (!egg || egg.state !== 'ready') throw new ContractError('OFFSPRING_BIRTH', 'Only a ready egg can have a failed birth');
    this.#block(`factory:${child}`, egg.mother, egg.father, egg, `Naive baseline creation failed: ${reason.slice(0, 256)}`);
  }
  /** Reset/mode changes clear motor dwell and unlaid fertility; laid eggs and lineage persist. */
  segment(tick: number, mode: Mode, reason: string): void {
    integer(tick, 'lineage segment tick', this.#tick); this.#tick = tick; this.#mode = mode; this.#fertilizations.clear();
    this.#append('segment', null, null, null, reason);
  }
  lineage(): { status: 'ready'; links: readonly Link[] } { return { status: 'ready', links: Object.freeze([...this.#links]) }; }
  eggs(): readonly EggRecord[] { return Object.freeze([...this.#eggs.values()]); }
  events(): readonly LineageEvent[] { return Object.freeze([...this.#events]); }
  #block(key: string, mother: string, father: string, egg: EggRecord | null, reason: string): void {
    if (this.#blocked.has(key)) return; this.#blocked.add(key); this.#append('blocked', mother, father, egg, reason);
  }
  #append(kind: LineageEvent['kind'], mother: string | null, father: string | null, egg: EggRecord | null, reason: string): void {
    this.#events.push(Object.freeze({ tick: this.#tick, kind, mother, father, egg: egg?.id ?? null, child: egg?.child ?? null, birthMode: egg?.birthMode ?? this.#mode, reason }));
    if (this.#events.length > 512) this.#events.shift();
  }
}

/** The factory receives only mode + structural seed, never either parent's backend or weights.
 * Use the same ordinary baseline factory as manual spawning, then configure sex with zero drive.
 * Caller owns registering/spawning/confirmation and must dispose the result if commit fails.
 */
export async function createNaiveOffspringBrain<T extends BrainBackend>(fly: Fly, activeMode: Mode, factory: (mode: Mode, seed: number) => Promise<T>): Promise<T> {
  const child = structuralCopy(fly);
  if (child.birthMode !== activeMode) throw new ContractError('OFFSPRING_MODE', 'Offspring cannot translate inherited structure or learning between brain modes');
  const brain = await factory(activeMode, child.structureSeed);
  const descriptor = brain.descriptor();
  if (descriptor.mode !== child.birthMode || descriptor.status !== 'ready') {
    await brain.dispose(); throw new ContractError('OFFSPRING_FACTORY', 'Offspring factory must return an initialized fresh baseline of the birth mode');
  }
  return brain;
}
