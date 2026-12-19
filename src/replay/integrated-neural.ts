import type { Mode, MotorChannels } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import type { NeuralStateSnapshot, NeuralWeightSnapshot } from './neural-recording.ts';
import type { CapturedState } from './recording.ts';

type Numeric = Float64Array | Float32Array | Uint32Array | Uint8Array | BigUint64Array;
export type EncodedNumeric = Readonly<{ type: 'f64' | 'f32' | 'u32' | 'u8' | 'u64'; length: number; base64: string; encoding?: 'rle' }>;
export type NeuralReplayMetadata = Readonly<{
  brainId: string; mode: Mode; badge: string; seed: number; neuronCount: number; edgeCount: number;
  tickMs: number; release: string; scope: string; assetHash: string | null;
  neuronIds: EncodedNumeric; roles: EncodedNumeric; transmitters: EncodedNumeric;
}>;
type ArrayChannels = 'membraneMV' | 'synapticMV' | 'refractoryUntilMs' | 'lastSpikeTick' | 'cumulativeSpikeCounts' | 'firingRateHz' | 'externalCurrentNA';
export type EncodedNeuralState = Omit<NeuralStateSnapshot, ArrayChannels> & Readonly<Record<ArrayChannels, EncodedNumeric>>;
export type EncodedNeuralWeights = Omit<NeuralWeightSnapshot, 'edgeIndices' | 'sourceIndices' | 'targetIndices' | 'baselineMV' | 'workingMV'> & Readonly<Record<'edgeIndices' | 'sourceIndices' | 'targetIndices' | 'baselineMV' | 'workingMV', EncodedNumeric>>;
export type NeuralReplaySnapshot = Readonly<{ tick: number; motors: MotorChannels; spikes: readonly number[]; state: EncodedNeuralState; weights: EncodedNeuralWeights }>;
export type NeuralReplayPacket = Readonly<{ schema: 'brainfly-integrated-neural-v1'; metadata: Readonly<Record<string, NeuralReplayMetadata>>; brains: Readonly<Record<string, NeuralReplaySnapshot>> }>;
export type NeuralReplayCapture = Readonly<{ captured: true; packet: NeuralReplayPacket; estimatedBytes: number }> | Readonly<{ captured: false; reason: string }>;

const WIDTH = { f64: 8, f32: 4, u32: 4, u8: 1, u64: 8 } as const;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function numericPlan(value: Numeric): { type: EncodedNumeric['type']; width: number; runs: number; bytes: number; rle: boolean } {
  const type = value instanceof Float64Array ? 'f64' : value instanceof Float32Array ? 'f32' : value instanceof Uint32Array ? 'u32' : value instanceof BigUint64Array ? 'u64' : 'u8';
  const width = WIDTH[type], words = width > 1 ? new Uint32Array(value.buffer, value.byteOffset, value.byteLength / 4) : null;
  let runs = value.length ? 1 : 0;
  for (let at = 1; at < value.length; at++) {
    const same = width === 1 ? value[at] === value[at - 1] : width === 4 ? words![at] === words![at - 1] : words![at * 2] === words![at * 2 - 2] && words![at * 2 + 1] === words![at * 2 - 1];
    if (!same) runs++;
  }
  const rleBytes = runs * (4 + width), rle = rleBytes < value.byteLength;
  return { type, width, runs, bytes: rle ? rleBytes : value.byteLength, rle };
}

/** Exact chosen payload size plus conservative JSON bookkeeping, without copies. */
export function numericEncodingByteEstimate(value: Numeric): number { return Math.ceil(numericPlan(value).bytes / 3) * 8 + 192; }

/** Canonical little-endian binary, optionally exact repeated numeric words.
 * IEEE bits (including signed zero and never-spiked infinity) are never rounded.
 */
