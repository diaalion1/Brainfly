import type { CommunicationBackend, ScentField, Signal, Vec3 } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import { WORLD_SENSOR_DEFAULTS } from '../mapping/world-sensors.ts';
import type { WorldSensorSample } from '../mapping/world-sensors.ts';
import type { SensoryLevel } from '../mapping/sensory.ts';
import type { BodyState, WorldPhysics } from '../world/physics.ts';
import { REPRODUCTIVE_MOTOR_THRESHOLD } from '../reproduction/observer.ts';
import { communicationReception } from './channels.ts';
import type { CommunicationEmission } from './channels.ts';

export const COMMUNICATION_RESPONSE_THRESHOLDS = Object.freeze({ wingMotor: .05, reproductiveMotor: REPRODUCTIVE_MOTOR_THRESHOLD });

/** Supplemental delivery record; the frozen, source-only Signal contract stays unchanged. */
export type SignalExchange = Readonly<Omit<Signal, 'sender'> & {
  schema: 1; tick: number; sender: string | null; recipient: string; rawValue: number;
  units: string; detail: string; mode: string; segment: number; candidateSenders?: readonly string[];
}>;
export type DeliveredSignal = SignalExchange;
export type CommunicationSegment = Readonly<{ index: number; tick: number; reason: string; mode: string }>;
export type SignalAssociation = Readonly<{
  recipient: string; channel: Signal['channel']; exposures: number;
  wingCoincidences: number; reproductiveCoincidences: number; wingRate: number; reproductiveRate: number;
  wingWilson95: readonly [number, number]; reproductiveWilson95: readonly [number, number]; label: string;
  responseThresholds: typeof COMMUNICATION_RESPONSE_THRESHOLDS;
}>;
export type EnvelopeSpectrum = Readonly<{
  label: string; sampleCount: number; intervalMs: number; frequenciesHz: readonly number[]; power: readonly number[];
  firstTick: number; lastTick: number; mode: string;
}>;
export type CommunicationSample = Readonly<{
  tick: number; segment: number; mode: string; recipient: string;
  channels: Readonly<Record<Signal['channel'], number>>; receivedWingEnvelope: number; wingMotor: number; reproductiveMotor: number;
  receivedCarrier?: number; receivedSine?: number; receivedPulse?: number; sourceTimeSeconds?: number;
}>;
export type ObservedEmission = CommunicationEmission & Readonly<{ tick: number; segment: number; mode: string }>;
export type EnvelopeSpectrogram = Readonly<{
  label: string; windowSamples: number; omittedWindows: number; frames: readonly EnvelopeSpectrum[];
}>;
type EnvelopeSample = Readonly<{ tick: number; value: number; mode: string }>;
type AssociationCount = { recipient: string; channel: Signal['channel']; exposures: number; wings: number; reproductive: number };
const sides = ['left', 'right'] as const;
const separation = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const bilateral = (level: SensoryLevel | undefined, side: 'left' | 'right'): number => typeof level === 'number' ? level : level?.[side] ?? 0;
const mean = (left: number, right: number): number => (left + right) / 2;
const wingEnvelope = (body: BodyState): number => mean(Math.abs(body.motors.wingLeft) * (1 - body.damage.wingLeft), Math.abs(body.motors.wingRight) * (1 - body.damage.wingRight));

/** Descriptive binomial interval, not evidence of independence or causal communication. */
export function wilson95(successes: number, trials: number): readonly [number, number] {
  integer(trials, 'association samples', 1); integer(successes, 'association successes', 0, trials);
  const z = 1.959963984540054, square = z * z, fraction = successes / trials, denominator = 1 + square / trials;
  const center = (fraction + square / (2 * trials)) / denominator;
  const margin = z * Math.sqrt(fraction * (1 - fraction) / trials + square / (4 * trials * trials)) / denominator;
  return Object.freeze([Math.max(0, center - margin), Math.min(1, center + margin)]);
}

