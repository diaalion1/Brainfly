import type { BrainBackend, Modulators, MotorChannels, Stimulus, TrainingBackend } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import type { TrainingProtocol, TrainingOutcome, TrainingCueType } from './cues.ts';
import { ZERO_MOTORS } from '../brain-stubs.ts';

export const TRAINING_DISCLOSURE = 'Session memory only. Experimental reward-gated nearest-spike plasticity; cue and response observations do not establish biological learning or decoded intent.';
export type TrainingCue = Readonly<{
  cue: string; currents: Stimulus['currents']; windowTicks: number;
}>;
export type TrainingTrial = TrainingCue & Readonly<{ tick: number; reward: number; dopamine?: number }>;
export type TrainingSample = Readonly<{
  tick: number; startTick: number; cue: string; reward: number; response: number;
  motors: MotorChannels; changedSynapses: number; applied: boolean;
  kind?: 'pairing' | 'probe'; outcome?: TrainingOutcome; cueType?: TrainingCueType; intensity?: number;
  responseMetric?: 'mean strongest motor channel'; responseWindowTicks?: number; responseSamples?: number;
  washoutTicks?: number; isolated?: boolean;
}>;
type StagedTrial = { protocol: TrainingProtocol; cueTick: number; reinforcementTick: number; phase: 'settling' | 'cue' | 'outcome'; responseTotal: number; responseSamples: number; motorTotals: { -readonly [Key in keyof MotorChannels]: number } };
type ActiveTrial = TrainingTrial & { previousModulators: Modulators; endTick: number; staged?: StagedTrial };
type TrainingBrain = BrainBackend & { beginPlasticityEpisode?: () => Promise<void> };

/**
 * Owns only volatile protocol/observation data. The brain owns private working
 * weights. The simulation runner owns time; this class never steps a brain or
 * commands a body. Physical observations may be merged with pending().currents
 * by the receptor delivery adapter while the cue is active.
 */
export class SessionTraining implements TrainingBackend {
  readonly #brain: TrainingBrain;
  readonly #flyId: string;
  readonly #capacity: number;
  readonly #readTick: (() => number) | undefined;
  #cues = new Map<string, TrainingCue>();
  #active: ActiveTrial | null = null;
  #samples: TrainingSample[] = [];
  #completed = 0;
  #dropped = 0;
  #busy = false;

  constructor(brain: BrainBackend, options: { flyId: string; tickMs: number; capacity?: number; readTick?: () => number }) {
    if (!options.flyId.trim()) throw new ContractError('TRAINING_FLY', 'A training session requires one fly ID');
    finite(options.tickMs, 'training tickMs', .01, 10);
    this.#brain = brain; this.#flyId = options.flyId;
    this.#capacity = integer(options.capacity ?? 256, 'training history capacity', 1, 4096);
    this.#readTick = options.readTick;
  }

  registerCue(cue: TrainingCue): void {
    if (this.#cues.size >= 64 && !this.#cues.has(cue.cue)) throw new ContractError('TRAINING_CUES', 'Training cue capacity reached');
    this.#cues.set(cue.cue, this.#validateCue(cue));
  }

  #validateCue(cue: TrainingCue): TrainingCue {
    if (typeof cue.cue !== 'string' || !cue.cue.trim() || cue.cue.length > 128) throw new ContractError('TRAINING_CUE', 'A cue needs a short descriptive name');
    integer(cue.windowTicks, 'training window ticks', 1, 1000000);
    if (!cue.currents.length || cue.currents.length > 20000) throw new ContractError('TRAINING_CUE', 'A cue requires bounded receptor currents');
    const seen = new Set<string>();
    const currents = cue.currents.map(current => {
      if (typeof current.receptorId !== 'string' || !current.receptorId || seen.has(current.receptorId)) throw new ContractError('TRAINING_CUE', 'Cue receptor IDs must be distinct');
      seen.add(current.receptorId); finite(current.currentNA, 'training cue current', -100, 100);
      return Object.freeze({ receptorId: current.receptorId, currentNA: current.currentNA });
    });
    return Object.freeze({ cue: cue.cue, windowTicks: cue.windowTicks, currents: Object.freeze(currents) });
  }

  #clock(tick: number): void {
    integer(tick, 'training tick');
    if (this.#readTick && this.#readTick() !== tick) throw new ContractError('TRAINING_CLOCK', 'Training commands must use the actual current neural tick');
  }