export function encodeNumeric(value: Numeric): EncodedNumeric {
  const { type, width, bytes: payloadBytes, rle } = numericPlan(value);
  let bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (rle) {
    const packed = new Uint8Array(payloadBytes), view = new DataView(packed.buffer); let out = 0, start = 0;
    while (start < value.length) {
      let end = start + 1;
      while (end < value.length) {
        let same = true; for (let at = 0; at < width; at++) if (bytes[end * width + at] !== bytes[start * width + at]) { same = false; break; }
        if (!same) break; end++;
      }
      view.setUint32(out, end - start, true); out += 4;
      for (let at = 0; at < width; at++) packed[out + at] = bytes[start * width + (LITTLE_ENDIAN ? at : width - at - 1)];
      out += width; start = end;
    }
    bytes = packed;
  } else if (!LITTLE_ENDIAN && width > 1) {
    bytes = bytes.slice();
    for (let at = 0; at < bytes.length; at += width) bytes.subarray(at, at + width).reverse();
  }
  let binary = '';
  for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return Object.freeze({ type, length: value.length, base64: btoa(binary), ...(rle ? { encoding: 'rle' as const } : {}) });
}

export function decodeNumeric(value: EncodedNumeric): Numeric {
  if (!value || !Object.hasOwn(WIDTH, value.type)) throw new ContractError('REPLAY_NEURAL', 'Unknown recorded numeric encoding');
  integer(value.length, 'recorded numeric length', 0, 100000000);
  const width = WIDTH[value.type], expected = value.length * width;
  if (expected > 64 * 1024 * 1024) throw new ContractError('REPLAY_NEURAL', 'Recorded numeric expansion exceeds the 64 MiB per-array limit');
  if (value.encoding !== undefined && value.encoding !== 'rle') throw new ContractError('REPLAY_NEURAL', 'Unknown recorded numeric compression');
  if (typeof value.base64 !== 'string' || (value.encoding === 'rle' ? value.base64.length > Math.ceil(expected / 3) * 4 : value.base64.length !== Math.ceil(expected / 3) * 4) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.base64)) throw new ContractError('REPLAY_NEURAL', 'Malformed recorded numeric bytes');
  const binary = atob(value.base64), packed = Uint8Array.from(binary, character => character.charCodeAt(0));
  let bytes: Uint8Array<ArrayBuffer>;
  if (value.encoding === 'rle') {
    if (!packed.length || packed.length >= expected || packed.length % (4 + width)) throw new ContractError('REPLAY_NEURAL', 'Malformed recorded numeric runs');
    // Validate every run before allocating the expanded buffer.
    const view = new DataView(packed.buffer); let total = 0;
    for (let at = 0; at < packed.length; at += 4 + width) { const count = view.getUint32(at, true); if (!count || total + count > value.length) throw new ContractError('REPLAY_NEURAL', 'Recorded numeric runs exceed declared length'); total += count; }
    if (total !== value.length) throw new ContractError('REPLAY_NEURAL', 'Recorded numeric runs do not cover declared length');
    bytes = new Uint8Array(expected); let out = 0;
    for (let at = 0; at < packed.length; at += 4 + width) { const count = view.getUint32(at, true), word = packed.subarray(at + 4, at + 4 + width); for (let repeat = 0; repeat < count; repeat++) { bytes.set(word, out); out += width; } }
  } else {
    if (packed.length !== expected) throw new ContractError('REPLAY_NEURAL', 'Recorded numeric length differs from payload'); bytes = packed;
  }
  if (!LITTLE_ENDIAN && WIDTH[value.type] > 1) for (let at = 0; at < bytes.length; at += WIDTH[value.type]) bytes.subarray(at, at + WIDTH[value.type]).reverse();
  if (value.type === 'f64') return new Float64Array(bytes.buffer);
  if (value.type === 'f32') return new Float32Array(bytes.buffer);
  if (value.type === 'u32') return new Uint32Array(bytes.buffer);
  if (value.type === 'u64') return new BigUint64Array(bytes.buffer);
  return bytes;
}

