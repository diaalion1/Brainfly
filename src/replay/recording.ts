import { ContractError, finite, integer } from '../foundation.ts';

export type SpikeTick = Readonly<{ tick: number; flies: Readonly<Record<string, readonly number[]>>; localTicks?: Readonly<Record<string, number>> }>;
export type CapturedState = Readonly<Record<string, unknown>>;
export type StateDelta = Readonly<{ index: number; tick: number; wallMs: number; mode: string; keyframe: boolean; values: CapturedState; removed: readonly string[]; spikes: readonly SpikeTick[]; checksum: string }>;
export type StateRecording = Readonly<{ schema: 'brainfly-state-deltas-v1'; seed: number; capturedAt: string; captureRenderFPS: number; durationMs: number; frameCount: number; truncated: boolean; stopReason?: string | null; inputs: readonly unknown[]; frames: readonly StateDelta[]; tailSpikes: readonly SpikeTick[]; checksum: string }>;

// Corruption checksum, not a cryptographic signature or a physics-determinism claim.
function checksum(value: unknown): string {
  const text = JSON.stringify(value); let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const item of Object.values(value)) freeze(item); Object.freeze(value); } return value; }
function validateState(state: CapturedState): void {
  const walk = (value: unknown, depth: number): void => {
    if (depth > 24) throw new ContractError('RECORDING_STATE', 'State exceeds the depth limit');
    if (typeof value === 'number' && !Number.isFinite(value)) throw new ContractError('RECORDING_STATE', 'Recorded numbers must be finite');
    if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new ContractError('RECORDING_STATE', 'Unsafe recorded key');
      walk(item, depth + 1);
    }
    else if (!['number', 'string', 'boolean'].includes(typeof value) && value !== null) throw new ContractError('RECORDING_STATE', 'State must contain plain JSON values');
  };
  walk(state, 0);
}