  async startCue(spec: TrainingTrial): Promise<void> {
    if (this.#busy || this.#active) throw new ContractError('TRAINING_ACTIVE', 'Finish or reset the active training trial first');
    this.#clock(spec.tick); const cue = this.#validateCue(spec);
    finite(spec.reward, 'training reward', -1, 1); finite(spec.dopamine ?? 1, 'training dopamine', 0, 1);
    const endTick = integer(spec.tick + cue.windowTicks, 'training end tick');
    this.#busy = true;
    try {
      const previousModulators = await this.#brain.readModulators();
      // The real backend validates receptor roles before installing any current.
      await this.#brain.stimulate({ tick: spec.tick, currents: cue.currents });
      await this.#brain.beginPlasticityEpisode?.();
      await this.#brain.setModulators({ dopamine: spec.dopamine ?? 1 });
      this.#active = { ...cue, tick: spec.tick, reward: spec.reward, dopamine: spec.dopamine ?? 1, previousModulators, endTick };
    } finally { this.#busy = false; }
  }

  /** Two-phase operator experiment; it changes receptor currents, never motors. */
  async startProtocol(spec: TrainingProtocol & { tick: number }): Promise<void> {
    integer(spec.windowTicks, 'staged trial ticks', 2, 5000);
    const washoutTicks = integer(spec.washoutTicks ?? 0, 'cue-free settling ticks', 0, 5000);
    finite(spec.reward, 'protocol reward', -1, 1); finite(spec.dopamine, 'protocol dopamine', 0, 1); finite(spec.intensity, 'protocol intensity', 0, 1);
    if (!['pairing', 'probe'].includes(spec.kind) || !['sugar', 'punishment', 'unpaired'].includes(spec.outcome) || !['light', 'food-odor'].includes(spec.cueType)) throw new ContractError('TRAINING_PROTOCOL', 'Invalid staged protocol metadata');
    if (spec.kind === 'probe' && (spec.reward !== 0 || spec.dopamine !== 0 || spec.outcome !== 'unpaired' || spec.reinforcementCurrents.length)) throw new ContractError('TRAINING_PROTOCOL', 'Probes must have no reinforcement or learning gate');
    // Validate/copy every phase before any neural mutation. The worker-created
    // protocol already validates source populations against its installed map.
    const combined = this.#validateCue({ cue: spec.cue, currents: spec.currents, windowTicks: spec.windowTicks });
    const cueOnly = this.#validateCue({ cue: spec.cue, currents: spec.cueCurrents, windowTicks: spec.windowTicks });
    const protocol = Object.freeze({ ...spec, currents: combined.currents, cueCurrents: cueOnly.currents });
    await this.startCue({ ...cueOnly, currents: washoutTicks ? cueOnly.currents.map(current => ({ ...current, currentNA: 0 })) : cueOnly.currents, tick: spec.tick, reward: spec.reward, dopamine: 0 });
    // Isolate the named operator gate from preexisting manual modulators. All
    // original values are restored after the trial. OA cannot defeat a DA0 control.
    await this.#brain.setModulators({ dopamine: 0, octopamine: 0, serotonin: 0 });
    const cueTick = integer(spec.tick + washoutTicks, 'cue onset tick');
    this.#active = { ...this.#active!, tick: cueTick, endTick: integer(cueTick + spec.windowTicks, 'trial end tick'), dopamine: spec.dopamine,
      staged: { protocol, cueTick, reinforcementTick: cueTick + Math.floor(spec.windowTicks / 2), phase: washoutTicks ? 'settling' : 'cue', responseTotal: 0, responseSamples: 0, motorTotals: { ...ZERO_MOTORS } } };
  }

  /** One real acknowledged neural motor frame, sampled before world integration. */
  observeMotor(motors: MotorChannels): void {
    const stage = this.#active?.staged;
    if (!stage || stage.phase !== 'cue') return;
    const values = Object.keys(ZERO_MOTORS) as (keyof MotorChannels)[];
    for (const channel of values) finite(motors[channel], `training observed ${channel}`, -1, 1);
    for (const channel of values) stage.motorTotals[channel] += motors[channel];
    stage.responseTotal += Math.max(...values.map(channel => Math.abs(motors[channel]))); stage.responseSamples++;
  }

  /** Caller caps batches at this boundary, then invokes once at that exact tick. */
  async advancePhase(tick: number): Promise<void> {
    if (this.#busy) throw new ContractError('TRAINING_BUSY', 'A training operation is still in progress');
    const active = this.#active, stage = active?.staged;
    if (!active || !stage || stage.phase === 'outcome') return;
    this.#clock(tick);
    if (stage.phase === 'settling') {
      if (tick !== stage.cueTick) throw new ContractError('TRAINING_CLOCK', 'Stop at the exact cue onset after settling');
      this.#busy = true;
      try {
        await this.#brain.beginPlasticityEpisode?.();
        await this.#brain.stimulate({ tick, currents: stage.protocol.cueCurrents });
        stage.phase = 'cue';
      } finally { this.#busy = false; }
      return;
    }
    if (tick !== stage.reinforcementTick) throw new ContractError('TRAINING_CLOCK', 'Stop at the exact cue-only measurement boundary');
    if (stage.responseSamples !== stage.reinforcementTick - active.tick) throw new ContractError('TRAINING_SAMPLES', 'Cue response requires every actual acknowledged neural motor frame');
    this.#busy = true;
    try {
      await this.#brain.stimulate({ tick, currents: stage.protocol.currents });
      await this.#brain.setModulators({ dopamine: stage.protocol.dopamine });
      stage.phase = 'outcome';
    } finally { this.#busy = false; }
  }

  async finishTrial(tick: number): Promise<TrainingSample> {
    if (this.#busy || !this.#active) throw new ContractError('TRAINING_ACTIVE', 'No available active training trial');
    this.#clock(tick); const active = this.#active;
    if (tick < active.endTick) throw new ContractError('TRAINING_CLOCK', 'Let the runner simulate the complete cue window before reinforcement');
    if (active.staged && (tick !== active.endTick || active.staged.phase !== 'outcome')) throw new ContractError('TRAINING_CLOCK', 'Staged training must finish at its exact final boundary after outcome delivery');
    const ticks = integer(tick - active.tick, 'training eligibility window', 1, 1000000);
    this.#busy = true;
    try {
      const stage = active.staged;
      const motors = Object.freeze(stage ? Object.fromEntries(Object.entries(stage.motorTotals).map(([channel, total]) => [channel, total / stage.responseSamples])) as MotorChannels : { ...await this.#brain.readMotor() });
      const learning = await this.#brain.applyPlasticity({ reward: active.reward, ticks });
      await this.#brain.stimulate({ tick, currents: [] });
      await this.#brain.setModulators(active.previousModulators);
      const response = stage ? stage.responseTotal / stage.responseSamples : Math.max(...Object.values(motors).map(value => Math.abs(value)));
      const metadata = stage ? { kind: stage.protocol.kind, outcome: stage.protocol.outcome, cueType: stage.protocol.cueType, intensity: stage.protocol.intensity,
        responseMetric: 'mean strongest motor channel' as const, responseWindowTicks: stage.reinforcementTick - active.tick, responseSamples: stage.responseSamples,
        washoutTicks: stage.protocol.washoutTicks ?? 0, isolated: stage.protocol.isolated ?? false } : {};
      const sample = Object.freeze({ tick, startTick: active.tick, cue: active.cue, reward: active.reward, motors, response, changedSynapses: learning.changedSynapses, applied: learning.applied, ...metadata });
      this.#active = null; this.#completed++;
      if (this.#samples.length === this.#capacity) { this.#samples.shift(); this.#dropped++; }
      this.#samples.push(sample);
      return sample;
    } finally { this.#busy = false; }
  }

  /** Frozen v1 trial() starts a registered cue; finishTrial() follows real stepping. */
  async trial(spec: { tick: number; fly: string; cue: string; reward: number }): Promise<{ status: 'ready'; applied: boolean }> {
    if (spec.fly !== this.#flyId) throw new ContractError('TRAINING_FLY', 'A training session cannot act on another fly');
    const cue = this.#cues.get(spec.cue);
    if (!cue) throw new ContractError('TRAINING_CUE', 'Register the receptor cue before starting its trial');
    await this.startCue({ ...cue, tick: spec.tick, reward: spec.reward });
    return { status: 'ready', applied: false };
  }

  pending(): Readonly<TrainingTrial & { endTick: number; nextBoundaryTick: number; phase: 'settling' | 'cue' | 'outcome' }> | null {
    if (!this.#active) return null;
    const { previousModulators: _previous, staged, ...pending } = this.#active;
    const currents = staged ? staged.phase === 'settling' ? [] : staged.phase === 'cue' ? staged.protocol.cueCurrents : staged.protocol.currents : pending.currents;
    const nextBoundaryTick = staged?.phase === 'settling' ? staged.cueTick : staged?.phase === 'cue' ? staged.reinforcementTick : pending.endTick;
    return Object.freeze({ ...pending, nextBoundaryTick, phase: staged?.phase ?? 'cue', currents: Object.freeze(currents) });
  }
  curves(): { status: 'ready'; samples: readonly TrainingSample[] } { return { status: 'ready', samples: Object.freeze([...this.#samples]) }; }
  inspect(): Readonly<{ label: string; flyId: string; mode: string; completedTrials: number; retainedTrials: number; droppedTrials: number; activeCue: string | null; weightAccess: 'private brain RAM only' }> {
    return Object.freeze({ label: TRAINING_DISCLOSURE, flyId: this.#flyId, mode: this.#brain.descriptor().mode, completedTrials: this.#completed, retainedTrials: this.#samples.length, droppedTrials: this.#dropped, activeCue: this.#active?.cue ?? null, weightAccess: 'private brain RAM only' });
  }
  async reset(): Promise<void> {
    if (this.#busy) throw new ContractError('TRAINING_BUSY', 'A training operation is still in progress');
    this.#busy = true;
    try {
      await this.#brain.resetToBaseline(); this.#active = null; this.#samples = []; this.#completed = 0; this.#dropped = 0;
    } finally { this.#busy = false; }
  }
}