/** Read-only RAM study observations. Capture is called only at an actual sensory sampling boundary. */
export class CommunicationStudy {
  #records: SignalExchange[] = [];
  #segments: CommunicationSegment[] = [];
  #envelopes = new Map<string, EnvelopeSample[]>();
  #samples = new Map<string, CommunicationSample[]>();
  #transmissions: ObservedEmission[] = [];
  #transmissionDrops = 0;
  #sampleDrops = 0;
  #associations = new Map<string, AssociationCount>();
  #dropped = 0;
  #total = 0;
  #segment = 0;
  #lastTick: number | null = null;
  #lastMode: string | null = null;
  readonly #capacity: number;
  readonly #acousticRadiusM: number;
  readonly #airflowRadiusM: number;
  readonly #includeAirflow: boolean;
  readonly #tickMs: number;

  constructor(options: { capacity?: number; acousticRadiusM?: number; airflowRadiusM?: number; includeAirflow?: boolean; tickMs?: number } = {}) {
    this.#capacity = integer(options.capacity ?? 2048, 'signal log capacity', 1, 2048);
    this.#acousticRadiusM = finite(options.acousticRadiusM ?? WORLD_SENSOR_DEFAULTS.acousticRadiusM, 'study acoustic radius m', 1e-12, 100);
    this.#airflowRadiusM = finite(options.airflowRadiusM ?? .004, 'study airflow proxy radius m', 1e-12, 100);
    this.#includeAirflow = options.includeAirflow ?? true;
    this.#tickMs = finite(options.tickMs ?? 1, 'study neural tick ms', 1e-9, 1000);
  }

