import { ContractError, finite, integer } from '../foundation.ts';
import type { Modulators } from '../contracts.ts';

/** Engineering pair/eligibility constants, not fitted Drosophila physiology.
 * Theoretical context: Izhikevich (2007), doi:10.1093/cercor/bhl152;
 * Fremaux & Gerstner (2016), doi:10.3389/fncir.2015.00085.
 * Drosophila timing-dependent dopamine plasticity is compartment/receptor
 * specific (Handler et al. 2019, doi:10.1016/j.cell.2019.05.040); it does not
 * calibrate this uniform all-edge rule or any of the constants below.
 * Somatic emission times are used; no assumed axonal delay is subtracted.
 */
export const PLASTICITY_RULE = Object.freeze({
  name: 'emission-time-nearest-opposite-spike-v1', tauMs: 20, depressionRatio: 1.05,
  pairWindowMs: 100, eligibilityTauMs: 1000, learningRate: .02,
  minimumMagnitude: .25, maximumMagnitude: 4, historyWindowMs: 5000,
  reducedMaximumSpikes: 2097152, maximumSpikes: 4194304,
});

export type PlasticityApplication = Readonly<{
  tick: number; windowStartTick: number; reward: number; gate: number;
  eligiblePairs: number; examinedEdges: number; changedWorkingSynapses: number;
  potentiatedSynapses: number; depressedSynapses: number;
}>;
export type PlasticityState = Readonly<{
  rule: typeof PLASTICITY_RULE; episodeStartTick: number; consumedThroughTick: number;
  completeAfterTick: number; lastCapturedTick: number; retainedSpikes: number;
  droppedSpikes: number; truncated: boolean; storageBytes: number; maximumSpikes: number;
  lastApplication: PlasticityApplication | null;
}>;

export function plasticityGate(reward: number, modulators: Modulators): number {
  return reward * (modulators.dopamine + .25 * modulators.octopamine) * (1 - .5 * modulators.serotonin);
}

/** Each new spike pairs only with the most recent strictly EARLIER opposite
 * spike on this edge. Equal-time spikes do not pair with one another. A pair
 * contributes at its second spike, then decays until reinforcement. Inputs
 * are ordered actual per-neuron spike ticks from the bounded episode history.
 */
export function nearestSpikeEligibility(pre: readonly number[], post: readonly number[], rewardTick: number, tickMs: number): { value: number; pairs: number } {
  integer(rewardTick, 'plasticity reinforcement tick'); finite(tickMs, 'plasticity tickMs', .01, 10);
  let a = 0, b = 0, lastPre = -Infinity, lastPost = -Infinity, value = 0, pairs = 0;
  const add = (deltaMs: number, at: number): void => {
    if (!Number.isFinite(deltaMs) || deltaMs === 0 || Math.abs(deltaMs) > PLASTICITY_RULE.pairWindowMs) return;
    value += (deltaMs > 0 ? 1 : -PLASTICITY_RULE.depressionRatio) * Math.exp(-Math.abs(deltaMs) / PLASTICITY_RULE.tauMs)
      * Math.exp(-(rewardTick - at) * tickMs / PLASTICITY_RULE.eligibilityTauMs);
    pairs++;
  };
  while (a < pre.length || b < post.length) {
    const tick = Math.min(pre[a] ?? Infinity, post[b] ?? Infinity);
    // Reject malformed observations before they can create nonfinite weights
    // or leave the merge loop unable to advance. The engine supplies ordered,
    // unique actual spikes, so this check has no effect on neural trajectories.
    integer(tick, 'plasticity spike tick', 0, rewardTick);
    const preNow = pre[a] === tick, postNow = post[b] === tick;
    if ((preNow && tick <= lastPre) || (postNow && tick <= lastPost)) throw new ContractError('PLASTICITY_SPIKES', 'Per-neuron plasticity spike ticks must be strictly increasing');
    if (preNow) add((lastPost - tick) * tickMs, tick);
    if (postNow) add((tick - lastPre) * tickMs, tick);
    // Update both traces after evaluating this timestamp, making the result
    // independent of the engine's neuron-index iteration order.
    if (preNow) { lastPre = tick; a++; }
    if (postNow) { lastPost = tick; b++; }
  }
  return { value, pairs };
}

/** Sign-preserving bounded change of a scalar working value. Source graph and
 * baseline buffers are never accepted by this helper or by eligibility capture.
 */
export function plasticityWeight(baseline: number, working: number, eligibility: number, gate: number): number {
  if (baseline === 0 || gate === 0 || eligibility === 0) return working;
  const magnitude = Math.max(Math.abs(baseline) * PLASTICITY_RULE.minimumMagnitude,
    Math.min(Math.abs(baseline) * PLASTICITY_RULE.maximumMagnitude,
      Math.abs(working) + Math.abs(baseline) * PLASTICITY_RULE.learningRate * gate * eligibility));
  return Math.fround(Math.sign(baseline) * magnitude);
}

