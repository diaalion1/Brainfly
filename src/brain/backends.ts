import type { Activity, BrainBackend, Descriptor, Modulators, Mode, MotorChannels, Neuron, PlasticityResult, StepResult, Stimulus } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import { validateGraph } from './graph.ts';
import type { ConnectomeGraph, GraphHeader } from './graph.ts';
import { lifCoefficients, SHIU_PARAMETERS } from './lif.ts';
import type { LIFCoefficients, LIFParameters } from './lif.ts';
import { buildSandboxGraph, MOTOR_NAMES, SANDBOX_RANGES, sandboxMotorGroups } from './sandbox.ts';
import type { MotorGroup } from './sandbox.ts';
import { reproductivePools, validateReproductiveConfig } from '../reproduction/neural.ts';
import type { ReproductiveActivity, ReproductiveConfig, ReproductivePools, ReproductiveReadout, ReproductiveSourceProfile } from '../reproduction/neural.ts';
import { PLASTICITY_RULE, SpikePairHistory, nearestSpikeEligibility, plasticityGate, plasticityWeight } from './plasticity.ts';
import type { PlasticityApplication, PlasticityState } from './plasticity.ts';
import { NeuralRecorder } from '../replay/neural-recording.ts';
import type { NeuralRecording, NeuralRecordingOptions, NeuralRecordingStatus, NeuralStateSnapshot, NeuralWeightSnapshot } from '../replay/neural-recording.ts';
import { encodeNeuralState, encodeNeuralWeights, encodeNumeric, numericEncodingByteEstimate } from '../replay/integrated-neural.ts';
import type { EncodedNeuralWeights, NeuralReplayMetadata, NeuralReplaySnapshot } from '../replay/integrated-neural.ts';

const ZERO_MOTORS: MotorChannels = Object.freeze({ forward: 0, lateral: 0, yaw: 0, lift: 0, wingLeft: 0, wingRight: 0, proboscis: 0, reproductive: 0 });
const ZERO_MODULATORS: Modulators = Object.freeze({ dopamine: 0, octopamine: 0, serotonin: 0 });
const ROLE_NAMES = ['unclassified', 'sensory afferent / provisional receptor', 'descending', 'motor'] as const;
export const BRAIN_ASSUMPTIONS = Object.freeze([
  'Single-compartment homogeneous Shiu 2024 LIF: rest/reset −52 mV, threshold >−45 mV, membrane 20 ms, synapse 5 ms, refractory 2.2 ms; no morphology or electrical synapses.',
  'Exact linear subthreshold update; threshold sampled at fixed tick boundaries; 1.8 ms delay and 2.2 ms refractory quantize upward to whole ticks.',
  'Effective synaptic weight = site count × 0.275 mV; ACh positive, GABA/glutamate negative. Unknown/DA/OA/serotonin fast action zero; transmitter/receptor uncertainty remains.',
  'Input current conversion uses assumed whole-cell 100 MΩ; nA × MΩ = mV. Area-specific published resistance does not determine this whole-cell resistance.',
  'Receptor input is sample-and-hold: a stimulate() snapshot replaces all currents from its scheduled tick until the next snapshot or reset. No spontaneous/background input.',
  'Experimental silence clamps the selected cell to rest and suppresses new spikes for its requested ticks; already-emitted synaptic events still arrive.',
  'Normalized OA increases external-current gain by up to 25%; serotonin reduces it by up to 25%; dopamine gates plasticity. Uniform modulation is an uncalibrated engineering hypothesis.',
  'Plasticity uses actual ordered emission-time spike pairs: each spike pairs only with the nearest strictly earlier opposite spike, within 100 ms; timing tau 20 ms, depression ratio 1.05, eligibility decay 1000 ms until explicit reward. Reward × (DA + 0.25 OA) × (1 − 0.5 serotonin), rate 0.02, signed magnitude bounds 0.25–4× baseline are engineering choices, not calibrated insect physiology. Each application consumes its episode evidence, including zero-gate controls. Bounded RAM spike history reports truncation and rejects incomplete nonzero-gate updates.',
  'Learning lives only in a private RAM working buffer; baseline is copied once, never exposed or modified. Reset clears neural/learning/input state while preserving the global tick.',
]);
export type BrainDiagnostics = Readonly<{
  engine: 'CPU reference LIF'; tick: number; tickMs: number; delayTicks: number; effectiveDelayMs: number;
  neuronCount: number; edgeCount: number; synapseSites: number; release: string; scope: GraphHeader['scope'];
  roles: Readonly<Record<string, number>>; transmitterCounts: readonly number[];
  receptorIds: readonly string[]; motorIds: readonly string[]; motorMapping: string;
  populations: typeof SANDBOX_RANGES | null; memoryBytes: number;
}>;
export type WeightAudit = Readonly<{ baselineHash: string; workingHash: string; changedSynapses: number }>;
export type SpikeRaster = Readonly<{ events: readonly Readonly<{ tick: number; index: number }>[]; firstTrackedIndex: number; trackedCount: number; droppedEvents: number }>;
export type SpikeCounts = Readonly<{ tick: number; tickMs: number; counts: Uint32Array; neuronIds: BigUint64Array }>;
export type EditableLIFParameters = Pick<LIFParameters, 'membraneTauMs' | 'synapseTauMs' | 'thresholdMV' | 'resistanceMOhm'>;
type HeldInput = readonly { index: number; currentNA: number }[];
type Perturbation = { value: number; endTick: number };
export type ScientificOptions = Readonly<{ motorGroups?: readonly MotorGroup[]; parameters?: LIFParameters }>;

/**
 * Deterministic CPU reference. A spike traverses only its outgoing CSR edges;
 * inactive edges are never scanned during stepping. No authored behavior code.
 * The enclosing worker/UI may measure runtime; this class never fabricates fps.
 */
