import type { Mode } from '../contracts.ts';
import { ContractError, integer } from '../foundation.ts';
import { bodyLocalToWorld, courtshipGeometry } from '../mapping/world-sensors.ts';
import type { WorldSensorSample } from '../mapping/world-sensors.ts';
import type { BodyState, WorldPhysics } from '../world/physics.ts';
import type { ReproductiveActivity } from './neural.ts';

/** Disclosed observation cutoff for a normalized, actual reproductive motor rate. */
export const REPRODUCTIVE_MOTOR_THRESHOLD = .02;

export type CourtshipEvent = Readonly<{
  schema: 1; tick: number;
  kind: 'orienting' | 'wing-song' | 'copulation-attempt' | 'mating-start' | 'mating-complete' | 'mating-end' | 'segment';
  sender: string | null; recipient: string | null; mode: string; birthMode?: Mode;
  evidence: Readonly<Record<string, number>>; reason?: string;
}>;
type Mating = Readonly<{ male: string; female: string; mode: string; birthMode: Mode; evidence: Readonly<Record<string, number>>;
  lastObservedTick: number; durationMs: number; completed: boolean }>;
type ObservedWorld = Pick<WorldPhysics, 'bodies' | 'contactObservations'>;

/** RAM-only observational labels; none of these gates command the body or brain. */
export class CourtshipObserver {
  #events: CourtshipEvent[] = [];
  #active = new Map<string, Mating>();
  #previous = new Set<string>();
  #lastTick: number | null = null;
  #lastMode: string | null = null;
  #dropped = 0;
  readonly #mode: () => string;
  readonly #capacity: number;
  readonly #minimumBoutMs: number;

  /** minimumBoutMs is an engineering observation threshold, not a biological mating duration.
   * observe receives exact acknowledged 1 ms neural ticks; missing frames never earn dwell time.
   */
  constructor(options: { mode?: () => string; capacity?: number; minimumBoutMs?: number } = {}) {
    this.#mode = options.mode ?? (() => 'unknown');
    this.#capacity = integer(options.capacity ?? 512, 'courtship log capacity', 1, 512);
    this.#minimumBoutMs = integer(options.minimumBoutMs ?? 1000, 'minimum mating bout ms', 1);
  }

