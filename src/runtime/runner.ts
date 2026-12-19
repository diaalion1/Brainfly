import { ContractError, finite, integer } from '../foundation.ts';
import type { MotorChannels } from '../contracts.ts';
import type { BatchResult, MotorFrame } from './protocol.ts';

export type SimulationHooks = {
  limitBatchTicks?: (proposed: number, currentGlobalTick: number) => number;
  advanceNeural: (ticks: number) => Promise<BatchResult>;
  advanceWorld: (tick: number, motors: Record<string, MotorChannels>, dtSeconds: number, reproduction?: MotorFrame['reproduction'], spikes?: MotorFrame['spikes'], localTicks?: MotorFrame['localTicks']) => void;
  afterBatch?: (globalTick: number) => Promise<void> | void;
  onError: (error: Error) => void;
};
/** Simulation time commits only after neural work, independently of render cadence. */
export class CoupledRunner {
  readonly tickMs: number; readonly maxBatchTicks: number;
  tick = 0; paused = true; failed = false;
  stepLatencyMs = 0; neuralTicksPerSecond = 0; simulatedSecondsPerWallSecond = 0;
  spikeCount = 0;
  #hooks: SimulationHooks; #backlog = 0; #busy: Promise<void> | null = null;
  #sampleWallMs = 0; #sampleTicks = 0;
  constructor(tickMs: number, hooks: SimulationHooks, maxBatchTicks = 8) {
    this.tickMs = finite(tickMs, 'tickMs', .01, 10);
    this.maxBatchTicks = integer(maxBatchTicks, 'maxBatchTicks', 1, 1000); this.#hooks = hooks;
  }
  get backlogMs(): number { return this.#backlog; }
  get busy(): boolean { return this.#busy !== null; }
  setPaused(value: boolean): void { this.paused = value; }
  async settle(): Promise<void> { await this.#busy; }
  pump(wallMs: number): void {
    finite(wallMs, 'wallMs', 0);
    if (this.failed || this.paused) return;
    this.#backlog += wallMs; this.#sampleWallMs += wallMs;
    if (this.#sampleWallMs >= 1000) {
      this.neuralTicksPerSecond = this.#sampleTicks * 1000 / this.#sampleWallMs;
      this.simulatedSecondsPerWallSecond = this.neuralTicksPerSecond * this.tickMs / 1000;
      this.#sampleWallMs = 0; this.#sampleTicks = 0;
    }
    if (this.#busy) return;
    const count = Math.min(this.maxBatchTicks, Math.floor(this.#backlog / this.tickMs));
    if (count > 0) this.#busy = this.#execute(count);
  }
  async stepOne(): Promise<void> {
    if (!this.paused || this.#busy || this.failed) throw new ContractError('STEP_STATE', 'Pause and wait for current neural batch before stepping');
    this.#busy = this.#execute(1); await this.#busy;
  }
  async #execute(count: number): Promise<void> {
    try {
      if (this.#hooks.limitBatchTicks) count = integer(this.#hooks.limitBatchTicks(count, this.tick), 'limited batch ticks', 1, count);
      const result = await this.#hooks.advanceNeural(count);
      if (result.frames.length !== count) throw new ContractError('TICK_MISMATCH', 'Neural worker returned a different tick count; live session halted');
      this.stepLatencyMs = finite(result.elapsedMs, 'elapsedMs', 0);
      for (const frame of result.frames) {
        this.#hooks.advanceWorld(this.tick + 1, frame.motors, this.tickMs / 1000, frame.reproduction, frame.spikes, frame.localTicks);
        this.tick++; this.#sampleTicks++; this.spikeCount = frame.spikeCount;
      }
      this.#backlog = Math.max(0, this.#backlog - count * this.tickMs);
      await this.#hooks.afterBatch?.(this.tick);
    } catch (error) {
      // A limiter or worker bridge can throw before #execute returns its promise
      // to pump/stepOne. Yield so their #busy assignment precedes final cleanup.
      await Promise.resolve();
      this.failed = true; this.paused = true;
      this.#hooks.onError(error instanceof Error ? error : new Error(String(error)));
    } finally { this.#busy = null; }
  }
}
