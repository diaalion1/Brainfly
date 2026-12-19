import type { CoupledRunner } from './runner.ts';

export type SimulationDriverOptions = {
  now?: () => number;
  schedule?: (callback: () => void, intervalMs: number) => unknown;
  cancel?: (handle: unknown) => void;
};

/** Measures wall time independently of rendering; the runner owns exact tick debt. */
export class SimulationDriver {
  #runner: Pick<CoupledRunner, 'pump' | 'setPaused'>;
  #now: () => number;
  #schedule: (callback: () => void, intervalMs: number) => unknown;
  #cancel: (handle: unknown) => void;
  #handle: unknown;
  #lastNow = 0;
  #started = false;
  #disposed = false;

  constructor(runner: Pick<CoupledRunner, 'pump' | 'setPaused'>, options: SimulationDriverOptions = {}) {
    this.#runner = runner;
    this.#now = options.now ?? (() => performance.now());
    this.#schedule = options.schedule ?? ((callback, intervalMs) => setInterval(callback, intervalMs));
    this.#cancel = options.cancel ?? (handle => clearInterval(handle as ReturnType<typeof setInterval>));
  }

  start(): void {
    if (this.#started || this.#disposed) return;
    this.#lastNow = this.#now();
    this.#started = true;
    this.#handle = this.#schedule(() => {
      if (!this.#started || this.#disposed) return;
      const now = this.#now(), elapsed = Math.max(0, now - this.#lastNow);
      this.#lastNow = now;
      this.#runner.pump(elapsed);
    }, 16);
  }

  /** Reset only the wall clock; previously accumulated simulation debt remains. */
  setPaused(value: boolean): void {
    this.#lastNow = this.#now();
    this.#runner.setPaused(value);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#started) this.#cancel(this.#handle);
    this.#started = false;
  }
}
