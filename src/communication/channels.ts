import type { ScentField, Signal, Vec3 } from '../contracts.ts';
import { ContractError, finite } from '../foundation.ts';
import type { SensoryLevel } from '../mapping/sensory.ts';
import type { WorldSensorSample } from '../mapping/world-sensors.ts';
import type { BodyState, WorldPhysics } from '../world/physics.ts';

type Bilateral = Readonly<{ left: number; right: number }>;
export const COMMUNICATION_CHANNEL_ASSUMPTIONS = Object.freeze([
  'All emissions require actual neural wing or reproductive motor activity. No communication stage, partner goal, behavior or motor command is supplied by this field.',
  'Motor amplitudes gate an explicit 160 Hz sine carrier and 220 Hz carrier in 7 ms pulses every 35 ms. Wing asymmetry mixes the pulse/sine components. These are authored engineering waveforms, not measured Drosophila courtship song.',
  'Visual flashes model prescribed wing reflectance at 12.5 Hz with 25% duty, require wing motor activity and actual line of sight, and attenuate with eye-facing geometry. They are not fly bioluminescence or compound-eye optics.',
  'Male/female-associated chemical sources release real mass through the existing advection/diffusion field; wing and reproductive motors gate source rate. The blends, release rate, receptor tuning and valence are uncalibrated. Parcel origin remains unknown after transport.',
  'Near-field wing airflow is a spatially decaying actuator proxy, transduced through existing auditory/Johnston mechanosensory input and generic mechanical input where retained. It is not CFD, measured antennal tuning, or an invented source graph edge. Antenna/head injury attenuates receptor delivery; wing injury attenuates emission.',
  'The song, airflow and flash input half-saturation defaults are each 0.05 arbitrary source units. They are explicit engineering sensitivity choices that expose weak actual motor emissions to the LIF receptors, not empirical sensitivity measurements. Auditory shares are normalized jointly before receiver injury attenuation; flashes add only the visual increment remaining below saturation.',
  'Each sample stores the exact modeled carrier, component amplitudes and normalized delivered currents at that actual sample boundary. Coarse neural batches may alias carriers; the panel reports sampling intervals and Nyquist limits. No intermediate samples are invented.',
  'A deterministic uniform spatial hash rebuilt per physical update supplies local sender candidates; exact distance, facing, occlusion and structural health determine delivery. Cell size is the largest signal radius. At most 27 cells per receptor probe are queried; chemical transport keeps its existing mass-field sampler.',
]);

export type CommunicationEmission = Readonly<{
  sender: string; timeSeconds: number; wingEnvelope: number; sine: number; pulse: number; carrier: number;
  pulseGate: number; flash: number; airflow: number; chemical: 'male' | 'female'; chemicalRate: number;
  sineHz: 160; pulseCarrierHz: 220; pulsePeriodSeconds: .035; pulseWidthSeconds: .007;
}>;
export type CommunicationDelivery = Readonly<{
  sender: string; channel: Exclude<Signal['channel'], 'chemical'>; rawValue: number; value: number;
  left: number; right: number; units: string; detail: string;
}>;
export type CommunicationReception = Readonly<{
  schema: 1; timeSeconds: number; carrier: Bilateral; sine: Bilateral; pulse: Bilateral; airflow: Bilateral; flashes: Bilateral;
  deliveries: readonly CommunicationDelivery[]; emissions: readonly CommunicationEmission[]; assumptions: typeof COMMUNICATION_CHANNEL_ASSUMPTIONS;
}>;
export type CommunicationSensorSample = WorldSensorSample & Readonly<{ observations: WorldSensorSample['observations'] & Readonly<{ communication: CommunicationReception }> }>;
type SourceField = Pick<ScentField, 'emit'> & { removeSource(id: string): void };
const sides = ['left', 'right'] as const;
const clamp = (v: number): number => Math.max(0, Math.min(1, v));
const mean = (v: Bilateral): number => (v.left + v.right) / 2;
const saturate = (v: number, half = 1): number => v <= 0 ? 0 : v / (v + half);
const distance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const valueAt = (v: SensoryLevel | undefined, side: 'left' | 'right'): number => typeof v === 'number' ? v : v?.[side] ?? 0;
const falloff = (a: Vec3, b: Vec3, radius: number): number => Math.max(0, 1 - distance(a, b) / radius) ** 2;
const sourceId = (sender: string): string => `communication:${sender}`;
const phase = (id: string): number => { let hash = 2166136261; for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619); return (hash >>> 0) / 0x100000000; };