export function encodeNeuralState(state: NeuralStateSnapshot): EncodedNeuralState {
  return { ...state, membraneMV: encodeNumeric(state.membraneMV), synapticMV: encodeNumeric(state.synapticMV),
    refractoryUntilMs: encodeNumeric(state.refractoryUntilMs), lastSpikeTick: encodeNumeric(state.lastSpikeTick),
    cumulativeSpikeCounts: encodeNumeric(state.cumulativeSpikeCounts), firingRateHz: encodeNumeric(state.firingRateHz), externalCurrentNA: encodeNumeric(state.externalCurrentNA) };
}
export function encodeNeuralWeights(weights: NeuralWeightSnapshot): EncodedNeuralWeights {
  return Object.freeze({ ...weights, edgeIndices: encodeNumeric(weights.edgeIndices), sourceIndices: encodeNumeric(weights.sourceIndices),
    targetIndices: encodeNumeric(weights.targetIndices), baselineMV: encodeNumeric(weights.baselineMV), workingMV: encodeNumeric(weights.workingMV) });
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractError('REPLAY_NEURAL', `${path} must be an object`);
  return value as Record<string, unknown>;
}
function number(value: unknown, path: string, min = -Infinity, max = Infinity): number {
  if (typeof value !== 'number') throw new ContractError('REPLAY_NEURAL', `${path} must be a number`);
  return finite(value, path, min, max);
}
function string(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.length || value.length > 1024) throw new ContractError('REPLAY_NEURAL', `${path} must be a nonempty string`);
  return value;
}
function array(value: unknown, type: EncodedNumeric['type'], length: number, path: string, neverSpiked = false): Numeric {
  const encoded = value as EncodedNumeric;
  if (encoded?.type !== type || encoded?.length !== length) throw new ContractError('REPLAY_NEURAL', `${path} has the wrong type or neuron count`);
  const decoded = decodeNumeric(encoded);
  if (type === 'f64' || type === 'f32') for (const item of decoded as Float64Array) if (!Number.isFinite(item) && !(neverSpiked && item === -Infinity)) throw new ContractError('REPLAY_NEURAL', `${path} has a nonfinite value`);
  return decoded;
}

