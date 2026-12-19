import { ContractError, finite } from '../foundation.ts';

export type RenderQualityLevel = 'high' | 'balanced' | 'economy';
export type RenderQualitySnapshot = Readonly<{ quality: RenderQualityLevel; pixelRatio: number; shadows: boolean; changes: number; targetFps: number; reason: string }>;
const LEVELS = ['high', 'balanced', 'economy'] as const;

/** Renderer-only policy. Fps is observed successful drawing, never requested fps.
 * The caller remains responsible for fixed neural/physics/scent time and replay
 * ordering. No neurons, frames, bodies or scent parcels are removed by this policy. */
export class AdaptiveRenderQuality {
  #basePixelRatio: number;
  #level = 0;
  #lastMs: number | null = null;
  #lowSince: number | null = null;
  #highSince: number | null = null;
  #changes = 0;
  #reason = 'Initial rendering quality';
  constructor(devicePixelRatio = 1) { this.#basePixelRatio = Math.min(1.5, finite(devicePixelRatio, 'device pixel ratio', .1, 8)); }
  snapshot(): RenderQualitySnapshot {
    return { quality: LEVELS[this.#level]!, pixelRatio: Math.min(this.#basePixelRatio, [1.5, 1, .75][this.#level]!), shadows: this.#level === 0, changes: this.#changes, targetFps: 20, reason: this.#reason };
  }
  observe(input: Readonly<{ nowMs: number; actualFps: number | null; active: boolean }>): RenderQualitySnapshot {
    finite(input.nowMs, 'quality timestamp', 0);
    if (input.actualFps !== null) finite(input.actualFps, 'actual drawing fps', 0, 100000);
    if (this.#lastMs !== null && input.nowMs < this.#lastMs) throw new ContractError('TIME', 'Quality timestamps must be monotonic');
    // Long gaps, hidden/blocked surfaces and unknown rates cannot count as a
    // sustained workload. Keep the achieved quality; restart the observation.
    if (this.#lastMs !== null && input.nowMs - this.#lastMs > 2000 || !input.active || input.actualFps === null) {
      this.#lowSince = null; this.#highSince = null;
    }
    this.#lastMs = input.nowMs;
    if (!input.active || input.actualFps === null) return this.snapshot();
    if (input.actualFps < 20 && this.#level < LEVELS.length - 1) {
      this.#highSince = null; this.#lowSince ??= input.nowMs;
      if (input.nowMs - this.#lowSince >= 4000) {
        this.#level++; this.#changes++; this.#lowSince = null;
        this.#reason = 'Successful drawing stayed below 20 fps for 4 seconds';
      }
    } else if (input.actualFps > 32 && this.#level > 0) {
      this.#lowSince = null; this.#highSince ??= input.nowMs;
      if (input.nowMs - this.#highSince >= 20000) {
        this.#level--; this.#changes++; this.#highSince = null;
        this.#reason = 'Successful drawing stayed above 32 fps for 20 seconds';
      }
    } else { this.#lowSince = null; this.#highSince = null; }
    return this.snapshot();
  }
}