/** Bounded volatile recording; exports are explicit human study artifacts. */
export class StateRecorder {
  #active = false; #seed = 0; #started = 0; #date = ''; #frames: StateDelta[] = []; #inputs: unknown[] = [];
  #previous: Record<string, string> = {}; #lastTick = -1; #spikes: SpikeTick[] = []; #truncated = false; #bytes = 0; #reason: string | null = null;
  readonly #limit: number;
  constructor(maxBytes = 32 * 1024 * 1024) { this.#limit = integer(maxBytes, 'recording RAM bytes', 1024, 256 * 1024 * 1024); }
  get active(): boolean { return this.#active; }
  get remainingBytes(): number { return Math.max(0, this.#limit - this.#bytes); }
  get maxBytes(): number { return this.#limit; }
  truncate(reason: string): void { this.#active = false; this.#truncated = true; this.#reason = reason; }
  start(seed: number, wallMs: number, capturedAt = new Date().toISOString()): void {
    integer(seed, 'recording seed', 0, 0xffffffff); finite(wallMs, 'recording wall time', 0);
    if (!Number.isFinite(Date.parse(capturedAt))) throw new ContractError('RECORDING_DATE', 'Invalid capture date');
    this.#seed = seed; this.#started = wallMs; this.#date = capturedAt; this.#frames = []; this.#inputs = []; this.#previous = {}; this.#spikes = []; this.#lastTick = -1; this.#truncated = false; this.#bytes = 0; this.#reason = null; this.#active = true;
  }
  input(value: unknown): void { if (this.#active) { validateState({ value }); const copy = clone(value); const bytes = JSON.stringify(copy).length * 2; if (this.#bytes + bytes > this.#limit) { this.truncate('Recording payload limit reached before the next complete input.'); return; } this.#inputs.push(copy); this.#bytes += bytes; } }
  spikes(frame: SpikeTick): void {
    if (!this.#active) return; integer(frame.tick, 'spike tick');
    for (const indices of Object.values(frame.flies)) for (const index of indices) integer(index, 'spike index');
    if (frame.localTicks) { for (const id of Object.keys(frame.flies)) integer(frame.localTicks[id], 'local spike tick'); }
    const copy = clone(frame), bytes = JSON.stringify(copy).length * 2;
    if (this.#bytes + bytes > this.#limit) { this.truncate('Recording payload limit reached before the next complete spike tick.'); return; }
    this.#spikes.push(copy); this.#bytes += bytes;
  }
  capture(tick: number, wallMs: number, mode: string, state: CapturedState): boolean {
    if (!this.#active) return false;
    integer(tick, 'frame tick'); finite(wallMs, 'capture time', this.#started); validateState(state);
    if (tick < this.#lastTick) throw new ContractError('RECORDING_TIME', 'Capture ticks must be monotonic');
    const index = this.#frames.length, keyframe = index % 60 === 0, values: Record<string, unknown> = {}, serial: Record<string, string> = {};
    for (const [key, value] of Object.entries(state)) { serial[key] = JSON.stringify(value); if (keyframe || serial[key] !== this.#previous[key]) values[key] = clone(value); }
    const removed = Object.keys(this.#previous).filter(key => !Object.hasOwn(state, key));
    const payload = { index, tick, wallMs: wallMs - this.#started, mode, keyframe, values, removed, spikes: this.#spikes };
    const frame = { ...payload, checksum: checksum(payload) }, bytes = JSON.stringify(frame).length * 2;
    if (this.#bytes + bytes > this.#limit) { this.truncate('Recording payload limit reached before the next complete scene and neural frame.'); return false; }
    this.#frames.push(frame); this.#bytes += bytes; this.#previous = serial; this.#lastTick = tick; this.#spikes = []; return true;
  }
  stop(): StateRecording { this.#active = false; return this.snapshot(); }
  snapshot(): StateRecording {
    const durationMs = (this.#frames.at(-1)?.wallMs ?? 0) - (this.#frames[0]?.wallMs ?? 0);
    const payload = { schema: 'brainfly-state-deltas-v1' as const, seed: this.#seed, capturedAt: this.#date, captureRenderFPS: durationMs > 0 ? Math.max(0, this.#frames.length - 1) * 1000 / durationMs : 0,
      durationMs, frameCount: this.#frames.length, truncated: this.#truncated, stopReason: this.#reason, inputs: this.#inputs, frames: this.#frames, tailSpikes: this.#spikes };
    return clone({ ...payload, checksum: checksum(payload) });
  }
  stats(): Readonly<{ frames: number; estimatedBytes: number; truncated: boolean; maxBytes: number; reason: string | null }> { return { frames: this.#frames.length, estimatedBytes: this.#bytes, truncated: this.#truncated, maxBytes: this.#limit, reason: this.#reason }; }
}

export function verifyRecording(recording: StateRecording): Readonly<{ passed: boolean; difference: string | null }> {
  try {
    if (recording.schema !== 'brainfly-state-deltas-v1') throw new Error('schema');
    integer(recording.seed, 'seed', 0, 0xffffffff);
    finite(recording.captureRenderFPS, 'captureRenderFPS', 0, 1000); finite(recording.durationMs, 'durationMs', 0); integer(recording.frameCount, 'frameCount', 0, 100000);
    if (typeof recording.truncated !== 'boolean' || !Array.isArray(recording.inputs) || !Array.isArray(recording.frames) || !Array.isArray(recording.tailSpikes)) throw new Error('recording collections');
    if (recording.stopReason !== undefined && recording.stopReason !== null && (typeof recording.stopReason !== 'string' || recording.stopReason.length > 4096)) throw new Error('recording stop reason');
    if (!Number.isFinite(Date.parse(recording.capturedAt))) throw new Error('capturedAt');
    if (recording.frames.length !== recording.frameCount || recording.frames.length > 100000) throw new Error('frameCount');
    let previousTick = -1, previousWall = -1;
    const checkSpikes = (spikes: readonly SpikeTick[]): void => {
      if (!Array.isArray(spikes)) throw new Error('spike array');
      for (const sample of spikes) {
        integer(sample.tick, 'spike tick');
        if (!sample.flies || typeof sample.flies !== 'object' || Array.isArray(sample.flies)) throw new Error('spike flies');
        for (const indices of Object.values(sample.flies)) { if (!Array.isArray(indices)) throw new Error('spike indices'); for (const index of indices) integer(index, 'spike index', 0, 1000000); }
        if (sample.localTicks !== undefined) {
          if (!sample.localTicks || typeof sample.localTicks !== 'object' || Array.isArray(sample.localTicks) || Object.keys(sample.localTicks).length !== Object.keys(sample.flies).length) throw new Error('local spike ticks');
          for (const id of Object.keys(sample.flies)) integer(sample.localTicks[id], 'local spike tick');
        }
      }
    };
    for (let index = 0; index < recording.frames.length; index++) {
      const { checksum: expected, ...payload } = recording.frames[index]!;
      if (typeof payload.keyframe !== 'boolean' || typeof payload.mode !== 'string' || payload.mode.length > 512 || !payload.values || typeof payload.values !== 'object' || Array.isArray(payload.values) || !Array.isArray(payload.removed) || payload.removed.some((key: unknown) => typeof key !== 'string')) throw new Error(`frame ${index}: shape`);
      checkSpikes(payload.spikes);
      if (payload.index !== index || payload.tick < previousTick || payload.wallMs < previousWall || index === 0 && !payload.keyframe) throw new Error(`frame ${index}: ordering`);
      integer(payload.tick, 'tick'); finite(payload.wallMs, 'wallMs', 0); validateState(payload.values);
      if (checksum(payload) !== expected) throw new Error(`frame ${index}: state/spikes checksum`);
      previousTick = payload.tick; previousWall = payload.wallMs;
    }
    const { checksum: expected, ...payload } = recording;
    checkSpikes(recording.tailSpikes);
    validateState({ tailSpikes: recording.tailSpikes });
    if (checksum(payload) !== expected) throw new Error('metadata/input checksum (including seed)');
    return { passed: true, difference: null };
  } catch (error) { return { passed: false, difference: error instanceof Error ? error.message : String(error) }; }
}

/** Stored-state reconstruction only. Has no world, physics, neural or baseline API. */
export class StatePlayer {
  readonly recording: StateRecording; #index = 0; #state: CapturedState = Object.freeze({}); #playing = false; #lastWall: number | null = null; #debt = 0; #fps = 60;
  constructor(recording: StateRecording) {
    const result = verifyRecording(recording); if (!result.passed) throw new ContractError('REPLAY_CORRUPT', `Recording differs: ${result.difference}`);
    this.recording = freeze(clone(recording)); if (recording.frames.length) this.#seekState(0);
  }
  get index(): number { return this.#index; } get playing(): boolean { return this.#playing; }
  get fps(): number { return this.#fps; }
  get ended(): boolean { return this.recording.frames.length > 0 && this.#index === this.recording.frames.length - 1; }
  setFPS(fps: number): void { this.#fps = finite(fps, 'playback fps', 1, 120); this.#lastWall = null; this.#debt = 0; }
  play(): void {
    if (this.#playing || this.recording.frames.length < 2) return;
    if (this.ended) this.#seekState(0);
    this.#playing = true; this.#lastWall = null; this.#debt = 0;
  }
  pause(): void { this.#playing = false; this.#lastWall = null; this.#debt = 0; }
  #seekState(index: number): void {
    integer(index, 'replay frame', 0, Math.max(0, this.recording.frames.length - 1));
    if (!this.recording.frames.length) return;
    if (index === this.#index + 1) {
      const frame = this.recording.frames[index]!;
      const state: Record<string, unknown> = frame.keyframe ? {} : { ...this.#state };
      for (const removed of frame.removed) delete state[removed];
      Object.assign(state, frame.values); this.#state = Object.freeze(state); this.#index = index; return;
    }
    let key = index; while (key > 0 && !this.recording.frames[key]!.keyframe) key--;
    const state: Record<string, unknown> = {};
    for (let at = key; at <= index; at++) { const frame = this.recording.frames[at]!; for (const removed of frame.removed) delete state[removed]; Object.assign(state, frame.values); }
    this.#state = Object.freeze(state); this.#index = index;
  }
  seek(index: number): CapturedState { this.pause(); this.#seekState(index); return this.state(); }
  step(): CapturedState { this.pause(); if (!this.recording.frames.length) return this.state(); return this.seek(Math.min(this.#index + 1, this.recording.frames.length - 1)); }
  /** Frozen nested recording values plus a frozen shallow frame; safe for hot display reads. */
  view(): CapturedState { return this.#state; }
  updateView(wallMs: number): CapturedState {
    finite(wallMs, 'playback wall time', 0);
    if (this.#playing) {
      if (this.#lastWall !== null) this.#debt += Math.max(0, wallMs - this.#lastWall);
      this.#lastWall = wallMs;
      if (this.#debt + 1e-7 >= 1000 / this.#fps) { this.#debt = Math.max(0, this.#debt - 1000 / this.#fps); this.#seekState(Math.min(this.#index + 1, this.recording.frames.length - 1)); if (this.#index === this.recording.frames.length - 1) this.pause(); }
    }
    return this.view();
  }
  update(wallMs: number): CapturedState { this.updateView(wallMs); return this.state(); }
  state(): CapturedState { return clone(this.#state); }
  frame(): StateDelta | null { return this.recording.frames[this.#index] ?? null; }
  label(): string { const frame = this.frame(); return `Playback at ${this.#fps} fps requested — recorded at ${this.recording.captureRenderFPS.toFixed(1)} fps on ${this.recording.capturedAt} — seed ${this.recording.seed} — mode ${frame?.mode ?? 'empty recording'}`; }
}
