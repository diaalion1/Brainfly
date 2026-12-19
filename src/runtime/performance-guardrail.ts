export type GuardrailThresholds = Readonly<{
  minRenderFps: number;
  minSimulationRatio: number;
  warmupMs: number;
  sustainMs: number;
}>;
export type GuardrailSample = Readonly<{
  nowMs: number;
  fullScientific: boolean;
  running: boolean;
  renderFps: number | null;
  simulationRatio: number;
}>;

const DEFAULTS: GuardrailThresholds = Object.freeze({ minRenderFps: 20, minSimulationRatio: .5, warmupMs: 3000, sustainMs: 3000 });

/** A recommendation only: this observer has no backend or simulation controls. */
export class PerformanceGuardrail {
  #thresholds: GuardrailThresholds;
  #activeSince: number | null = null;
  #lowSince: number | null = null;
  #lastNow: number | null = null;
  #dismissed = false;

  constructor(options: Partial<GuardrailThresholds> = {}) {
    this.#thresholds = DEFAULTS;
    this.configure(options);
  }

  /** Validate the complete patch before changing thresholds or dismissal state. */
  configure(options: Partial<GuardrailThresholds>): void {
    for (const [key, value] of Object.entries(options)) {
      if (!Object.hasOwn(DEFAULTS, key) || typeof value !== 'number' || !Number.isFinite(value) || (key === 'warmupMs' || key === 'sustainMs' ? value < 0 : value <= 0)) throw new Error(`Invalid performance guardrail threshold: ${key}`);
    }
    this.#thresholds = Object.freeze({ ...this.#thresholds, ...options });
    this.reset();
  }

  reset(): void {
    this.#activeSince = null; this.#lowSince = null; this.#lastNow = null; this.#dismissed = false;
  }

  dismiss(): void { this.#dismissed = true; this.#lowSince = null; }

  observe(sample: GuardrailSample): boolean {
    const { nowMs, fullScientific, running, renderFps, simulationRatio } = sample;
    if (!Number.isFinite(nowMs) || nowMs < 0) { this.#lowSince = null; return false; }
    // A restarted clock cannot inherit low-performance duration from its future.
    if (this.#lastNow !== null && nowMs < this.#lastNow) { this.#activeSince = null; this.#lowSince = null; }
    this.#lastNow = nowMs;
    if (!fullScientific || !running) { this.#activeSince = null; this.#lowSince = null; return false; }
    this.#activeSince ??= nowMs;
    if (this.#dismissed) return false;
    if (renderFps === null || !Number.isFinite(renderFps) || renderFps < 0 || !Number.isFinite(simulationRatio) || simulationRatio < 0) { this.#lowSince = null; return false; }
    if (nowMs - this.#activeSince < this.#thresholds.warmupMs) { this.#lowSince = null; return false; }
    if (renderFps >= this.#thresholds.minRenderFps && simulationRatio >= this.#thresholds.minSimulationRatio) { this.#lowSince = null; return false; }
    this.#lowSince ??= nowMs;
    return nowMs - this.#lowSince >= this.#thresholds.sustainMs;
  }
}