/** Fixed-capacity private RAM spike history: no edge arrays, source graph or
 * working weights. Record work is O(actual spikes + expired events), never
 * O(edges) per tick. A reward constructs sparse per-neuron lists once. Missing
 * history is explicit and rejects a partial eligibility update atomically.
 */
export class SpikePairHistory {
  readonly #ticks: Float64Array;
  readonly #indices: Uint32Array;
  readonly #tickMs: number;
  readonly #neurons: number;
  #first = 0; #count = 0; #dropped = 0; #start = 0; #consumed = 0; #completeAfter = 0; #last = 0;

  constructor(neurons: number, tickMs: number, maximumSpikes: number = PLASTICITY_RULE.maximumSpikes) {
    integer(neurons, 'plasticity neuron count', 1); finite(tickMs, 'plasticity tickMs', .01, 10);
    integer(maximumSpikes, 'plasticity spike capacity', 1, PLASTICITY_RULE.maximumSpikes);
    this.#ticks = new Float64Array(maximumSpikes); this.#indices = new Uint32Array(maximumSpikes); this.#tickMs = tickMs; this.#neurons = neurons;
  }
  clear(tick: number): void {
    integer(tick, 'plasticity episode start tick'); this.#first = 0; this.#count = 0; this.#dropped = 0;
    this.#start = tick; this.#consumed = tick; this.#completeAfter = tick; this.#last = tick;
    this.#ticks.fill(0); this.#indices.fill(0);
  }
  #discard(): void {
    this.#completeAfter = Math.max(this.#completeAfter, this.#ticks[this.#first]);
    this.#first = (this.#first + 1) % this.#ticks.length; this.#count--; this.#dropped++;
  }
  record(tick: number, indices: readonly number[]): void {
    // The owning engine supplies the next exact acknowledged tick and actual
    // neuron indices. Recording never changes that engine's numerical state.
    // Validate the complete observation before expiring/overwriting evidence.
    integer(tick, 'plasticity capture tick', this.#last + 1);
    for (const index of indices) integer(index, 'plasticity neuron index', 0, this.#neurons - 1);
    if (indices.length > 1 && new Set(indices).size !== indices.length) throw new ContractError('PLASTICITY_SPIKES', 'A neuron can emit at most one plasticity spike per tick');
    this.#last = tick;
    const oldest = tick - Math.floor(PLASTICITY_RULE.historyWindowMs / this.#tickMs);
    while (this.#count && this.#ticks[this.#first] <= oldest) this.#discard();
    this.#completeAfter = Math.max(this.#completeAfter, oldest);
    for (const index of indices) {
      if (this.#count === this.#ticks.length) this.#discard();
      const at = (this.#first + this.#count++) % this.#ticks.length; this.#ticks[at] = tick; this.#indices[at] = index;
    }
  }
  collect(tick: number, windowTicks: number): { startTick: number; spikes: ReadonlyMap<number, readonly number[]> } {
    integer(tick, 'plasticity reinforcement tick', Math.max(this.#start, this.#consumed), this.#last);
    integer(windowTicks, 'plasticity window ticks', 1, 1000000);
    const startTick = Math.max(this.#start, this.#consumed, tick - windowTicks);
    if (startTick < this.#completeAfter) throw new ContractError('PLASTICITY_HISTORY', 'Requested plasticity episode exceeds complete retained spike history; no weights changed. Begin a shorter episode or use a smaller retained window.');
    const spikes = new Map<number, number[]>();
    for (let k = 0; k < this.#count; k++) {
      const at = (this.#first + k) % this.#ticks.length, eventTick = this.#ticks[at];
      if (eventTick <= startTick || eventTick > tick) continue;
      const index = this.#indices[at], events = spikes.get(index) ?? []; events.push(eventTick); spikes.set(index, events);
    }
    return { startTick, spikes };
  }
  consume(tick: number): void {
    integer(tick, 'plasticity consumption tick', this.#last, this.#last);
    this.#consumed = tick; this.#completeAfter = tick; this.#first = 0; this.#count = 0;
    this.#ticks.fill(0); this.#indices.fill(0);
  }
  describe(lastApplication: PlasticityApplication | null): PlasticityState {
    return Object.freeze({ rule: PLASTICITY_RULE, episodeStartTick: this.#start, consumedThroughTick: this.#consumed,
      completeAfterTick: this.#completeAfter, lastCapturedTick: this.#last, retainedSpikes: this.#count,
      droppedSpikes: this.#dropped, truncated: this.#dropped > 0, storageBytes: this.#ticks.byteLength + this.#indices.byteLength,
      maximumSpikes: this.#ticks.length, lastApplication });
  }
}
