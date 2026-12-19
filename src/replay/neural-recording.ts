import type { Mode, Modulators } from '../contracts.ts';
import type { LIFParameters } from '../brain/lif.ts';
import type { ReproductiveConfig } from '../reproduction/neural.ts';
import { integer } from '../foundation.ts';

/** Supplemental study format, not a live-state restore or a BrainBackend v1 change. */
export type NeuralRecordingOptions = Readonly<{ maxBytes?: number; snapshotEveryTicks?: number }>;
export type NeuralRecordingMetadata = Readonly<{
  mode: Mode; badge: string; release: string; scope: string; neuronCount: number; edgeCount: number;
  synapseSites: number; seed: number; tickMs: number; startTick: number; baselineHash: string; assetHash: string | null;
  neuronIds: BigUint64Array; roles: Uint8Array; transmitters: Uint8Array;
}>;
export type NeuralStateSnapshot = Readonly<{
  membraneMV: Float64Array; synapticMV: Float64Array; refractoryUntilMs: Float64Array;
  lastSpikeTick: Float64Array; cumulativeSpikeCounts: Uint32Array; firingRateHz: Float64Array;
  externalCurrentNA: Float64Array;
  heldInput: readonly Readonly<{ index: number; currentNA: number }>[];
  scheduledInput: readonly Readonly<{ tick: number; receptors: readonly Readonly<{ index: number; currentNA: number }>[] }>[];
  perturbations: readonly Readonly<{ index: number; value: number; endTick: number }>[];
  silencedUntilTick: readonly Readonly<{ index: number; endTick: number }>[];
  delayedSpikeRing: readonly (readonly number[])[]; delayTicks: number;
  modulators: Modulators; reproduction: ReproductiveConfig; parameters: LIFParameters;
}>;
/** Complete sparse working-minus-installed-baseline state at this event.
 * Every omitted edge equals its installed baseline. Edge IDs are CSR offsets.
 * These owned arrays are copies, never aliases of neural working/baseline buffers.
 */
export type NeuralWeightSnapshot = Readonly<{
  baselineHash: string; workingHash: string; changedSynapses: number;
  edgeIndices: Uint32Array; sourceIndices: Uint32Array; targetIndices: Uint32Array;
  baselineMV: Float32Array; workingMV: Float32Array;
}>;
export type NeuralCaptureEvent = Readonly<{
  sequence: number; tick: number; reason: 'start' | 'tick' | 'plasticity' | 'reset' | 'stop';
  spikes?: Uint32Array; state?: NeuralStateSnapshot; weights?: NeuralWeightSnapshot;
}>;
export type NeuralRecordingStatus = Readonly<{
  available: boolean; active: boolean; truncated: boolean; reason: string | null;
  firstTick: number | null; lastCompleteTick: number | null; events: number; snapshots: number;
  exactSpikeTicks: number; spikeEvents: number; weightSnapshots: number;
  estimatedPayloadBytes: number; maxBytes: number; snapshotEveryTicks: number;
}>;
export type NeuralRecording = Readonly<{
  schema: 'brainfly-full-neural-study-v1'; capturedAt: string; metadata: NeuralRecordingMetadata;
  status: NeuralRecordingStatus; coverage: readonly string[]; events: readonly NeuralCaptureEvent[];
}>;

const COVERAGE = Object.freeze([
  'Every neuron is included in each actual state snapshot. Snapshot cadence is declared; states between snapshots are not invented.',
  'Every simulated tick in the captured interval has exact emitted spike indices, including empty spike ticks. No raster ring sampling or interpolation.',
  'Complete sparse working-minus-installed-baseline snapshots are recorded at start, each plasticity application, reset and stop. Unlisted CSR edges equal baseline.',
  'All-neuron membrane, synaptic state, refractory deadlines, last-spike ticks, cumulative counts, rate EMA and held external current are actual backend copies. Delayed emission ring, scheduled inputs, experimental perturbations, modulators, reproduction and uniform parameters are also captured.',
  'Negative infinity in lastSpikeTick means never spiked and serializes as null. No live state import or learned-memory restoration API exists.',
  'The payload-byte budget is conservative bookkeeping, not a JavaScript heap limit. Export/worker copies and JSON/CSV serialization use additional temporary memory. Resource exhaustion stops capture visibly; it never drops an event and continues.',
  'This neural study is separate from stored visual/world replay. It does not contain complete physics/field state or a resumable plasticity-history checkpoint, and is not a cryptographic authenticity claim.',
]);

