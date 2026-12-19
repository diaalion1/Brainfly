import type { Activity, BrainBackend, Descriptor, Modulators, Mode, MotorChannels, Neuron, PlasticityResult, StepResult, Stimulus } from './contracts.ts';
import { ContractError, finite, integer } from './foundation.ts';

export const ZERO_MOTORS: MotorChannels = Object.freeze({ forward: 0, lateral: 0, yaw: 0, lift: 0, wingLeft: 0, wingRight: 0, proboscis: 0, reproductive: 0 });
export const MODE_CONFIRMATION = 'Switching brain modes resets all learned weights. Continue?';
export const SANDBOX_POPULATIONS = Object.freeze({ receptor: 192, antennal: 96, kenyon: 3072, mbOutput: 64, modulatory: 48, navigation: 384, descending: 192, motor: 48 });
const BASE_MODULATORS: Modulators = Object.freeze({ dopamine: 0, octopamine: 0, serotonin: 0 });

/** Inert test double. It has no neurons, connections, or learned synapses. */
export class ContractBrainStub implements BrainBackend {
  #description: Descriptor;
  #ready = false;
  #disposed = false;
  #tick = 0;
  #modulators: Modulators = { ...BASE_MODULATORS };
  constructor(mode: Mode) {
    if (!['SANDBOX', 'SCIENTIFIC'].includes(mode)) throw new ContractError('MODE', 'Unknown mode');
    this.#description = Object.freeze({ contractVersion: 1, mode, status: 'stub',
      badge: mode === 'SANDBOX' ? 'SANDBOX CONTRACT STUB — no neural simulation' : 'SCIENTIFIC CONTRACT STUB — no connectome loaded',
      neuronCount: 0, plannedNeuronCount: mode === 'SANDBOX' ? 4096 : 139255, release: null,
      capabilities: Object.freeze(['contract-fixture']), approximations: Object.freeze(['Inert interface double; zero neurons', 'No scientific performance measurement', 'No plasticity or biological response']) });
  }
  descriptor(): Descriptor { return this.#description; }
  #assertReady(): void { if (!this.#ready || this.#disposed) throw new ContractError('NOT_READY', 'Initialize an undisposed backend first'); }
  async initialize(config: { seed: number; tickMs: number }): Promise<void> {
    if (this.#disposed || this.#ready) throw new ContractError('LIFECYCLE', 'Backend cannot be initialized twice or after disposal');
    integer(config.seed, 'seed', 0, 0xffffffff); finite(config.tickMs, 'tickMs', .01, 10); this.#ready = true;
  }
  async stimulate(stimulus: Stimulus): Promise<void> {
    this.#assertReady(); integer(stimulus.tick, 'tick');
    for (const current of stimulus.currents) {
      if (!/^receptor:\d+$/.test(current.receptorId) || Number(current.receptorId.split(':')[1]) >= 192) throw new ContractError('RECEPTOR', 'Only fixture receptor:0 through receptor:191 are declared');
      finite(current.currentNA, 'currentNA', -100, 100);
    }
  }
  async step(ticks: number): Promise<StepResult> {
    this.#assertReady(); integer(ticks, 'ticks', 1, 10000);
    const firstTick = this.#tick; integer(this.#tick + ticks, 'lastTick'); this.#tick += ticks;
    return { firstTick, lastTick: this.#tick, motors: { ...ZERO_MOTORS }, spikes: 0, status: 'stub' };
  }
  async readMotor(): Promise<MotorChannels> { this.#assertReady(); return { ...ZERO_MOTORS }; }
  async readModulators(): Promise<Modulators> { this.#assertReady(); return { ...this.#modulators }; }
  async setModulators(patch: Partial<Modulators>): Promise<void> {
    this.#assertReady();
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.hasOwn(BASE_MODULATORS, key)) throw new ContractError('MODULATOR', `Unknown modulator ${key}`);
      finite(value as number, key, 0, 1);
    }
    this.#modulators = { ...this.#modulators, ...patch };
  }
  async activity(range: { offset: number; count: number }): Promise<Activity> {
    this.#assertReady(); integer(range.offset, 'offset'); integer(range.count, 'count', 0, 10000);
    return { offset: range.offset, membraneMV: [], spikes: [], status: 'stub' };
  }
  async inspect(id: string): Promise<Neuron> { this.#assertReady(); throw new ContractError('NO_NEURONS', `Contract stub contains no neuron ${id}`); }
  async perturb(command: { kind: 'stimulate' | 'silence'; id: string; value: number; ticks: number }): Promise<void> {
    this.#assertReady(); finite(command.value, 'value'); integer(command.ticks, 'ticks', 1); throw new ContractError('NO_NEURONS', 'No neurons to perturb in contract stub');
  }
  async applyPlasticity(command: { reward: number; ticks: number }): Promise<PlasticityResult> {
    this.#assertReady(); finite(command.reward, 'reward', -1, 1); integer(command.ticks, 'ticks', 1);
    return { applied: false, changedSynapses: 0, status: 'stub' };
  }
  async resetToBaseline(): Promise<void> { this.#assertReady(); this.#modulators = { ...BASE_MODULATORS }; }
  async dispose(): Promise<void> { this.#disposed = true; this.#ready = false; this.#modulators = { ...BASE_MODULATORS }; }
}
export type BrainFactory = (mode: Mode, seed: number) => Promise<BrainBackend>;
export type BrainReplacement = Readonly<{ replace?: boolean; factory?: BrainFactory }>;
export function stubFactory(tickMs: number): BrainFactory {
  return async (mode, seed) => { const brain = new ContractBrainStub(mode); await brain.initialize({ seed, tickMs }); return brain; };
}
export class ModeCoordinator {
  #brains: Map<string, BrainBackend>;
  #busy = false;
  #factory: BrainFactory;
  mode: Mode;
  constructor(mode: Mode, brains: ReadonlyMap<string, BrainBackend>, factory: BrainFactory) {
    this.mode = mode; this.#brains = new Map(brains); this.#factory = factory;
  }
  brains(): ReadonlyMap<string, BrainBackend> { return new Map(this.#brains); }
  register(id: string, brain: BrainBackend): void {
    if (this.#busy) throw new ContractError('BUSY', 'Wait for the mode transaction before spawning');
    if (this.#brains.has(id)) throw new ContractError('DUPLICATE', 'Duplicate brain handle');
    if (brain.descriptor().mode !== this.mode) throw new ContractError('MODE', 'New fly must use the active backend');
    this.#brains.set(id, brain);
  }
  async remove(id: string): Promise<void> {
    if (this.#busy) throw new ContractError('BUSY', 'Wait for the mode transaction before removing a fly');
    const brain = this.#brains.get(id);
    if (!brain) return;
    await brain.dispose(); this.#brains.delete(id);
  }
  async switchTo(target: Mode, confirmed: boolean, seed: number, options: BrainReplacement = {}): Promise<'cancelled' | 'unchanged' | 'switched'> {
    if (!confirmed) return 'cancelled';
    if (!['SANDBOX', 'SCIENTIFIC'].includes(target)) throw new ContractError('MODE', 'Unknown mode');
    integer(seed, 'seed', 0, 0xffffffff);
    if (this.#busy) throw new ContractError('BUSY', 'A mode switch is already in progress');
    if (target === this.mode && !options.replace) return 'unchanged';
    this.#busy = true;
    const staged = new Map<string, BrainBackend>();
    try {
      let i = 0;
      for (const id of this.#brains.keys()) {
        const brain = await (options.factory ?? this.#factory)(target, (seed + i++) >>> 0);
        staged.set(id, brain);
        if (brain.descriptor().mode !== target) throw new ContractError('MODE', 'Factory returned the wrong backend');
      }
    } catch (error) {
      await Promise.allSettled([...staged.values()].map(brain => brain.dispose())); this.#busy = false; throw error;
    }
    const old = this.#brains;
    this.#brains = staged; this.mode = target;
    // Commit succeeded. Cleanup cannot roll back to partly disposed old brains.
    const cleanup = await Promise.allSettled([...old.values()].map(brain => brain.dispose()));
    this.#busy = false;
    if (cleanup.some(result => result.status === 'rejected')) throw new ContractError('CLEANUP_AFTER_COMMIT', 'Mode changed; old backend cleanup failed');
    return 'switched';
  }
}