/** Full validation is for import/QA; it never calls a live backend or restores it. */
export function validateIntegratedNeuralState(captured: CapturedState, flyIds?: readonly string[]): void {
  if (!Object.hasOwn(captured, 'neural') && !Object.hasOwn(captured, 'neuralMetadata')) return;
  const neural = object(captured.neural, 'neural'), metadata = object(captured.neuralMetadata, 'neuralMetadata');
  if (neural.schema !== 'brainfly-integrated-neural-v1') throw new ContractError('REPLAY_NEURAL', 'Unknown integrated neural schema');
  const brains = object(neural.brains, 'neural.brains'), ids = Object.keys(brains);
  if (Object.keys(metadata).length !== ids.length || ids.some(id => !Object.hasOwn(metadata, id)) || flyIds && (flyIds.length !== ids.length || flyIds.some(id => !Object.hasOwn(brains, id)))) throw new ContractError('REPLAY_NEURAL', 'Every recorded fly must have exactly one recorded neural state and metadata');
  for (const id of ids) {
    const meta = object(metadata[id], `${id}.metadata`), brain = object(brains[id], `${id}.neural`), state = object(brain.state, `${id}.state`), weights = object(brain.weights, `${id}.weights`);
    string(meta.brainId, 'brainId'); string(meta.badge, 'badge'); string(meta.release, 'release'); string(meta.scope, 'scope');
    if (meta.mode !== 'SANDBOX' && meta.mode !== 'SCIENTIFIC') throw new ContractError('REPLAY_NEURAL', 'Recorded neural mode is invalid');
    const count = integer(number(meta.neuronCount, 'neuronCount'), 'neuronCount', 1, 1000000), edges = integer(number(meta.edgeCount, 'edgeCount'), 'edgeCount', 0, 100000000);
    integer(number(meta.seed, 'seed'), 'seed', 0, 0xffffffff); number(meta.tickMs, 'tickMs', .01, 100); integer(number(brain.tick, 'neural tick'), 'neural tick');
    if (meta.assetHash !== null) string(meta.assetHash, 'assetHash');
    const neuronIds = array(meta.neuronIds, 'u64', count, 'neuronIds') as BigUint64Array;
    const roles = array(meta.roles, 'u8', count, 'roles') as Uint8Array, transmitters = array(meta.transmitters, 'u8', count, 'transmitters') as Uint8Array;
    for (let index = 0; index < count; index++) if (index > 0 && neuronIds[index] <= neuronIds[index - 1] || roles[index] > 3 || transmitters[index] > 6) throw new ContractError('REPLAY_NEURAL', 'Recorded neuron identities, roles or transmitters are invalid');
    for (const channel of ['membraneMV', 'synapticMV', 'refractoryUntilMs', 'lastSpikeTick', 'firingRateHz', 'externalCurrentNA']) array(state[channel], 'f64', count, channel, channel === 'lastSpikeTick');
    array(state.cumulativeSpikeCounts, 'u32', count, 'cumulativeSpikeCounts');
    if (!Array.isArray(brain.spikes)) throw new ContractError('REPLAY_NEURAL', 'Recorded current spikes must be an array');
    for (const index of brain.spikes) integer(number(index, 'spike index'), 'spike index', 0, count - 1);
    const motors = object(brain.motors, 'motors');
    for (const channel of ['forward', 'lateral', 'yaw', 'lift', 'wingLeft', 'wingRight', 'proboscis', 'reproductive']) number(motors[channel], channel, -1, 1);
    const changed = integer(number(weights.changedSynapses, 'changedSynapses'), 'changedSynapses', 0, edges);
    for (const name of ['baselineHash', 'workingHash']) string(weights[name], name);
    const edgeIndices = array(weights.edgeIndices, 'u32', changed, 'edgeIndices') as Uint32Array;
    const sources = array(weights.sourceIndices, 'u32', changed, 'sourceIndices') as Uint32Array, targets = array(weights.targetIndices, 'u32', changed, 'targetIndices') as Uint32Array;
    for (let at = 0; at < changed; at++) if (edgeIndices[at] >= edges || at > 0 && edgeIndices[at] <= edgeIndices[at - 1] || sources[at] >= count || targets[at] >= count) throw new ContractError('REPLAY_NEURAL', 'Recorded sparse weights have invalid indices');
    array(weights.baselineMV, 'f32', changed, 'baselineMV'); array(weights.workingMV, 'f32', changed, 'workingMV');
    const delay = integer(number(state.delayTicks, 'delayTicks'), 'delayTicks', 0, 10000);
    if (!Array.isArray(state.delayedSpikeRing) || state.delayedSpikeRing.length !== delay + 1) throw new ContractError('REPLAY_NEURAL', 'Recorded synaptic delay ring is incomplete');
    for (const ring of state.delayedSpikeRing) { if (!Array.isArray(ring)) throw new ContractError('REPLAY_NEURAL', 'Recorded delay ring is invalid'); for (const index of ring) integer(number(index, 'delayed spike index'), 'delayed spike index', 0, count - 1); }
    for (const key of ['heldInput', 'scheduledInput', 'perturbations', 'silencedUntilTick']) if (!Array.isArray(state[key])) throw new ContractError('REPLAY_NEURAL', `Recorded ${key} is incomplete`);
    const inputs = (entries: unknown[], path: string): void => {
      const seen = new Set<number>();
      for (const raw of entries) { const entry = object(raw, path), index = integer(number(entry.index, `${path}.index`), `${path}.index`, 0, count - 1); if (seen.has(index)) throw new ContractError('REPLAY_NEURAL', `Duplicate ${path} index`); seen.add(index); number(entry.currentNA, `${path}.currentNA`, -100, 100); }
    };
    inputs(state.heldInput as unknown[], 'heldInput');
    const scheduledTicks = new Set<number>();
    for (const raw of state.scheduledInput as unknown[]) {
      const entry = object(raw, 'scheduledInput'), tick = integer(number(entry.tick, 'scheduled input tick'), 'scheduled input tick', Number(brain.tick));
      if (scheduledTicks.has(tick) || !Array.isArray(entry.receptors)) throw new ContractError('REPLAY_NEURAL', 'Recorded scheduled input has duplicate ticks or missing receptors');
      scheduledTicks.add(tick); inputs(entry.receptors, 'scheduledInput.receptors');
    }
    for (const key of ['perturbations', 'silencedUntilTick']) {
      const seen = new Set<number>();
      for (const raw of state[key] as unknown[]) {
        const entry = object(raw, key), index = integer(number(entry.index, `${key}.index`), `${key}.index`, 0, count - 1);
        if (seen.has(index)) throw new ContractError('REPLAY_NEURAL', `Duplicate ${key} index`); seen.add(index);
        integer(number(entry.endTick, `${key}.endTick`), `${key}.endTick`, 0); if (key === 'perturbations') number(entry.value, 'perturbation value', -100, 100);
      }
    }
    const modulators = object(state.modulators, 'modulators'); for (const key of ['dopamine', 'octopamine', 'serotonin']) number(modulators[key], key, 0, 1);
    const parameters = object(state.parameters, 'parameters'); for (const key of ['restMV', 'resetMV', 'thresholdMV', 'membraneTauMs', 'synapseTauMs', 'resistanceMOhm', 'refractoryMs', 'delayMs', 'weightMVPerSite']) number(parameters[key], key);
    const reproduction = object(state.reproduction, 'reproduction'); if (reproduction.sex !== 'male' && reproduction.sex !== 'female') throw new ContractError('REPLAY_NEURAL', 'Recorded reproductive sex is invalid');
    number(reproduction.matingDrive, 'matingDrive', 0, 1); number(reproduction.receptivity, 'receptivity', 0, 1);
  }
}