function payloadBytes(value: unknown): number {
  if (ArrayBuffer.isView(value)) return value.byteLength + 64;
  if (Array.isArray(value)) return 32 + value.reduce((sum, item) => sum + payloadBytes(item), 0);
  if (value && typeof value === 'object') return 64 + Object.entries(value).reduce((sum, [key, item]) => sum + key.length * 2 + payloadBytes(item), 0);
  return typeof value === 'string' ? value.length * 2 + 16 : 16;
}

/** Worker-owned bounded history. It accepts only detached observation copies. */
export class NeuralRecorder {
  #metadata: NeuralRecordingMetadata; #capturedAt = new Date().toISOString();
  #events: NeuralCaptureEvent[] = []; #active = true; #truncated = false; #reason: string | null = null;
  #bytes = 0; #lastCompleteTick: number; #snapshotEveryTicks: number; #maxBytes: number;
  #snapshots = 0; #exactSpikeTicks = 0; #spikeEvents = 0; #weightSnapshots = 0;
  constructor(metadata: NeuralRecordingMetadata, options: NeuralRecordingOptions = {}) {
    this.#metadata = metadata; this.#lastCompleteTick = metadata.startTick;
    this.#snapshotEveryTicks = integer(options.snapshotEveryTicks ?? 100, 'neural snapshot interval ticks', 1, 100000);
    this.#maxBytes = integer(options.maxBytes ?? 64 * 1024 * 1024, 'neural payload budget bytes', 1024, 256 * 1024 * 1024);
    this.#bytes = payloadBytes(metadata) + payloadBytes(COVERAGE) + 4096;
    if (this.#bytes > this.#maxBytes) this.truncate('Neural metadata exceeds the selected payload budget; no neural samples captured.');
  }
  get active(): boolean { return this.#active; }
  wantsSnapshot(tick: number): boolean { return (tick - this.#metadata.startTick) % this.#snapshotEveryTicks === 0; }
  /** Check predictable typed payload before copying the full neuron/weight arrays. */
  canFit(minimumBytes: number): boolean {
    if (!this.#active) return false;
    if (this.#bytes + minimumBytes > this.#maxBytes) { this.truncate('Neural payload budget reached; capture stopped before the next complete event.'); return false; }
    return true;
  }
  truncate(reason: string): void { this.#active = false; this.#truncated = true; this.#reason = reason; }
  append(event: Omit<NeuralCaptureEvent, 'sequence'>): boolean {
    if (!this.#active) return false;
    integer(event.tick, 'neural capture tick', this.#lastCompleteTick);
    const next = { ...event, sequence: this.#events.length }, bytes = payloadBytes(next);
    if (!this.canFit(bytes)) return false;
    this.#events.push(next); this.#bytes += bytes; this.#lastCompleteTick = event.tick;
    if (event.state) this.#snapshots++; if (event.weights) this.#weightSnapshots++;
    if (event.spikes) { this.#exactSpikeTicks++; this.#spikeEvents += event.spikes.length; }
    return true;
  }
  stop(): NeuralRecordingStatus { this.#active = false; if (!this.#reason) this.#reason = 'Stopped by user.'; return this.status(); }
  status(): NeuralRecordingStatus {
    return { available: true, active: this.#active, truncated: this.#truncated, reason: this.#reason,
      firstTick: this.#events[0]?.tick ?? null, lastCompleteTick: this.#events.length ? this.#lastCompleteTick : null,
      events: this.#events.length, snapshots: this.#snapshots, exactSpikeTicks: this.#exactSpikeTicks, spikeEvents: this.#spikeEvents, weightSnapshots: this.#weightSnapshots,
      estimatedPayloadBytes: this.#bytes, maxBytes: this.#maxBytes, snapshotEveryTicks: this.#snapshotEveryTicks };
  }
  snapshot(): NeuralRecording {
    return structuredClone({ schema: 'brainfly-full-neural-study-v1' as const, capturedAt: this.#capturedAt,
      metadata: this.#metadata, status: this.status(), coverage: COVERAGE, events: this.#events });
  }
}

export function neuralRecordingJSON(recording: NeuralRecording): string {
  return JSON.stringify(recording, (_key, value: unknown) => {
    if (typeof value === 'bigint') return value.toString();
    if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number | bigint>, item => typeof item === 'bigint' ? item.toString() : Number.isFinite(item) ? item : null);
    return value;
  });
}

const csv = (value: unknown): string => { const text = value === null || value === undefined ? '' : String(value); return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
/** Chunked CSV parts can be passed straight to new Blob(parts). No giant joined string. */
export function neuralRecordingCSV(recording: NeuralRecording): BlobPart[] {
  const parts: BlobPart[] = ['kind,sequence,tick,index,neuron_id,membrane_mV,synaptic_mV,refractory_until_ms,last_spike_tick,cumulative_spikes,rate_Hz,external_current_nA,edge_index,source_index,target_index,baseline_mV,working_mV,delta_mV,context_json\r\n'];
  let chunk = '';
  const row = (values: unknown[]): void => { chunk += Array.from({ length: 19 }, (_, index) => csv(values[index])).join(',') + '\r\n'; if (chunk.length > 262144) { parts.push(chunk); chunk = ''; } };
  row(['metadata', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', neuralRecordingJSON({ ...recording, events: [] })]);
  for (const event of recording.events) {
    row(['event', event.sequence, event.tick, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', JSON.stringify({ reason: event.reason, spikeCount: event.spikes?.length ?? null, changedSynapses: event.weights?.changedSynapses ?? null })]);
    if (event.state) {
      const s = event.state;
      row(['context', event.sequence, event.tick, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', JSON.stringify({ heldInput: s.heldInput, scheduledInput: s.scheduledInput, perturbations: s.perturbations, silencedUntilTick: s.silencedUntilTick, delayedSpikeRing: s.delayedSpikeRing, delayTicks: s.delayTicks, modulators: s.modulators, reproduction: s.reproduction, parameters: s.parameters })]);
      for (let index = 0; index < recording.metadata.neuronCount; index++) row(['neuron', event.sequence, event.tick, index, recording.metadata.neuronIds[index], s.membraneMV[index], s.synapticMV[index], s.refractoryUntilMs[index], Number.isFinite(s.lastSpikeTick[index]) ? s.lastSpikeTick[index] : null, s.cumulativeSpikeCounts[index], s.firingRateHz[index], s.externalCurrentNA[index]]);
    }
    if (event.spikes) for (const index of event.spikes) row(['spike', event.sequence, event.tick, index, recording.metadata.neuronIds[index]]);
    if (event.weights) {
      const w = event.weights;
      row(['weight-state', event.sequence, event.tick, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', JSON.stringify({ baselineHash: w.baselineHash, workingHash: w.workingHash, changedSynapses: w.changedSynapses, omittedEdges: 'equal installed baseline' })]);
      for (let i = 0; i < w.edgeIndices.length; i++) row(['weight', event.sequence, event.tick, '', '', '', '', '', '', '', '', '', w.edgeIndices[i], w.sourceIndices[i], w.targetIndices[i], w.baselineMV[i], w.workingMV[i], w.workingMV[i] - w.baselineMV[i]]);
    }
  }
  if (chunk) parts.push(chunk); return parts;
}