  observe(tick: number, world: ObservedWorld, samples?: ReadonlyMap<string, WorldSensorSample>, neural?: Readonly<Record<string, ReproductiveActivity>>): void {
    integer(tick, 'courtship tick');
    if (this.#lastTick !== null && tick < this.#lastTick) throw new ContractError('COURTSHIP_TIME', 'Segment the courtship log before resetting its tick');
    const mode = this.#mode();
    if (this.#lastMode !== null && mode !== this.#lastMode) this.segment(tick, 'mode-changed');
    this.#lastTick = tick; this.#lastMode = mode;
    const states = world.bodies(), byId = new Map(states.map(state => [state.fly.id, state]));
    const next = new Set<string>(), matings = new Map<string, Mating>();
    for (const sender of states) {
      const sample = samples?.get(sender.fly.id);
      for (const recipient of states) {
        if (sender.fly.id === recipient.fly.id || sender.fly.sex === recipient.fly.sex) continue;
        const geometry = courtshipGeometry(sender, recipient);
        const finiteGeometry = Number.isFinite(geometry.distanceM) && Number.isFinite(geometry.alignment) && Number.isFinite(geometry.genitalDistanceM);
        const evidence = this.#evidence(sender, recipient);
        const maleState = neural?.[sender.fly.id], femaleState = neural?.[recipient.fly.id];
        const driven = maleState?.sex === 'male' && Number.isFinite(maleState.matingDrive) && maleState.matingDrive > 0 && Number.isFinite(maleState.driveHz) && maleState.driveHz > 0;
        const receptive = femaleState?.sex === 'female' && Number.isFinite(femaleState.receptivity) && femaleState.receptivity > 0 && Number.isFinite(femaleState.receptivityHz) && femaleState.receptivityHz > 0;
        const reproductive = Number.isFinite(sender.motors.reproductive) && sender.motors.reproductive > REPRODUCTIVE_MOTOR_THRESHOLD;
        const recipientReproductive = Number.isFinite(recipient.motors.reproductive) && recipient.motors.reproductive > REPRODUCTIVE_MOTOR_THRESHOLD;
        const partner = sample?.observations.courtshipPartners.find(value => value.id === recipient.fly.id);
        if (partner && partner.visual > 0) {
          const forward = bodyLocalToWorld(sender, { x: 1, y: 0, z: 0 });
          const dx = recipient.position.x - sender.position.x, dz = recipient.position.z - sender.position.z;
          const turn = (forward.z - sender.position.z) * dx - (forward.x - sender.position.x) * dz;
          // An actual signed yaw and angular velocity must turn toward the observed partner.
          if (Math.abs(sender.motors.yaw) > .05 && Math.abs(sender.angularVelocity.y) > 1e-6 && sender.motors.yaw * turn > 0 && sender.angularVelocity.y * turn > 0) {
            this.#edge(next, tick, 'orienting', sender, recipient, mode, evidence);
          }
        }
        const wingActivity = (Math.abs(sender.motors.wingLeft) * (1 - sender.damage.wingLeft) + Math.abs(sender.motors.wingRight) * (1 - sender.damage.wingRight)) / 2;
        if (partner && (partner.visual > 0 || partner.rearContact) && wingActivity > .05) {
          // This label denotes motor activity envelopes, never pulse/sine or measured sound.
          this.#edge(next, tick, 'wing-song', sender, recipient, mode, { ...evidence, wingActivity });
        }
        if (sender.fly.sex === 'male' && driven && reproductive && finiteGeometry && partner?.rearContact) {
          this.#edge(next, tick, 'copulation-attempt', sender, recipient, mode, evidence);
        }
        if (sender.fly.sex !== 'male' || !driven || !receptive || !reproductive || !recipientReproductive || !finiteGeometry || !geometry.inContact) continue;
        const maleContact = world.contactObservations(sender.fly.id).some(contact => contact.other.kind === 'fly' && contact.other.id === recipient.fly.id);
        const femaleContact = world.contactObservations(recipient.fly.id).some(contact => contact.other.kind === 'fly' && contact.other.id === sender.fly.id);
        if (!maleContact || !femaleContact) continue;
        const key = JSON.stringify([sender.fly.id, recipient.fly.id]);
        const previous = this.#active.get(key);
        const elapsed = previous ? tick - previous.lastObservedTick : 0;
        // Repeat observations do not advance time. Any missing acknowledged frame
        // breaks the duration proof, even when both endpoint frames satisfy the gate.
        const durationMs = previous && elapsed <= 1 ? previous.durationMs + elapsed : 0;
        const completed = previous?.completed ?? false;
        const mating = { male: sender.fly.id, female: recipient.fly.id, mode, birthMode: sender.fly.birthMode,
          lastObservedTick: tick, durationMs, completed: completed || durationMs >= this.#minimumBoutMs,
          evidence: { ...evidence, mutualSolverContact: 1, matingDriveInput: maleState!.matingDrive, receptivityInput: femaleState!.receptivity, driveHz: maleState!.driveHz, receptivityHz: femaleState!.receptivityHz, durationMs } };
        matings.set(key, mating);
        if (!previous) this.#append({ schema: 1, tick, kind: 'mating-start', sender: mating.male, recipient: mating.female, mode, birthMode: mating.birthMode, evidence: mating.evidence });
        if (!completed && mating.completed) this.#append({ schema: 1, tick, kind: 'mating-complete', sender: mating.male, recipient: mating.female, mode, birthMode: mating.birthMode,
          evidence: { ...mating.evidence, minimumBoutMs: this.#minimumBoutMs } });
      }
    }
    for (const [key, mating] of this.#active) if (!matings.has(key)) {
      const male = byId.get(mating.male), female = byId.get(mating.female);
      this.#append({ schema: 1, tick, kind: 'mating-end', sender: mating.male, recipient: mating.female, mode, birthMode: mating.birthMode,
        evidence: male && female ? { ...this.#evidence(male, female), durationMs: mating.durationMs } : { ...mating.evidence, participantPresent: 0 }, reason: male && female ? 'gate-lost' : 'participant-removed' });
    }
    this.#previous = next; this.#active = matings;
  }

  /** End observational continuity across resets/mode switches; preserve bounded study history. */
  segment(tick: number, reason: string): void {
    integer(tick, 'courtship segment tick');
    if (typeof reason !== 'string' || reason.length === 0 || reason.length > 512) throw new ContractError('COURTSHIP_SEGMENT', 'Segment reason must contain 1–512 characters');
    const mode = this.#mode();
    for (const mating of this.#active.values()) this.#append({ schema: 1, tick, kind: 'mating-end', sender: mating.male, recipient: mating.female,
      mode: mating.mode, birthMode: mating.birthMode, evidence: mating.evidence, reason });
    this.#active.clear(); this.#previous.clear(); this.#lastTick = tick; this.#lastMode = mode;
    this.#append({ schema: 1, tick, kind: 'segment', sender: null, recipient: null, mode, evidence: {}, reason });
  }

  events(): readonly CourtshipEvent[] { return Object.freeze([...this.#events]); }
  stats(): Readonly<{ dropped: number; activeMatings: number }> { return Object.freeze({ dropped: this.#dropped, activeMatings: this.#active.size }); }

  #edge(next: Set<string>, tick: number, kind: CourtshipEvent['kind'], sender: BodyState, recipient: BodyState, mode: string, evidence: Readonly<Record<string, number>>): void {
    const key = JSON.stringify([kind, sender.fly.id, recipient.fly.id]); next.add(key);
    if (!this.#previous.has(key)) this.#append({ schema: 1, tick, kind, sender: sender.fly.id, recipient: recipient.fly.id, mode, birthMode: sender.fly.birthMode, evidence });
  }
  #evidence(sender: BodyState, recipient: BodyState): Readonly<Record<string, number>> {
    const geometry = courtshipGeometry(sender, recipient);
    return { distanceM: geometry.distanceM, alignment: geometry.alignment, genitalDistanceM: geometry.genitalDistanceM, geometryContact: Number(geometry.inContact),
      motorYaw: sender.motors.yaw, angularVelocityYaw: sender.angularVelocity.y, motorForward: sender.motors.forward,
      motorWingLeft: sender.motors.wingLeft, motorWingRight: sender.motors.wingRight, wingLeftHealth: 1 - sender.damage.wingLeft, wingRightHealth: 1 - sender.damage.wingRight,
      motorReproductive: sender.motors.reproductive, recipientMotorReproductive: recipient.motors.reproductive };
  }
  #append(event: CourtshipEvent): void {
    this.#events.push(Object.freeze({ ...event, evidence: Object.freeze({ ...event.evidence }) }));
    if (this.#events.length > this.#capacity) { this.#events.shift(); this.#dropped++; }
  }
}