/** Explicit physical signal adapters, independent of brain mode and source connectivity. */
export class DynamicCommunicationField {
  #emissions = new Map<string, CommunicationEmission>();
  #timeSeconds = 0;
  #spatial = new Map<string, string[]>();
  #candidateCount = 0;
  readonly options: Readonly<{ acousticRadiusM: number; airflowRadiusM: number; flashRadiusM: number; chemicalRate: number; auditoryHalfSaturation: number; airflowHalfSaturation: number; flashHalfSaturation: number }>;
  constructor(options: Partial<DynamicCommunicationField['options']> = {}) {
    const next = { acousticRadiusM: .01, airflowRadiusM: .004, flashRadiusM: .01, chemicalRate: .08, auditoryHalfSaturation: .05, airflowHalfSaturation: .05, flashHalfSaturation: .05, ...options };
    for (const key of ['acousticRadiusM', 'airflowRadiusM', 'flashRadiusM', 'auditoryHalfSaturation', 'airflowHalfSaturation', 'flashHalfSaturation'] as const) finite(next[key], key, 1e-9, 100);
    finite(next.chemicalRate, 'communication chemical emission rate', 0, 1e6);
    this.options = Object.freeze(next);
  }
  /** Call after the motor/physics step and before the existing scent transport step. */
  advance(timeSeconds: number, _dtSeconds: number, world: Pick<WorldPhysics, 'bodies'>, scent: SourceField): void {
    finite(timeSeconds, 'communication time seconds', 0, Number.MAX_SAFE_INTEGER); finite(_dtSeconds, 'communication dt seconds', 0, .25);
    if (timeSeconds < this.#timeSeconds) throw new ContractError('COMMUNICATION_TIME', 'Reset the dynamic communication field before rewinding simulation time');
    const bodies = world.bodies(), live = new Set(bodies.map(body => body.fly.id));
    this.#spatial.clear();
    for (const id of this.#emissions.keys()) if (!live.has(id)) { scent.removeSource(sourceId(id)); this.#emissions.delete(id); }
    this.#timeSeconds = timeSeconds;
    for (const body of bodies) {
      const cell = this.#cell(body.position), members = this.#spatial.get(cell) ?? []; members.push(body.fly.id); this.#spatial.set(cell, members);
      const emission = this.#emit(body, timeSeconds); this.#emissions.set(body.fly.id, emission);
      if (emission.chemicalRate > 0) scent.emit({ id: sourceId(body.fly.id), chemical: emission.chemical, position: body.position, emissionPerSecond: emission.chemicalRate });
      else scent.removeSource(sourceId(body.fly.id));
    }
  }
  emissions(): readonly CommunicationEmission[] { return Object.freeze([...this.#emissions.values()]); }
  spatialStats(): Readonly<{ indexedSenders: number; occupiedCells: number; lastCandidateCount: number }> { return Object.freeze({ indexedSenders: this.#emissions.size, occupiedCells: this.#spatial.size, lastCandidateCount: this.#candidateCount }); }
  reset(scent: SourceField): void { for (const id of this.#emissions.keys()) scent.removeSource(sourceId(id)); this.#emissions.clear(); this.#spatial.clear(); this.#candidateCount = 0; this.#timeSeconds = 0; }

  #cell(position: Vec3): string {
    const size = Math.max(this.options.acousticRadiusM, this.options.airflowRadiusM, this.options.flashRadiusM);
    return `${Math.floor(position.x / size)},${Math.floor(position.y / size)},${Math.floor(position.z / size)}`;
  }
  #candidates(points: readonly Vec3[]): readonly string[] {
    const candidates = new Set<string>(), size = Math.max(this.options.acousticRadiusM, this.options.airflowRadiusM, this.options.flashRadiusM);
    for (const point of points) {
      const x = Math.floor(point.x / size), y = Math.floor(point.y / size), z = Math.floor(point.z / size);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const id of this.#spatial.get(`${x + dx},${y + dy},${z + dz}`) ?? []) candidates.add(id);
    }
    return [...candidates].sort();
  }

  #emit(body: BodyState, time: number): CommunicationEmission {
    const left = Math.abs(body.motors.wingLeft) * (1 - body.damage.wingLeft), right = Math.abs(body.motors.wingRight) * (1 - body.damage.wingRight);
    const wingEnvelope = (left + right) / 2, asymmetry = left + right > 0 ? Math.abs(left - right) / (left + right) : 0;
    const offset = phase(body.fly.id), pulsePhase = ((time / .035 + offset) % 1 + 1) % 1, pulseGate = pulsePhase < .2 ? 1 : 0;
    const sine = wingEnvelope * (1 - asymmetry) * Math.sin(2 * Math.PI * (time * 160 + offset));
    const pulse = wingEnvelope * asymmetry * pulseGate * Math.sin(2 * Math.PI * (time * 220 + offset));
    const flash = wingEnvelope * ((((time / .08 + offset) % 1 + 1) % 1) < .25 ? 1 : 0);
    const chemicalRate = Math.max(Math.max(0, body.motors.reproductive), wingEnvelope * .15) * (1 - body.damage.abdomen) * this.options.chemicalRate;
    return Object.freeze({ sender: body.fly.id, timeSeconds: time, wingEnvelope, sine, pulse, carrier: sine + pulse, pulseGate, flash, airflow: wingEnvelope,
      chemical: body.fly.sex, chemicalRate, sineHz: 160, pulseCarrierHz: 220, pulsePeriodSeconds: .035, pulseWidthSeconds: .007 });
  }

  /** Returns new receptor levels and delivery provenance; never mutates the body, base sample or neural graph. */
  sample(world: Pick<WorldPhysics, 'bodies' | 'bodySnapshot' | 'raycast'>, flyId: string, base: WorldSensorSample): CommunicationSensorSample {
    const body = world.bodySnapshot(flyId), headHealth = 1 - body.damage.head;
    const carrier = { left: 0, right: 0 }, sine = { left: 0, right: 0 }, pulse = { left: 0, right: 0 }, airflow = { left: 0, right: 0 }, flashes = { left: 0, right: 0 }, partnerFlashes = { left: 0, right: 0 };
    const raw = new Map<string, { acoustic: { left: number; right: number }; airflow: { left: number; right: number }; visual: { left: number; right: number } }>();
    const emissions = this.emissions(), senderPositions = new Map<string, Vec3>();
    const candidates = this.#candidates([...Object.values(base.observations.antennae), ...Object.values(base.observations.eyes)]).filter(id => id !== flyId);
    this.#candidateCount = candidates.length;
    for (const senderId of candidates) {
      let sender: BodyState;
      try { sender = world.bodySnapshot(senderId); } catch { continue; }
      senderPositions.set(senderId, sender.position);
      const emission = this.#emissions.get(sender.fly.id); if (!emission) continue;
      const contribution = { acoustic: { left: 0, right: 0 }, airflow: { left: 0, right: 0 }, visual: { left: 0, right: 0 } };
      for (const side of sides) {
        const antenna = base.observations.antennae[side], eye = base.observations.eyes[side];
        const acousticWeight = falloff(antenna, sender.position, this.options.acousticRadiusM), airflowWeight = falloff(antenna, sender.position, this.options.airflowRadiusM);
        sine[side] += emission.sine * acousticWeight; pulse[side] += emission.pulse * acousticWeight;
        carrier[side] += emission.carrier * acousticWeight; contribution.acoustic[side] = Math.abs(emission.carrier * acousticWeight);
        // The explicit compact support wing-flow proxy is blocked by intervening geometry.
        const delta = { x: sender.position.x - antenna.x, y: sender.position.y - antenna.y, z: sender.position.z - antenna.z }, d = distance(antenna, sender.position);
        const obstruction = d > 1e-8 ? world.raycast(antenna, delta, d + .0015, flyId) : null;
        if (!obstruction || obstruction.kind === 'fly' && obstruction.id === sender.fly.id) contribution.airflow[side] = emission.airflow * airflowWeight;
        airflow[side] += contribution.airflow[side];
        const visualDelta = { x: sender.position.x - eye.x, y: sender.position.y - eye.y, z: sender.position.z - eye.z }, visualDistance = distance(eye, sender.position);
        if (emission.flash > 0 && visualDistance > 1e-8 && visualDistance < this.options.flashRadiusM) {
          const hit = world.raycast(eye, visualDelta, visualDistance + .0015, flyId);
          // The procedural head's forward eye/antenna displacement supplies its physical facing direction.
          const fx = (base.observations.antennae.left.x + base.observations.antennae.right.x) / 2 - body.position.x;
          const fy = (base.observations.antennae.left.y + base.observations.antennae.right.y) / 2 - body.position.y;
          const fz = (base.observations.antennae.left.z + base.observations.antennae.right.z) / 2 - body.position.z;
          const facing = Math.max(0, (visualDelta.x * fx + visualDelta.y * fy + visualDelta.z * fz) / (visualDistance * Math.max(1e-12, Math.hypot(fx, fy, fz))));
          if (hit?.kind === 'fly' && hit.id === sender.fly.id) contribution.visual[side] = emission.flash * falloff(eye, sender.position, this.options.flashRadiusM) * facing;
        }
        flashes[side] += contribution.visual[side];
        if (sender.fly.sex !== body.fly.sex) partnerFlashes[side] += contribution.visual[side];
      }
      raw.set(sender.fly.id, contribution);
    }
    const auditory = { left: 0, right: 0 }, mechano = { left: 0, right: 0 }, visual = { left: 0, right: 0 };
    const acousticTotals = { left: 0, right: 0 };
    for (const v of raw.values()) for (const side of sides) acousticTotals[side] += v.acoustic[side];
    for (const side of sides) {
      const health = (1 - body.damage[side === 'left' ? 'antennaLeft' : 'antennaRight']) * headHealth;
      auditory[side] = clamp(saturate(acousticTotals[side], this.options.auditoryHalfSaturation) + saturate(airflow[side], this.options.airflowHalfSaturation)) * health;
      mechano[side] = clamp(valueAt(base.levels.mechano, side) + saturate(airflow[side], this.options.airflowHalfSaturation) * health);
      visual[side] = clamp(valueAt(base.levels.visual, side) + saturate(flashes[side], this.options.flashHalfSaturation) * headHealth);
    }
    const deliveries: CommunicationDelivery[] = [];
    for (const [sender, contribution] of raw) {
      const emission = this.#emissions.get(sender)!;
      for (const channel of ['acoustic', 'visual', 'airflow'] as const) {
        const values = { left: 0, right: 0 };
        for (const side of sides) {
          const health = (1 - body.damage[side === 'left' ? 'antennaLeft' : 'antennaRight']) * headHealth;
          if (channel === 'visual') values[side] = contribution.visual[side] * (visual[side] - Math.min(visual[side], valueAt(base.levels.visual, side))) / Math.max(1e-20, flashes[side]);
          else {
            const sum = saturate(acousticTotals[side], this.options.auditoryHalfSaturation) + saturate(airflow[side], this.options.airflowHalfSaturation), scale = sum > 1 ? 1 / sum : 1;
            values[side] = channel === 'acoustic' ? (acousticTotals[side] > 0 ? contribution.acoustic[side] / acousticTotals[side] * saturate(acousticTotals[side], this.options.auditoryHalfSaturation) : 0) * scale * health
              : (airflow[side] > 0 ? contribution.airflow[side] / airflow[side] * saturate(airflow[side], this.options.airflowHalfSaturation) : 0) * scale * health;
          }
        }
        const rawValue = channel === 'acoustic' ? emission.carrier * mean({ left: falloff(base.observations.antennae.left, senderPositions.get(sender)!, this.options.acousticRadiusM), right: falloff(base.observations.antennae.right, senderPositions.get(sender)!, this.options.acousticRadiusM) }) : mean(contribution[channel]);
        if (mean(contribution[channel]) <= 0 && mean(values) <= 0) continue;
        deliveries.push(Object.freeze({ sender, channel, rawValue, value: mean(values), left: values.left, right: values.right,
          units: channel === 'acoustic' ? 'signed modeled carrier a.u.; normalized auditory share' : channel === 'visual' ? 'emitted wing-reflectance flash a.u.; normalized visual increment' : 'near-field wing-flow a.u.; normalized auditory/Johnston share',
          detail: channel === 'acoustic' ? `Motor-gated engineering song: sine 160 Hz + pulsed 220 Hz (7/35 ms); sine=${emission.sine}; pulse=${emission.pulse}; receptor sample at ${this.#timeSeconds}s; not calibrated sound pressure`
            : channel === 'visual' ? 'Actual emitted motor-gated reflectance flash, eye-facing, distance-attenuated and ray-tested; visual receptor increment; not bioluminescence'
              : 'Motor-gated near-field airflow proxy delivered to existing auditory/Johnston sensory receptors; antenna/head health applied; uncalibrated airflow tuning, no fluid forces' }));
      }
    }
    const communication: CommunicationReception = Object.freeze({ schema: 1, timeSeconds: this.#timeSeconds, carrier: Object.freeze(carrier), sine: Object.freeze(sine), pulse: Object.freeze(pulse), airflow: Object.freeze(airflow), flashes: Object.freeze(flashes), deliveries: Object.freeze(deliveries), emissions, assumptions: COMMUNICATION_CHANNEL_ASSUMPTIONS });
    return { ...base, levels: { ...base.levels, auditory, mechano, visual }, reproduction: { ...base.reproduction, courtshipSong: auditory,
      partnerVisual: { left: clamp(base.reproduction.partnerVisual.left + (flashes.left > 0 ? partnerFlashes.left / flashes.left * saturate(flashes.left, this.options.flashHalfSaturation) * headHealth : 0)), right: clamp(base.reproduction.partnerVisual.right + (flashes.right > 0 ? partnerFlashes.right / flashes.right * saturate(flashes.right, this.options.flashHalfSaturation) * headHealth : 0)) } }, observations: { ...base.observations, acousticWingActivity: acousticTotals, communication } };
  }
}

export function communicationReception(sample: WorldSensorSample): CommunicationReception | undefined {
  return (sample as Partial<CommunicationSensorSample>).observations?.communication;
}
