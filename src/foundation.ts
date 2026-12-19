import type { InputEvent } from './contracts.ts';

export class ContractError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = 'ContractError'; this.code = code; }
}
export function finite(value: number, name: string, min = -Infinity, max = Infinity): number {
  if (!Number.isFinite(value) || value < min || value > max) throw new ContractError('RANGE', `${name} must be finite in [${min}, ${max}]`);
  return value;
}
export function integer(value: number, name: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  finite(value, name, min, max);
  if (!Number.isSafeInteger(value)) throw new ContractError('INTEGER', `${name} must be a safe integer`);
  return value;
}
export class SeededRandom {
  #state: number;
  constructor(seed: number) { this.#state = integer(seed, 'seed', 0, 0xffffffff) >>> 0; }
  next(): number {
    this.#state = (this.#state + 0x6D2B79F5) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  fork(name: string): SeededRandom {
    let hash = this.#state;
    for (const char of name) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    return new SeededRandom(hash);
  }
}
export class FixedClock {
  readonly tickMs: number;
  readonly maxTicksPerFrame: number;
  tick = 0;
  paused = true;
  #backlog = 0;
  constructor(tickMs = 1, maxTicksPerFrame = 64) {
    this.tickMs = finite(tickMs, 'tickMs', 0.01, 100);
    this.maxTicksPerFrame = integer(maxTicksPerFrame, 'maxTicksPerFrame', 1, 10000);
  }
  get backlogMs(): number { return this.#backlog; }
  advance(wallMs: number): number {
    finite(wallMs, 'wallMs', 0);
    if (this.paused) return 0;
    this.#backlog += wallMs;
    const count = Math.min(this.maxTicksPerFrame, Math.floor((this.#backlog + 1e-9) / this.tickMs));
    integer(this.tick + count, 'tick');
    this.tick += count;
    this.#backlog = Math.max(0, this.#backlog - count * this.tickMs);
    return count;
  }
  step(): number {
    if (!this.paused) throw new ContractError('RUNNING', 'Pause before stepping one tick');
    integer(this.tick + 1, 'tick');
    return ++this.tick;
  }
}
export type Config = { seed: number; tickMs: number; scientificOfferBelowFPS: number; logCapacity: number };
export const DEFAULT_CONFIG: Readonly<Config> = Object.freeze({ seed: 20261021, tickMs: 1, scientificOfferBelowFPS: 10, logCapacity: 500 });
export class ConfigStore {
  #value: Config;
  constructor(initial: Config = { ...DEFAULT_CONFIG }) { this.#value = { ...initial }; this.update(initial); }
  read(): Readonly<Config> { return Object.freeze({ ...this.#value }); }
  update(patch: Partial<Config>): void {
    const value = { ...this.#value, ...patch };
    integer(value.seed, 'seed', 0, 0xffffffff);
    finite(value.tickMs, 'tickMs', 0.01, 10);
    finite(value.scientificOfferBelowFPS, 'scientificOfferBelowFPS', 1, 60);
    integer(value.logCapacity, 'logCapacity', 10, 10000);
    this.#value = value;
  }
}
export class EventLog {
  #events: InputEvent[] = [];
  #sequence = 0;
  readonly capacity: number;
  constructor(capacity = 500) { this.capacity = integer(capacity, 'capacity', 1, 10000); }
  append(tick: number, kind: string, payload: unknown, source = 'ui'): InputEvent {
    integer(tick, 'tick');
    const event: InputEvent = { version: 1, tick, sequence: this.#sequence++, source, kind, payload: structuredClone(payload) };
    this.#events.push(event);
    if (this.#events.length > this.capacity) this.#events.shift();
    return structuredClone(event);
  }
  read(): readonly InputEvent[] { return structuredClone(this.#events); }
  exportJSON(): string { return JSON.stringify({ schema: 1, kind: 'development-event-log', replayable: false, truncated: this.#sequence > this.capacity, events: this.read() }, null, 2); }
}
export class RenderMeter {
  #start: number | null = null;
  #frames = 0;
  #samples: number[] = [];
  #last: number | null = null;
  fps: number | null = null;
  p95FrameMs: number | null = null;
  sample(nowMs: number): void {
    finite(nowMs, 'render timestamp', 0);
    if (this.#last !== null && nowMs < this.#last) throw new ContractError('TIME', 'Render timestamps must be monotonic');
    if (this.#start === null) { this.#start = nowMs; this.#last = nowMs; return; }
    this.#frames++;
    if (this.#last !== null) this.#samples.push(nowMs - this.#last);
    this.#last = nowMs;
    const elapsed = nowMs - this.#start;
    if (elapsed >= 1000) {
      this.fps = 1000 * this.#frames / elapsed;
      const sorted = this.#samples.toSorted((a, b) => a - b);
      this.p95FrameMs = sorted[Math.max(0, Math.ceil(sorted.length * .95) - 1)] ?? null;
      this.#start = nowMs; this.#frames = 0; this.#samples = [];
    }
  }
}