export type RecordedNeuronInspection = Readonly<{ flyId: string; brainId: string; mode: Mode; tick: number; tickMs: number; index: number; id: string; role: number; transmitter: number;
  membraneMV: number; synapticMV: number; refractoryUntilMs: number; lastSpikeTick: number | null; spikeCount: number; firingRateHz: number; externalCurrentNA: number; spikedAtSnapshot: boolean; motors: MotorChannels }>;

/** Scalar inspection reads a raw word or scans compressed runs, never expands a brain. */
export function recordedNumericAt(value: EncodedNumeric, index: number): number | bigint {
  if (!value || !Object.hasOwn(WIDTH, value.type)) throw new ContractError('REPLAY_NEURAL', 'Unknown recorded numeric encoding');
  integer(index, 'recorded numeric index', 0, value.length - 1);
  if (value.encoding !== undefined && value.encoding !== 'rle') throw new ContractError('REPLAY_NEURAL', 'Unknown recorded numeric compression');
  const width = WIDTH[value.type], byte = index * width, start = Math.floor(byte / 3) * 4;
  const binary = atob(value.encoding === 'rle' ? value.base64 : value.base64.slice(start, Math.ceil((byte + width) / 3) * 4));
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0)), view = new DataView(bytes.buffer);
  let offset = byte % 3;
  if (value.encoding === 'rle') {
    if (!bytes.length || bytes.length % (4 + width)) throw new ContractError('REPLAY_NEURAL', 'Malformed recorded numeric runs');
    let covered = 0; offset = -1;
    for (let at = 0; at < bytes.length; at += 4 + width) {
      const count = view.getUint32(at, true); if (!count || covered + count > value.length) throw new ContractError('REPLAY_NEURAL', 'Recorded numeric runs exceed declared length');
      if (covered <= index && index < covered + count) offset = at + 4;
      covered += count;
    }
    if (covered !== value.length || offset < 0) throw new ContractError('REPLAY_NEURAL', 'Recorded numeric runs do not cover declared length');
  }
  if (value.type === 'f64') return view.getFloat64(offset, true);
  if (value.type === 'f32') return view.getFloat32(offset, true);
  if (value.type === 'u32') return view.getUint32(offset, true);
  if (value.type === 'u64') return view.getBigUint64(offset, true);
  return view.getUint8(offset);
}

/** Reads one cell from stored bytes. The return value has no live-brain handles. */
export function inspectRecordedNeuron(captured: CapturedState, flyId: string, index: number): RecordedNeuronInspection {
  const metadata = object(captured.neuralMetadata, 'neuralMetadata')[flyId] as NeuralReplayMetadata | undefined;
  const neural = object(captured.neural, 'neural'), brain = object(neural.brains, 'neural.brains')[flyId] as NeuralReplaySnapshot | undefined;
  if (!metadata || !brain) throw new ContractError('REPLAY_NEURAL', `No stored neural state for ${flyId}`);
  integer(index, 'recorded neuron index', 0, metadata.neuronCount - 1);
  const value = (channel: ArrayChannels) => Number(recordedNumericAt(brain.state[channel], index));
  const last = value('lastSpikeTick');
  return { flyId, brainId: metadata.brainId, mode: metadata.mode, tick: brain.tick, tickMs: metadata.tickMs, index,
    id: recordedNumericAt(metadata.neuronIds, index).toString(), role: Number(recordedNumericAt(metadata.roles, index)), transmitter: Number(recordedNumericAt(metadata.transmitters, index)),
    membraneMV: value('membraneMV'), synapticMV: value('synapticMV'), refractoryUntilMs: value('refractoryUntilMs'), lastSpikeTick: last === -Infinity ? null : last,
    spikeCount: value('cumulativeSpikeCounts'), firingRateHz: value('firingRateHz'), externalCurrentNA: value('externalCurrentNA'), spikedAtSnapshot: brain.spikes.includes(index), motors: { ...brain.motors } };
}