class SparseLIFBackend implements BrainBackend {
  #mode: Mode;
  #source: ConnectomeGraph | ((seed: number) => ConnectomeGraph) | null;
  #header: GraphHeader | null = null;
  #parameters: LIFParameters;
  #baselineParameters: LIFParameters;
  #groups: readonly (MotorGroup & { normalizationHz: number })[];
  #initialized = false;
  #disposed = false;
  #tick = 0;
  #tickMs = 0;
  #seed = 0;
  #neuralRecorder: NeuralRecorder | null = null;
  #replayMetadata: NeuralReplayMetadata | null = null;
  #replayWeightAudit: WeightAudit | null = null;
  #replayWeights: EncodedNeuralWeights | null = null;
  #coefficients: LIFCoefficients = lifCoefficients(1);
  #delayTicks = 0;
  #ids = new BigUint64Array(0);
  #rows = new Uint32Array(0);
  #targets = new Uint32Array(0);
  #roles = new Uint8Array(0);
  #nt = new Uint8Array(0);
  // The immutable baseline and the mutable working array never cross this class boundary.
  #baseline = new Float32Array(0);
  #working = new Float32Array(0);
  #v = new Float64Array(0);
  #g = new Float64Array(0);
  #refractoryUntil = new Float64Array(0);
  #lastSpikeTick = new Float64Array(0);
  #spikeCounts = new Uint32Array(0);
  #motorRate = new Float64Array(0);
  #external = new Float64Array(0);
  #held: HeldInput = [];
  #scheduled = new Map<number, HeldInput>();
  #perturbations = new Map<number, Perturbation>();
  #silence = new Map<number, number>();
  #arrivals: number[][] = [];
  #modulators: Modulators = { ...ZERO_MODULATORS };
  #motors: MotorChannels = { ...ZERO_MOTORS };
  #rasterTicks = new Float64Array(8192);
  #rasterIndices = new Uint32Array(8192);
  #rasterCount = 0;
  #rasterCursor = 0;
  #rasterDropped = 0;
  #currentSpikes: number[] = [];
  #plasticityHistory: SpikePairHistory | null = null;
  #lastPlasticity: PlasticityApplication | null = null;
  #reproduction: ReproductiveConfig = { sex: 'female', matingDrive: 0, receptivity: 0 };
  #reproductionPools: ReproductivePools = { drive: [], receptivity: [], courtshipOdor: [], partnerVisual: [], courtshipSong: [], genitalContact: [], mountedContact: [] };
  #reproductionIndices: Readonly<{ drive: readonly number[]; receptivity: readonly number[] }> = { drive: [], receptivity: [] };