  capture(tick: number, world: Pick<WorldPhysics, 'bodies'>, scent: Pick<ScentField, 'snapshot'>, samples: ReadonlyMap<string, WorldSensorSample>, mode: string): void {
    integer(tick, 'signal capture tick');
    if (this.#lastMode !== null && mode !== this.#lastMode) this.segment(tick, 'mode-changed', mode);
    if (this.#lastTick !== null && tick < this.#lastTick) throw new ContractError('COMMUNICATION_TIME', 'Segment the communication log before resetting its tick');
    if (this.#lastTick === tick) return;
    this.#lastTick = tick; this.#lastMode = mode;
    const bodies = world.bodies(), currentIds = new Set(bodies.map(body => body.fly.id)), paint = scent.snapshot().paint;
    const dynamicEmissions = [...samples.values()].map(communicationReception).find(value => value !== undefined)?.emissions ?? [];
    for (const emission of dynamicEmissions) {
      this.#transmissions.push(Object.freeze({ ...emission, tick, segment: this.#segment, mode }));
      if (this.#transmissions.length > 2048) { this.#transmissions.shift(); this.#transmissionDrops++; }
    }
    for (const id of this.#envelopes.keys()) if (!currentIds.has(id)) { this.#envelopes.delete(id); this.#samples.delete(id); }
    for (const [key, count] of this.#associations) if (!currentIds.has(count.recipient)) this.#associations.delete(key);
    for (const recipient of bodies) {
      const sample = samples.get(recipient.fly.id); if (!sample) continue;
      const dynamic = communicationReception(sample);
      const observed = sample.observations, positiveChannels = new Set<Signal['channel']>();
      const channels = { chemical: 0, acoustic: 0, visual: 0, airflow: 0 };
      const append = (record: Omit<SignalExchange, 'schema' | 'tick' | 'recipient' | 'mode' | 'segment'>): void => {
        this.#append({ schema: 1, tick, recipient: recipient.fly.id, mode, segment: this.#segment, ...record });
        if (record.value > 0) positiveChannels.add(record.channel);
        channels[record.channel] += record.value;
      };
      // Untagged advected parcels cannot identify the emitter that supplied a sample.
      const concentrations = observed.olfactoryConcentrations;
      const totals = { left: Object.values(concentrations.left).reduce((a, b) => a + b, 0), right: Object.values(concentrations.right).reduce((a, b) => a + b, 0) };
      const chemicals = [...new Set([...Object.keys(concentrations.left), ...Object.keys(concentrations.right)])].sort();
      for (const chemical of chemicals) {
        const left = concentrations.left[chemical] ?? 0, right = concentrations.right[chemical] ?? 0, rawValue = mean(left, right);
        if (rawValue <= 0) continue;
        const candidates = [...new Set([...paint.filter(entry => entry.chemical === chemical && entry.amount > 0 && currentIds.has(entry.fly)).map(entry => entry.fly), ...dynamicEmissions.filter(entry => entry.chemical === chemical && entry.chemicalRate > 0 && currentIds.has(entry.sender)).map(entry => entry.sender)])].sort();
        append({ sender: null, channel: 'chemical', rawValue,
          value: mean(totals.left > 0 ? left / totals.left * bilateral(sample.levels.olfactory, 'left') : 0, totals.right > 0 ? right / totals.right * bilateral(sample.levels.olfactory, 'right') : 0),
          units: 'raw arbitrary mass/m³; value normalized olfactory share', detail: `${chemical}: actual mean antennal concentration; parcel origin untracked; painted flies${dynamic ? ' and motor-gated emitters' : ''} are candidates only`, candidateSenders: candidates });
      }
      if (dynamic) {
        for (const delivery of dynamic.deliveries) append({ sender: delivery.sender, channel: delivery.channel, rawValue: delivery.rawValue, value: delivery.value, units: delivery.units, detail: delivery.detail });
      } else {
      const contributions = new Map<string, { left: number; right: number }>(), acousticTotals = { left: 0, right: 0 };
      for (const sender of bodies) {
        if (sender.fly.id === recipient.fly.id) continue;
        const activity = wingEnvelope(sender), contribution = { left: 0, right: 0 };
        for (const side of sides) {
          contribution[side] = activity * Math.max(0, 1 - separation(observed.antennae[side], sender.position) / this.#acousticRadiusM) ** 2;
          acousticTotals[side] += contribution[side];
        }
        contributions.set(sender.fly.id, contribution);
      }
      const acousticResolved = sides.every(side => Math.abs(acousticTotals[side] - observed.acousticWingActivity[side]) <= 1e-9 * Math.max(1, observed.acousticWingActivity[side]));
      if (!acousticResolved && mean(observed.acousticWingActivity.left, observed.acousticWingActivity.right) > 0) append({ sender: null, channel: 'acoustic',
        rawValue: mean(observed.acousticWingActivity.left, observed.acousticWingActivity.right), value: mean(bilateral(sample.levels.auditory, 'left'), bilateral(sample.levels.auditory, 'right')),
        units: 'raw wing actuator envelope; value normalized auditory activity', detail: 'Actual sampled aggregate wing activity envelope; sender unavailable because current geometry or radius does not reconstruct the sample' });
      for (const sender of bodies) {
        if (sender.fly.id === recipient.fly.id) continue;
        const activity = wingEnvelope(sender);
        const contribution = contributions.get(sender.fly.id)!;
        const rawValue = mean(contribution.left, contribution.right);
        if (acousticResolved && rawValue > 0) append({ sender: sender.fly.id, channel: 'acoustic', rawValue,
          value: mean(observed.acousticWingActivity.left > 0 ? contribution.left / observed.acousticWingActivity.left * bilateral(sample.levels.auditory, 'left') : 0,
            observed.acousticWingActivity.right > 0 ? contribution.right / observed.acousticWingActivity.right * bilateral(sample.levels.auditory, 'right') : 0),
          units: 'raw wing actuator envelope; value normalized auditory share', detail: 'Source-resolved modeled antenna wing activity envelope; no pressure, pulse/sine song, or intention inferred' });
        const visible = observed.courtshipPartners.find(partner => partner.id === sender.fly.id)?.visual ?? 0;
        if (visible > 0) append({ sender: sender.fly.id, channel: 'visual', value: visible, rawValue: visible,
          units: 'normalized visibility proxy', detail: 'Illuminated ray-verified partner visibility; no authored flashes or intention inferred' });
        const airflow = activity * Math.max(0, 1 - separation(recipient.position, sender.position) / this.#airflowRadiusM) ** 2;
        if (this.#includeAirflow && airflow > 0) append({ sender: sender.fly.id, channel: 'airflow', value: airflow, rawValue: airflow,
          units: 'arbitrary wing envelope proxy', detail: 'Modeled near-field envelope; no receptor mapping yet; no fluid forces or inferred mechanoreceptor response' });
      }
      }
      // Include actual zero samples; sparse positive-only rows would fabricate the spectrum.
      const envelope = this.#envelopes.get(recipient.fly.id) ?? [];
      envelope.push(Object.freeze({ tick, value: mean(observed.acousticWingActivity.left, observed.acousticWingActivity.right), mode }));
      if (envelope.length > 256) envelope.shift(); this.#envelopes.set(recipient.fly.id, envelope);
      const history = this.#samples.get(recipient.fly.id) ?? [];
      history.push(Object.freeze({ tick, segment: this.#segment, mode, recipient: recipient.fly.id, channels: Object.freeze(channels), receivedWingEnvelope: mean(observed.acousticWingActivity.left, observed.acousticWingActivity.right), wingMotor: wingEnvelope(recipient), reproductiveMotor: recipient.motors.reproductive,
        ...(dynamic ? { receivedCarrier: mean(dynamic.carrier.left, dynamic.carrier.right), receivedSine: mean(dynamic.sine.left, dynamic.sine.right), receivedPulse: mean(dynamic.pulse.left, dynamic.pulse.right), sourceTimeSeconds: dynamic.timeSeconds } : {}) }));
      if (history.length > 256) { history.shift(); this.#sampleDrops++; } this.#samples.set(recipient.fly.id, history);
      for (const channel of positiveChannels) {
        const key = JSON.stringify([recipient.fly.id, channel]), count = this.#associations.get(key) ?? { recipient: recipient.fly.id, channel, exposures: 0, wings: 0, reproductive: 0 };
        count.exposures++; if (wingEnvelope(recipient) > COMMUNICATION_RESPONSE_THRESHOLDS.wingMotor) count.wings++; if (recipient.motors.reproductive > COMMUNICATION_RESPONSE_THRESHOLDS.reproductiveMotor) count.reproductive++;
        this.#associations.set(key, count);
      }
    }
  }

  records(): readonly SignalExchange[] { return Object.freeze([...this.#records]); }
  transmissions(): readonly ObservedEmission[] { return Object.freeze([...this.#transmissions]); }
  transmissionStats(): Readonly<{ retained: number; dropped: number; capacity: number }> { return Object.freeze({ retained: this.#transmissions.length, dropped: this.#transmissionDrops, capacity: 2048 }); }
  /** Dense actual sampling boundaries, including zero exposure. Current segment only. */
  samples(recipient?: string): readonly CommunicationSample[] {
    return Object.freeze((recipient ? [...(this.#samples.get(recipient) ?? [])] : [...this.#samples.values()].flat()).sort((a, b) => a.tick - b.tick || a.recipient.localeCompare(b.recipient)));
  }
  sampleStats(): Readonly<{ retained: number; dropped: number; perFlyCapacity: number; scope: string }> {
    return Object.freeze({ retained: this.samples().length, dropped: this.#sampleDrops, perFlyCapacity: 256, scope: 'Current segment and live recipients only; reset, replacement and removal clear their analysis histories' });
  }
  stats(): Readonly<{ dropped: number; total: number }> { return Object.freeze({ dropped: this.#dropped, total: this.#total }); }
  study(): ReturnType<CommunicationBackend['study']> { return { status: 'ready', label: 'Statistical inference', hypotheses: Object.freeze([]) }; }
  associations(): readonly SignalAssociation[] {
    return Object.freeze([...this.#associations.values()].map(count => Object.freeze({ recipient: count.recipient, channel: count.channel, exposures: count.exposures,
      wingCoincidences: count.wings, reproductiveCoincidences: count.reproductive, wingRate: count.wings / count.exposures, reproductiveRate: count.reproductive / count.exposures,
      wingWilson95: wilson95(count.wings, count.exposures), reproductiveWilson95: wilson95(count.reproductive, count.exposures),
      responseThresholds: COMMUNICATION_RESPONSE_THRESHOLDS,
      label: `Same-sample motor coincidence: wing >${COMMUNICATION_RESPONSE_THRESHOLDS.wingMotor}, reproductive >${COMMUNICATION_RESPONSE_THRESHOLDS.reproductiveMotor}; not causal meaning. Descriptive binomial 95% intervals assume independent samples; successive neural samples may be correlated.` })));
  }
  segments(): readonly CommunicationSegment[] { return Object.freeze([...this.#segments]); }

  segment(tick: number, reason: string, mode: string): void {
    integer(tick, 'signal segment tick');
    if (!reason || reason.length > 512) throw new ContractError('COMMUNICATION_SEGMENT', 'Segment reason must contain 1–512 characters');
    this.#segment++; this.#segments.push(Object.freeze({ index: this.#segment, tick, reason, mode }));
    if (this.#segments.length > 128) this.#segments.shift();
    this.#envelopes.clear(); this.#samples.clear(); this.#associations.clear(); this.#lastTick = null; this.#lastMode = mode;
  }

  envelopeSpectrum(recipient: string, maxSamples = 64): EnvelopeSpectrum | null {
    integer(maxSamples, 'envelope spectrum samples', 8, 256);
    return this.#spectrum((this.#envelopes.get(recipient) ?? []).slice(-maxSamples));
  }

  carrierSpectrum(recipient: string, maxSamples = 64): EnvelopeSpectrum | null {
    integer(maxSamples, 'carrier spectrum samples', 8, 256);
    const samples = this.samples(recipient).filter(sample => sample.receivedCarrier !== undefined).slice(-maxSamples);
    const spectrum = this.#spectrum(samples.map(sample => ({ tick: sample.tick, mode: sample.mode, value: sample.receivedCarrier! })));
    if (!spectrum) return null;
    const nyquist = 500 / spectrum.intervalMs;
    return Object.freeze({ ...spectrum, label: `Actual sampled engineering song carrier; Nyquist ${nyquist.toFixed(1)} Hz. ${nyquist < 220 ? 'Under-sampled: 160/220 Hz source carriers may alias; no intermediate waveform reconstructed.' : 'Sampling resolves prescribed 160/220 Hz source frequencies; source waveform remains uncalibrated.'}` });
  }

  envelopeSpectrogram(recipient: string, windowSamples = 16): EnvelopeSpectrogram {
    integer(windowSamples, 'spectrogram window samples', 8, 64);
    const samples = this.#envelopes.get(recipient) ?? [], frames: EnvelopeSpectrum[] = [];
    let omittedWindows = 0;
    for (let end = windowSamples; end <= samples.length; end += Math.max(1, Math.floor(windowSamples / 2))) {
      const frame = this.#spectrum(samples.slice(end - windowSamples, end));
      if (frame) frames.push(frame); else omittedWindows++;
    }
    return Object.freeze({ label: 'Received wing activity envelope spectrogram; actual uniform windows only, no carrier, pulse/sine song or interpolated samples', windowSamples, omittedWindows, frames: Object.freeze(frames) });
  }

  #spectrum(samples: readonly EnvelopeSample[]): EnvelopeSpectrum | null {
    if (samples.length < 8) return null;
    const tickInterval = samples[1]!.tick - samples[0]!.tick;
    if (tickInterval <= 0 || samples.some((sample, i) => i > 0 && sample.tick - samples[i - 1]!.tick !== tickInterval)) return null;
    const n = samples.length, average = samples.reduce((sum, sample) => sum + sample.value, 0) / n, intervalMs = tickInterval * this.#tickMs;
    const frequenciesHz: number[] = [], power: number[] = [];
    for (let frequency = 0; frequency <= Math.floor(n / 2); frequency++) {
      let real = 0, imaginary = 0;
      for (let sample = 0; sample < n; sample++) {
        const angle = 2 * Math.PI * frequency * sample / n, value = samples[sample]!.value - average;
        real += value * Math.cos(angle); imaginary -= value * Math.sin(angle);
      }
      frequenciesHz.push(frequency * 1000 / (intervalMs * n)); power.push((real * real + imaginary * imaginary) / (n * n));
    }
    return Object.freeze({ label: 'Neural-time sampled activity-envelope spectrum; no pulse/sine song or carrier acoustics reconstructed', sampleCount: n, intervalMs,
      frequenciesHz: Object.freeze(frequenciesHz), power: Object.freeze(power), firstTick: samples[0]!.tick, lastTick: samples.at(-1)!.tick, mode: samples.at(-1)!.mode });
  }

  #append(record: SignalExchange): void {
    this.#records.push(Object.freeze({ ...record, ...(record.candidateSenders ? { candidateSenders: Object.freeze([...record.candidateSenders]) } : {}) }));
    this.#total++; if (this.#records.length > this.#capacity) { this.#records.shift(); this.#dropped++; }
  }
}