  constructor(mode: Mode, source: ConnectomeGraph | ((seed: number) => ConnectomeGraph), groups: readonly MotorGroup[], parameters: LIFParameters = SHIU_PARAMETERS) {
    this.#mode = mode; this.#source = source; this.#parameters = Object.freeze({ ...parameters }); this.#baselineParameters = this.#parameters;
    for (const [key, value] of Object.entries(parameters)) if (!Number.isFinite(value)) throw new ContractError('PARAMETERS', `Non-finite ${key}`);
    if (parameters.membraneTauMs <= 0 || parameters.synapseTauMs <= 0 || parameters.refractoryMs < 0 || parameters.delayMs < 0 || parameters.resistanceMOhm <= 0 || parameters.weightMVPerSite <= 0 || parameters.thresholdMV <= parameters.restMV || parameters.thresholdMV <= parameters.resetMV) throw new ContractError('PARAMETERS', 'Invalid LIF parameters');
    this.#groups = groups.map(group => Object.freeze({ channel: group.channel, positive: Object.freeze([...group.positive]), negative: Object.freeze([...group.negative]),
      normalizationHz: finite(group.normalizationHz === undefined ? 100 : group.normalizationHz, 'motor normalization Hz', 1, 1000) }));
  }

  descriptor(): Descriptor {
    const ready = this.#initialized && !this.#disposed;
    const fixture = this.#header?.scope === 'fixture';
    const subgraph = this.#header?.scope === 'subgraph-proofread-fafb-783';
    const approximations = [...BRAIN_ASSUMPTIONS];
    if (this.#mode === 'SANDBOX') approximations.push('Exactly 4,096 synthetic neurons with seeded engineering connectivity; PN/KC/MB/navigation motifs only. Provisional eight-channel motor groups; most visual circuitry, full CNS and sex-specific physiology omitted.',
      'Bilateral olfactory-v2 uses mirrored engineered pathways and fixed receptor gain diversity. Motor spike-rate EMA is 50 ms; yaw normalizes at 10 Hz, other channels at 100 Hz. These are uncalibrated synthetic effector gains. Ordinary ground-contact receptors propagate internally without a mapped motor response. Separate synthetic alarm, noxious, warmth and cooling receptor pathways drive aversive motor populations; their exact wiring is an engineering hypothesis.');
    else approximations.push('Female FAFB brain is not a complete CNS or male reconstruction. Annotation-defined sensory afferents are provisional receptor entry points; peripheral calibration and body mapping require Phase 3.', this.#groups.length ? 'User-supplied motor channel map is an explicit model assumption; only annotation-labeled motor neurons may be mapped.' : 'No validated body-channel mapping supplied: genuine motor neurons simulate, but readMotor() is zero. Descending neurons are never relabeled as motors.');
    if (this.#mode === 'SCIENTIFIC') approximations.push('Scientific mode demonstrates neural sensory processing, but coordinated motor output (locomotion/foraging) is unresolved due to missing physiological synaptic weight data in the connectome.', 'The specific single cause has not been isolated: inferred weight/physiology and incomplete peripheral/VNC/body-effector mappings remain research limitations.');
    if (subgraph) approximations.push(`Explicit SCIENTIFIC subgraph: ${this.#ids.length} of ${this.#header!.parentNeuronCount} real source neurons, ${this.#targets.length} of ${this.#header!.parentEdgeCount} directed pairs, ${this.#header!.synapseSites} of ${this.#header!.parentSynapseSites} synapse sites retained. Omitted neurons and connections are not simulated. ${String(this.#header!.selectionAssumption)}`);
    if (!ready) approximations.push('Backend is not initialized; no live neural result is available.');
    approximations.push(`Active uniform parameters: membrane ${this.#parameters.membraneTauMs} ms, synapse ${this.#parameters.synapseTauMs} ms, threshold ${this.#parameters.thresholdMV} mV, assumed whole-cell R ${this.#parameters.resistanceMOhm} MΩ. Editing is an experiment, not calibration.`);
    approximations.push(this.#mode === 'SANDBOX' ? 'Reproduction-v1 reclassifies eighteen existing synthetic navigation neurons as dedicated interoceptive/courtship receptors: 210 total sensory cells, including the unchanged 192 environmental receptors. Fixed state/cue coincidence relays drive actual motors; two physical mounted-support receptors recruit a spiking inhibitory brake on forward/lift effectors; this is an engineering circuit, not reconstructed P1/pC1 anatomy.' : 'Reproduction-v1 uses sex/drive/receptivity-dependent current gain on existing source sensory afferents, with measured source spike-rate readouts. Female FAFB remains unchanged for either body sex; mounted support recruits existing mechanosensory source afferents without fabricated braking edges; male courtship, song and genital effectors are unvalidated proxies, not reconstructed male CNS circuitry.');
    return Object.freeze({ contractVersion: 1, mode: this.#mode, status: ready ? 'ready' : 'stub',
      badge: !ready ? `${this.#mode} — neural backend not initialized` : this.#mode === 'SANDBOX' ? 'SANDBOX — reduced circuit, not a whole-brain model.' : fixture ? `SCIENTIFIC TEST FIXTURE — ${this.#ids.length} neurons; not full FlyWire.` : subgraph ? 'SCIENTIFIC (subgraph)' : 'SCIENTIFIC — full connectome, assumptions active (see Assumptions panel).',
      neuronCount: ready ? this.#ids.length : 0, plannedNeuronCount: this.#mode === 'SANDBOX' ? 4096 : 139255, release: this.#header?.release ?? null,
      capabilities: Object.freeze(['cpu-reference-lif', 'sparse-delayed-propagation', 'receptor-current', 'experimental-perturbation', 'neuron-inspection', 'activity', 'neuromodulators', 'experimental-pair-plasticity', 'volatile-reset', ...(subgraph ? ['scientific-induced-subgraph'] : []), ...(this.#groups.length ? ['provisional-motor-channels'] : [])]),
      approximations: Object.freeze(approximations) });
  }

  #assertReady(): void { if (!this.#initialized || this.#disposed) throw new ContractError('NOT_READY', 'Initialize an undisposed backend first'); }
  async initialize(config: { seed: number; tickMs: number }): Promise<void> {
    if (this.#initialized || this.#disposed || !this.#source) throw new ContractError('LIFECYCLE', 'Backend cannot initialize twice or after disposal');
    integer(config.seed, 'seed', 0, 0xffffffff); finite(config.tickMs, 'tickMs', .01, 10);
    const graph = typeof this.#source === 'function' ? this.#source(config.seed) : this.#source;
    validateGraph(graph);
    if (this.#mode === 'SCIENTIFIC' && !['full-proofread-fafb-783', 'subgraph-proofread-fafb-783', 'fixture'].includes(graph.header.scope)) throw new ContractError('GRAPH_SCOPE', 'Scientific backend requires verified full FlyWire graph, explicitly labeled source subgraph, or development fixture');
    if (graph.header.scope === 'full-proofread-fafb-783' && graph.header.neuronCount !== 139255) throw new ContractError('GRAPH_SCOPE', 'Full proofread FAFB 783 requires all 139255 release neurons');
    const n = graph.header.neuronCount;
    const channels = new Set<string>(), used = new Set<number>();
    for (const group of this.#groups) {
      const signed = group.channel === 'forward' || group.channel === 'lateral' || group.channel === 'yaw';
      if (!MOTOR_NAMES.includes(group.channel) || channels.has(group.channel) || group.positive.length + group.negative.length === 0 || (!signed && group.positive.length === 0)) throw new ContractError('MOTOR_MAP', 'Motor groups must use unique declared channels and a nonempty valid population; negative-only groups require a signed channel');
      channels.add(group.channel);
      for (const index of [...group.positive, ...group.negative]) {
        integer(index, 'motor index', 0, n - 1);
        if (graph.roles[index] !== 3 || used.has(index)) throw new ContractError('MOTOR_MAP', 'A motor map requires distinct annotation-labeled motor neurons');
        used.add(index);
      }
    }
    // Copy ownership before constructing baseline. Caller mutation of asset views
    // can never write a live graph or a baseline weight.
    this.#ids = graph.neuronIds.slice(); this.#rows = graph.rowOffsets.slice(); this.#targets = graph.targets.slice(); this.#roles = graph.roles.slice(); this.#nt = graph.transmitter.slice();
    this.#header = Object.freeze({ ...graph.header, sections: Object.freeze([]) });
    this.#baseline = new Float32Array(graph.header.edgeCount);
    for (let i = 0; i < n; i++) {
      const sign = this.#nt[i] === 1 ? 1 : this.#nt[i] === 2 || this.#nt[i] === 3 ? -1 : 0;
      for (let edge = this.#rows[i]; edge < this.#rows[i + 1]; edge++) this.#baseline[edge] = graph.synapseCounts[edge] * this.#parameters.weightMVPerSite * sign;
    }
    this.#working = this.#baseline.slice();
    this.#plasticityHistory = new SpikePairHistory(n, config.tickMs, graph.header.scope === 'full-proofread-fafb-783' ? PLASTICITY_RULE.maximumSpikes : PLASTICITY_RULE.reducedMaximumSpikes);
    this.#plasticityHistory.clear(this.#tick); this.#lastPlasticity = null;
    this.#v = new Float64Array(n).fill(this.#parameters.restMV); this.#g = new Float64Array(n); this.#refractoryUntil = new Float64Array(n);
    this.#lastSpikeTick = new Float64Array(n).fill(-Infinity); this.#spikeCounts = new Uint32Array(n); this.#motorRate = new Float64Array(n); this.#external = new Float64Array(n);
    this.#seed = config.seed; this.#tickMs = config.tickMs; this.#coefficients = lifCoefficients(config.tickMs, this.#parameters);
    this.#delayTicks = Math.max(1, Math.ceil(this.#parameters.delayMs / config.tickMs - 1e-10));
    this.#arrivals = Array.from({ length: this.#delayTicks + 1 }, () => []);
    this.#source = null; this.#initialized = true;
  }

  neuronIdAt(index: number): string { this.#assertReady(); integer(index, 'neuron index', 0, this.#ids.length - 1); return this.#ids[index].toString(); }
  neuronIndex(id: string): number {
    this.#assertReady();
    if (typeof id !== 'string') throw new ContractError('NEURON', 'Neuron ID must be a string');
    if (/^(neuron|receptor):\d+$/.test(id)) {
      const index = Number(id.split(':')[1]); integer(index, 'neuron index', 0, this.#ids.length - 1);
      if (id.startsWith('receptor:') && this.#roles[index] !== 1) throw new ContractError('RECEPTOR', 'ID does not designate an annotation-declared receptor');
      return index;
    }
    const raw = id.startsWith('flywire:') ? id.slice(8) : id;
    if (!/^\d+$/.test(raw)) throw new ContractError('NEURON', `Unknown neuron ${id}`);
    const key = BigInt(raw);
    let low = 0, high = this.#ids.length;
    while (low < high) { const mid = (low + high) >>> 1; if (this.#ids[mid] < key) low = mid + 1; else high = mid; }
    if (low >= this.#ids.length || this.#ids[low] !== key) throw new ContractError('NEURON', `Unknown neuron ${id}`);
    return low;
  }
  async stimulate(stimulus: Stimulus): Promise<void> {
    this.#assertReady(); integer(stimulus.tick, 'stimulus tick', this.#tick, Number.MAX_SAFE_INTEGER);
    if (this.#scheduled.size >= 10000 && !this.#scheduled.has(stimulus.tick)) throw new ContractError('QUEUE', 'Too many scheduled receptor snapshots');
    const currents: { index: number; currentNA: number }[] = [], seen = new Set<number>();
    for (const current of stimulus.currents) {
      const index = this.neuronIndex(current.receptorId);
      if (this.#roles[index] !== 1 || seen.has(index)) throw new ContractError('RECEPTOR', 'Stimuli require distinct declared sensory/receptor neurons');
      finite(current.currentNA, 'currentNA', -100, 100); seen.add(index); currents.push({ index, currentNA: current.currentNA });
    }
    this.#scheduled.set(stimulus.tick, currents);
  }

  async step(ticks: number): Promise<StepResult> {
    this.#assertReady(); integer(ticks, 'ticks', 1, 10000); integer(this.#tick + ticks, 'last tick');
    const firstTick = this.#tick, p = this.#parameters, c = this.#coefficients, n = this.#ids.length;
    const motorDecay = Math.exp(-this.#tickMs / 50), motorSpikeGain = (1 - motorDecay) * 1000 / this.#tickMs;
    const driveGain = (1 + .25 * this.#modulators.octopamine) * (1 - .25 * this.#modulators.serotonin);
    let totalSpikes = 0;
    for (let iteration = 0; iteration < ticks; iteration++) {
      const tick = this.#tick, next = tick + 1, timeMs = tick * this.#tickMs;
      const input = this.#scheduled.get(tick);
      if (input) {
        for (const previous of this.#held) this.#external[previous.index] = 0;
        for (const current of input) this.#external[current.index] = current.currentNA;
        this.#held = input; this.#scheduled.delete(tick);
      }
      for (const [index, perturbation] of this.#perturbations) if (perturbation.endTick <= tick) this.#perturbations.delete(index);
      for (const [index, endTick] of this.#silence) if (endTick <= tick) this.#silence.delete(index);
      // Arrivals occur at the beginning of this tick. Delivering refractory
      // arrivals still adds g, as in the cited on_pre equation.
      const arrivals = this.#arrivals[tick % this.#arrivals.length];
      for (let k = 0; k < arrivals.length; k++) {
        const source = arrivals[k];
        for (let edge = this.#rows[source]; edge < this.#rows[source + 1]; edge++) this.#g[this.#targets[edge]] += this.#working[edge];
      }
      arrivals.length = 0;
      const fired: number[] = [];
      for (let index = 0; index < n; index++) {
        this.#motorRate[index] *= motorDecay;
        if (this.#silence.has(index)) { this.#v[index] = p.restMV; this.#g[index] = 0; continue; }
        if (timeMs + 1e-10 < this.#refractoryUntil[index]) continue;
        const external = this.#external[index] + (this.#perturbations.get(index)?.value ?? 0);
        this.#v[index] = p.restMV + (this.#v[index] - p.restMV) * c.membraneDecay + this.#g[index] * c.coupling + external * driveGain * c.currentGain;
        this.#g[index] *= c.synapseDecay;
        if (this.#v[index] > p.thresholdMV) {
          this.#v[index] = p.resetMV; this.#g[index] = 0; this.#refractoryUntil[index] = next * this.#tickMs + p.refractoryMs;
          this.#lastSpikeTick[index] = next; this.#spikeCounts[index]++; this.#motorRate[index] += motorSpikeGain; fired.push(index);
          this.#rasterTicks[this.#rasterCursor] = next; this.#rasterIndices[this.#rasterCursor] = index;
          this.#rasterCursor = (this.#rasterCursor + 1) % this.#rasterTicks.length;
          if (this.#rasterCount < this.#rasterTicks.length) this.#rasterCount++; else this.#rasterDropped++;
        }
      }
      totalSpikes += fired.length;
      // An event stamped at the end of this tick arrives no earlier than its
      // requested delay, even at coarser tick sizes. Never collapse an edge into an instantaneous response.
      const destination = this.#arrivals[(next + this.#delayTicks) % this.#arrivals.length];
      for (const index of fired) destination.push(index);
      this.#currentSpikes = fired;
      this.#plasticityHistory!.record(next, fired);
      this.#tick = next;
      if (this.#neuralRecorder?.active) this.#recordNeuralBoundary('tick', fired);
    }
    this.#updateMotor();
    return { firstTick, lastTick: this.#tick, motors: { ...this.#motors }, spikes: totalSpikes, status: 'ready' };
  }

  #updateMotor(): void {
    const motors: { -readonly [K in keyof MotorChannels]: number } = { ...ZERO_MOTORS };
    for (const group of this.#groups) {
      let positive = 0, negative = 0;
      for (const index of group.positive) positive += this.#motorRate[index];
      for (const index of group.negative) negative += this.#motorRate[index];
      motors[group.channel] = Math.max(-1, Math.min(1, ((group.positive.length ? positive / group.positive.length : 0) - (group.negative.length ? negative / group.negative.length : 0)) / group.normalizationHz));
    }
    this.#motors = motors;
  }
  async readMotor(): Promise<MotorChannels> { this.#assertReady(); return { ...this.#motors }; }
  installReproductionProfile(profile: ReproductiveSourceProfile): void {
    this.#assertReady();
    const pools = reproductivePools(profile);
    for (const ids of Object.values(pools)) for (const id of ids) if (this.#roles[this.neuronIndex(id)] !== 1) throw new ContractError('REPRODUCTION_PROFILE', 'Reproductive current requires actual sensory-role source neurons');
    this.#reproductionPools = structuredClone(pools);
    this.#reproductionIndices = this.#mode === 'SANDBOX' ? { drive: [3720, 3721, 3722, 3723], receptivity: [3724, 3725, 3726, 3727] }
      : { drive: pools.drive.map(id => this.neuronIndex(id)), receptivity: pools.receptivity.map(id => this.neuronIndex(id)) };
  }
  async configureReproduction(config: ReproductiveConfig): Promise<void> { this.#assertReady(); this.#reproduction = validateReproductiveConfig(config); }
  readReproductiveConfig(): ReproductiveConfig { this.#assertReady(); return { ...this.#reproduction }; }
  readReproductiveActivity(): ReproductiveActivity {
    this.#assertReady();
    const rate = (indices: readonly number[]): number => indices.length ? indices.reduce((sum, index) => sum + this.#motorRate[index], 0) / indices.length : 0;
    return { ...this.#reproduction, driveHz: rate(this.#reproductionIndices.drive), receptivityHz: rate(this.#reproductionIndices.receptivity) };
  }
  async readReproduction(): Promise<ReproductiveReadout> {
    this.#assertReady();
    return { schema: 1, ...this.readReproductiveActivity(),
      sourceLabel: this.#mode === 'SANDBOX' ? 'Synthetic spiking drive/receptivity populations and physical upper-body support afferents; 50 ms rate EMA' : 'Female FAFB sensory-recruitment reproductive proxy; source-afferent 50 ms rate EMA and mechanosensory mounted-support recruitment, not identified mating-drive physiology or a validated mounting circuit',
      pools: structuredClone(this.#reproductionPools), statePools: { drive: this.#reproductionIndices.drive.map(index => this.neuronIdAt(index)), receptivity: this.#reproductionIndices.receptivity.map(index => this.neuronIdAt(index)) },
      unavailable: Object.entries(this.#reproductionPools).filter(([, ids]) => ids.length === 0).map(([name]) => name) };
  }
  async readModulators(): Promise<Modulators> { this.#assertReady(); return { ...this.#modulators }; }
  /** Cumulative actual spikes for observers. Returned arrays never alias live state. */
  readSpikeCounts(): SpikeCounts {
    this.#assertReady();
    return Object.freeze({ tick: this.#tick, tickMs: this.#tickMs, counts: this.#spikeCounts.slice(), neuronIds: this.#ids.slice() });
  }
  /** Exact event ticks from a bounded UI observer; dropped events are counted, never interpolated. */
  readRaster(): SpikeRaster {
    this.#assertReady(); const events: { tick: number; index: number }[] = [];
    const first = (this.#rasterCursor - this.#rasterCount + this.#rasterTicks.length) % this.#rasterTicks.length;
    for (let i = 0; i < this.#rasterCount; i++) { const at = (first + i) % this.#rasterTicks.length; events.push(Object.freeze({ tick: this.#rasterTicks[at], index: this.#rasterIndices[at] })); }
    return Object.freeze({ events: Object.freeze(events), firstTrackedIndex: 0, trackedCount: this.#ids.length, droppedEvents: this.#rasterDropped });
  }
  readParameters(): LIFParameters { this.#assertReady(); return Object.freeze({ ...this.#parameters }); }
  setParameters(patch: Partial<EditableLIFParameters>): void {
    this.#assertReady();
    const ranges: Record<keyof EditableLIFParameters, readonly [number, number]> = { membraneTauMs: [1, 200], synapseTauMs: [.1, 100], thresholdMV: [this.#parameters.restMV + .1, 50], resistanceMOhm: [.01, 10000] };
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.hasOwn(ranges, key)) throw new ContractError('PARAMETERS', `Uniform parameter ${key} is not editable`);
      const [low, high] = ranges[key as keyof EditableLIFParameters]; finite(value as number, key, low, high);
    }
    this.#parameters = Object.freeze({ ...this.#parameters, ...patch }); this.#coefficients = lifCoefficients(this.#tickMs, this.#parameters);
  }
  async setModulators(patch: Partial<Modulators>): Promise<void> {
    this.#assertReady();
    for (const [key, value] of Object.entries(patch)) { if (!Object.hasOwn(ZERO_MODULATORS, key)) throw new ContractError('MODULATOR', `Unknown modulator ${key}`); finite(value as number, key, 0, 1); }
    this.#modulators = { ...this.#modulators, ...patch };
  }
  async activity(range: { offset: number; count: number }): Promise<Activity> {
    this.#assertReady(); integer(range.offset, 'offset', 0, this.#ids.length); integer(range.count, 'count', 0, 10000);
    if (range.offset + range.count > this.#ids.length) throw new ContractError('RANGE', 'Activity range exceeds graph');
    return { offset: range.offset, membraneMV: Array.from(this.#v.subarray(range.offset, range.offset + range.count)), spikes: Array.from(this.#spikeCounts.subarray(range.offset, range.offset + range.count)), status: 'ready' };
  }
  async inspect(id: string): Promise<Neuron> {
    const index = this.neuronIndex(id);
    return { id: this.#ids[index].toString(), role: this.#mode === 'SANDBOX' ? this.#sandboxRole(index) : ROLE_NAMES[this.#roles[index]], membraneMV: this.#v[index], silenced: (this.#silence.get(index) ?? -1) > this.#tick, status: 'ready' };
  }
  #sandboxRole(index: number): string {
    if (index >= 3736 && index < 3744) return 'conditioning visual cue relay';
    if (index >= 3744 && index < 3748) return 'conditioning feeding coincidence relay';
    if (index >= 3748 && index < 3756) return 'conditioning sugar relay';
    if (index >= 3756 && index < 3764) return 'conditioning odor cue relay';
    if (index >= 3764 && index < 3768) return 'conditioning inhibitory feeding relay';
    if (index >= 4000 && index < 4004) return 'conditioning feeding descending relay';
    if (index >= 3696 && index < 3700) return 'reproductive interoceptor: mating drive';
    if (index >= 3700 && index < 3704) return 'reproductive interoceptor: receptivity';
    if (index >= 3704 && index < 3712) return 'courtship sensory receptor';
    if (index >= 3712 && index < 3720) return 'courtship coincidence relay';
    if (index >= 3851 && index < 3853) return 'mounted-support proprioceptive receptor';
    if (index === 3850) return 'mounted-support inhibitory interneuron';
    if (index >= 3720 && index < 3724) return 'mating-drive neural state';
    if (index >= 3724 && index < 3728) return 'receptivity neural state';
    if (index >= 3984 && index < 3992) return 'courtship descending proxy';
    return Object.entries(SANDBOX_RANGES).find(([, [start, end]]) => index >= start && index < end)?.[0] ?? 'unclassified';
  }
  async perturb(command: { kind: 'stimulate' | 'silence'; id: string; value: number; ticks: number }): Promise<void> {
    const index = this.neuronIndex(command.id); integer(command.ticks, 'perturb ticks', 1, 1000000); integer(this.#tick + command.ticks, 'perturb end tick');
    if (command.kind === 'stimulate') { finite(command.value, 'currentNA', -100, 100); this.#perturbations.set(index, { value: command.value, endTick: this.#tick + command.ticks }); }
    else if (command.kind === 'silence') {
      if (command.value !== 0 && command.value !== 1) throw new ContractError('SILENCE', 'Silence value must be 0 (remove) or 1 (clamp)');
      if (command.value === 1) this.#silence.set(index, this.#tick + command.ticks); else this.#silence.delete(index);
    } else throw new ContractError('PERTURBATION', 'Unknown experimental perturbation');
  }

  /** Supplemental episode boundary; never steps neurons, rewrites weights or
   * changes modulators. Start before a training cue to exclude previous trials.
   * Legacy v1 callers have an initial episode from initialize/reset instead.
   */
  async beginPlasticityEpisode(): Promise<void> {
    this.#assertReady(); this.#plasticityHistory!.clear(this.#tick); this.#lastPlasticity = null;
  }
  /** Numeric capture/learning metadata only; no live weights or spike arrays. */
  readPlasticityState(): PlasticityState {
    this.#assertReady(); return this.#plasticityHistory!.describe(this.#lastPlasticity);
  }
  async applyPlasticity(command: { reward: number; ticks: number }): Promise<PlasticityResult> {
    this.#assertReady(); finite(command.reward, 'reward', -1, 1); integer(command.ticks, 'plasticity window ticks', 1, 1000000);
    const gate = plasticityGate(command.reward, this.#modulators), history = this.#plasticityHistory!;
    const state = history.describe(this.#lastPlasticity);
    // Gate-zero controls consume all current evidence too, preventing deferred
    // reinforcement of an unrewarded or unmodulated previous trial.
    const { startTick, spikes } = gate === 0 ? { startTick: Math.max(state.episodeStartTick, state.consumedThroughTick, this.#tick - command.ticks), spikes: new Map<number, readonly number[]>() }
      : history.collect(this.#tick, command.ticks);
    let changed = 0, pairs = 0, examined = 0, potentiated = 0, depressed = 0;
    // Only outgoing rows of neurons with recorded spikes are visited, once per
    // explicit application. There is no per-tick edge eligibility scan/array.
    for (const [source, pre] of spikes) {
      for (let edge = this.#rows[source]; edge < this.#rows[source + 1]; edge++) {
        examined++;
        const baseline = this.#baseline[edge], post = spikes.get(this.#targets[edge]);
        if (baseline === 0 || !post) continue;
        const eligibility = nearestSpikeEligibility(pre, post, this.#tick, this.#tickMs); pairs += eligibility.pairs;
        const previous = this.#working[edge], value = plasticityWeight(baseline, previous, eligibility.value, gate);
        if (value !== previous) {
          this.#working[edge] = value; changed++;
          if (Math.abs(value) > Math.abs(previous)) potentiated++; else depressed++;
        }
      }
    }
    history.consume(this.#tick);
    this.#replayWeightAudit = null; this.#replayWeights = null;
    this.#lastPlasticity = Object.freeze({ tick: this.#tick, windowStartTick: startTick, reward: command.reward, gate,
      eligiblePairs: pairs, examinedEdges: examined, changedWorkingSynapses: changed, potentiatedSynapses: potentiated, depressedSynapses: depressed });
    this.#recordNeuralBoundary('plasticity');
    return { applied: changed > 0, changedSynapses: changed, status: 'ready' };
  }
  async resetToBaseline(): Promise<void> {
    this.#assertReady(); this.#parameters = this.#baselineParameters; this.#coefficients = lifCoefficients(this.#tickMs, this.#parameters);
    this.#working.set(this.#baseline); this.#v.fill(this.#parameters.restMV); this.#g.fill(0); this.#refractoryUntil.fill(0);
    this.#lastSpikeTick.fill(-Infinity); this.#spikeCounts.fill(0); this.#motorRate.fill(0); this.#external.fill(0);
    this.#held = []; this.#scheduled.clear(); this.#perturbations.clear(); this.#silence.clear(); for (const ring of this.#arrivals) ring.length = 0;
    this.#modulators = { ...ZERO_MODULATORS }; this.#motors = { ...ZERO_MOTORS };
    this.#reproduction = { sex: this.#reproduction.sex, matingDrive: 0, receptivity: 0 };
    this.#rasterCount = 0; this.#rasterCursor = 0; this.#rasterDropped = 0; this.#rasterTicks.fill(0); this.#rasterIndices.fill(0);
    this.#currentSpikes = [];
    this.#plasticityHistory!.clear(this.#tick); this.#lastPlasticity = null;
    this.#replayWeightAudit = null; this.#replayWeights = null;
    this.#recordNeuralBoundary('reset');
  }
  /** Conservative UTF-16 JSON payload estimate, before neural-state encoding.
   * Metadata and unchanged weight bytes are cached observations; no live buffers escape.
   */
  neuralReplayByteEstimate(): number {
    this.#assertReady(); const audit = this.#replayWeightAudit ??= this.auditWeights();
    const dynamic = JSON.stringify([this.#held, [...this.#scheduled], [...this.#perturbations], [...this.#silence], this.#arrivals]);
    const stateBytes = [this.#v, this.#g, this.#refractoryUntil, this.#lastSpikeTick, this.#spikeCounts, this.#motorRate, this.#external].reduce((sum, values) => sum + numericEncodingByteEstimate(values), 0);
    const metadataBytes = this.#replayMetadata ? JSON.stringify(this.#replayMetadata).length * 2 : [this.#ids, this.#roles, this.#nt].reduce((sum, values) => sum + numericEncodingByteEstimate(values), 4096);
    const weightsBytes = this.#replayWeights ? JSON.stringify(this.#replayWeights).length * 2 : Math.ceil(audit.changedSynapses * 20 / 3) * 8 + 4096;
    return stateBytes + metadataBytes + weightsBytes + dynamic.length * 2 + this.#currentSpikes.length * 32 + 32768;
  }
  /** Complete read-only observation at the current acknowledged local tick.
   * The enclosing scene frame records global tick separately. No restore port exists.
   */
  captureNeuralReplay(maxBytes = 32 * 1024 * 1024): Readonly<{ metadata: NeuralReplayMetadata; snapshot: NeuralReplaySnapshot }> {
    integer(maxBytes, 'integrated neural capture budget', 0, 256 * 1024 * 1024);
    if (this.neuralReplayByteEstimate() > maxBytes) throw new ContractError('REPLAY_BUDGET', 'Integrated neural capture stopped before an all-neuron snapshot exceeded the remaining recording budget.');
    this.#replayMetadata ??= Object.freeze({ brainId: 'backend-observation', mode: this.#mode, badge: this.descriptor().badge,
      seed: this.#seed, neuronCount: this.#ids.length, edgeCount: this.#targets.length, tickMs: this.#tickMs,
      release: this.#header!.release, scope: this.#header!.scope, assetHash: null,
      neuronIds: encodeNumeric(this.#ids), roles: encodeNumeric(this.#roles), transmitters: encodeNumeric(this.#nt) });
    this.#replayWeights ??= encodeNeuralWeights(this.#neuralWeightSnapshot(this.#replayWeightAudit!));
    return { metadata: this.#replayMetadata, snapshot: { tick: this.#tick, motors: { ...this.#motors }, spikes: [...this.#currentSpikes],
      state: encodeNeuralState(this.#neuralStateSnapshot(false)), weights: this.#replayWeights } };
  }
  /** Supplemental read-only study port. No restore/import counterpart is provided. */
  startNeuralRecording(options: NeuralRecordingOptions & { assetHash?: string | null } = {}): NeuralRecordingStatus {
    this.#assertReady();
    if (this.#neuralRecorder?.active) throw new ContractError('NEURAL_RECORDING', 'Stop the active neural recording before starting another.');
    const audit = this.auditWeights(), description = this.descriptor();
    this.#neuralRecorder = new NeuralRecorder({ mode: this.#mode, badge: description.badge,
      release: this.#header!.release, scope: this.#header!.scope, neuronCount: this.#ids.length,
      edgeCount: this.#targets.length, synapseSites: this.#header!.synapseSites, seed: this.#seed,
      tickMs: this.#tickMs, startTick: this.#tick, baselineHash: audit.baselineHash,
      assetHash: options.assetHash ?? null, neuronIds: this.#ids.slice(), roles: this.#roles.slice(), transmitters: this.#nt.slice() }, options);
    this.#recordNeuralBoundary('start'); return this.#neuralRecorder.status();
  }
  readNeuralRecordingStatus(): NeuralRecordingStatus | null { this.#assertReady(); return this.#neuralRecorder?.status() ?? null; }
  stopNeuralRecording(): NeuralRecordingStatus | null {
    this.#assertReady(); this.#recordNeuralBoundary('stop'); return this.#neuralRecorder?.stop() ?? null;
  }
  exportNeuralRecording(): NeuralRecording {
    this.#assertReady(); if (!this.#neuralRecorder) throw new ContractError('NEURAL_RECORDING', 'No neural recording is available.');
    if (this.#neuralRecorder.active) throw new ContractError('NEURAL_RECORDING', 'Stop recording before exporting its study data.');
    return this.#neuralRecorder.snapshot();
  }
  #neuralStateSnapshot(copyArrays = true): NeuralStateSnapshot {
    // The false branch is consumed synchronously by the private integrated encoder;
    // its returned public observation contains strings, never these live views.
    return { membraneMV: copyArrays ? this.#v.slice() : this.#v, synapticMV: copyArrays ? this.#g.slice() : this.#g, refractoryUntilMs: copyArrays ? this.#refractoryUntil.slice() : this.#refractoryUntil,
      lastSpikeTick: copyArrays ? this.#lastSpikeTick.slice() : this.#lastSpikeTick, cumulativeSpikeCounts: copyArrays ? this.#spikeCounts.slice() : this.#spikeCounts,
      firingRateHz: copyArrays ? this.#motorRate.slice() : this.#motorRate, externalCurrentNA: copyArrays ? this.#external.slice() : this.#external,
      heldInput: this.#held.map(input => ({ ...input })),
      scheduledInput: [...this.#scheduled].map(([tick, receptors]) => ({ tick, receptors: receptors.map(input => ({ ...input })) })),
      perturbations: [...this.#perturbations].map(([index, state]) => ({ index, ...state })),
      silencedUntilTick: [...this.#silence].map(([index, endTick]) => ({ index, endTick })),
      delayedSpikeRing: this.#arrivals.map(ring => [...ring]), delayTicks: this.#delayTicks,
      modulators: { ...this.#modulators }, reproduction: { ...this.#reproduction }, parameters: { ...this.#parameters } };
  }
  #neuralWeightSnapshot(audit: WeightAudit): NeuralWeightSnapshot {
    const edgeIndices = new Uint32Array(audit.changedSynapses), sourceIndices = new Uint32Array(audit.changedSynapses),
      targetIndices = new Uint32Array(audit.changedSynapses), baselineMV = new Float32Array(audit.changedSynapses), workingMV = new Float32Array(audit.changedSynapses);
    let at = 0;
    if (audit.changedSynapses) for (let source = 0; source < this.#ids.length; source++) for (let edge = this.#rows[source]; edge < this.#rows[source + 1]; edge++) {
      if (this.#working[edge] === this.#baseline[edge]) continue;
      edgeIndices[at] = edge; sourceIndices[at] = source; targetIndices[at] = this.#targets[edge];
      baselineMV[at] = this.#baseline[edge]; workingMV[at] = this.#working[edge]; at++;
    }
    return { ...audit, edgeIndices, sourceIndices, targetIndices, baselineMV, workingMV };
  }
  #recordNeuralBoundary(reason: 'start' | 'tick' | 'plasticity' | 'reset' | 'stop', spikes?: readonly number[]): void {
    const recorder = this.#neuralRecorder; if (!recorder?.active) return;
    const state = reason === 'start' || reason === 'reset' || reason === 'stop' || reason === 'tick' && recorder.wantsSnapshot(this.#tick);
    const audit = reason !== 'tick' ? this.auditWeights() : null;
    if (!recorder.canFit((state ? this.#ids.length * 52 : 0) + (audit?.changedSynapses ?? 0) * 20 + (spikes?.length ?? 0) * 4 + 1024)) return;
    recorder.append({ tick: this.#tick, reason, ...(spikes ? { spikes: Uint32Array.from(spikes) } : {}),
      ...(state ? { state: this.#neuralStateSnapshot() } : {}), ...(audit ? { weights: this.#neuralWeightSnapshot(audit) } : {}) });
  }
  /** Actual indices from the last simulated tick; observation cannot mutate the engine. */
  readCurrentSpikes(): readonly number[] { this.#assertReady(); return Object.freeze([...this.#currentSpikes]); }
  describeDiagnostics(limit = 24): BrainDiagnostics {
    this.#assertReady(); integer(limit, 'diagnostic ID limit', 0, 10000);
    const roles: Record<string, number> = {}, nt = Array<number>(7).fill(0), receptorIds: string[] = [], motorIds: string[] = [];
    for (let i = 0; i < this.#ids.length; i++) {
      const role = ROLE_NAMES[this.#roles[i]]; roles[role] = (roles[role] ?? 0) + 1; nt[this.#nt[i]]++;
      if (this.#roles[i] === 1 && receptorIds.length < limit) receptorIds.push(this.#ids[i].toString());
      if (this.#roles[i] === 3 && motorIds.length < limit) motorIds.push(this.#ids[i].toString());
    }
    const memoryBytes = [this.#ids, this.#rows, this.#targets, this.#roles, this.#nt, this.#baseline, this.#working, this.#v, this.#g, this.#refractoryUntil, this.#lastSpikeTick, this.#spikeCounts, this.#motorRate, this.#external, this.#rasterTicks, this.#rasterIndices].reduce((total, array) => total + array.byteLength, 0) + this.#plasticityHistory!.describe(null).storageBytes;
    return Object.freeze({ engine: 'CPU reference LIF', tick: this.#tick, tickMs: this.#tickMs, delayTicks: this.#delayTicks, effectiveDelayMs: this.#delayTicks * this.#tickMs,
      neuronCount: this.#ids.length, edgeCount: this.#targets.length, synapseSites: this.#header!.synapseSites, release: this.#header!.release, scope: this.#header!.scope,
      roles: Object.freeze(roles), transmitterCounts: Object.freeze(nt), receptorIds: Object.freeze(receptorIds), motorIds: Object.freeze(motorIds),
      motorMapping: this.#groups.length ? `${this.#groups.length} explicitly assumed channel groups, rate EMA 50 ms / ${this.#groups.every(group => group.normalizationHz === 100) ? '100 Hz' : this.#groups.map(group => `${group.channel} ${group.normalizationHz} Hz`).join(', ')}` : 'Unmapped: zero body channels; actual annotated motor cells remain simulated',
      populations: this.#mode === 'SANDBOX' ? SANDBOX_RANGES : null, memoryBytes });
  }
  /** Numeric fingerprints only, for baseline-write regression; no live arrays are exposed. */
  auditWeights(): WeightAudit {
    this.#assertReady(); let baseline = 2166136261, working = 2166136261, changed = 0;
    const a = new Uint32Array(this.#baseline.buffer), b = new Uint32Array(this.#working.buffer);
    for (let i = 0; i < a.length; i++) { baseline = Math.imul(baseline ^ a[i], 16777619); working = Math.imul(working ^ b[i], 16777619); if (a[i] !== b[i]) changed++; }
    return Object.freeze({ baselineHash: (baseline >>> 0).toString(16).padStart(8, '0'), workingHash: (working >>> 0).toString(16).padStart(8, '0'), changedSynapses: changed });
  }
  async dispose(): Promise<void> {
    if (this.#initialized && !this.#disposed) await this.resetToBaseline();
    this.#disposed = true; this.#initialized = false; this.#source = null;
    this.#ids = new BigUint64Array(0); this.#rows = new Uint32Array(0); this.#targets = new Uint32Array(0); this.#roles = new Uint8Array(0); this.#nt = new Uint8Array(0); this.#baseline = new Float32Array(0); this.#working = new Float32Array(0);
    this.#v = new Float64Array(0); this.#g = new Float64Array(0); this.#refractoryUntil = new Float64Array(0); this.#lastSpikeTick = new Float64Array(0); this.#spikeCounts = new Uint32Array(0); this.#motorRate = new Float64Array(0); this.#external = new Float64Array(0); this.#arrivals = [];
    this.#rasterTicks = new Float64Array(0); this.#rasterIndices = new Uint32Array(0);
    this.#currentSpikes = [];
    this.#plasticityHistory = null; this.#lastPlasticity = null;
    this.#neuralRecorder = null;
    this.#replayMetadata = null; this.#replayWeightAudit = null; this.#replayWeights = null;
  }
}

export class SandboxBackend extends SparseLIFBackend {
  constructor() { super('SANDBOX', buildSandboxGraph, sandboxMotorGroups()); }
}
export class ScientificBackend extends SparseLIFBackend {
  constructor(graph: ConnectomeGraph, options: ScientificOptions = {}) { super('SCIENTIFIC', graph, options.motorGroups ?? [], options.parameters); }
}
