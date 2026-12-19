/**
 * Reference single-compartment dynamics, reimplemented from Shiu et al. (2024),
 * https://doi.org/10.1038/s41586-024-07763-9 and the authors' model.py:
 * https://github.com/philshiu/Drosophila_brain_model/blob/main/model.py
 * Units: ms, mV, nA, MOhm. Synaptic state g has units mV (not conductance).
 * The extra input R*I and total 100 MOhm resistance are engineering assumptions;
 * the paper's area-specific resistance does not establish a whole-cell value.
 */
export type LIFParameters = Readonly<{
  restMV: number; resetMV: number; thresholdMV: number;
  membraneTauMs: number; synapseTauMs: number; refractoryMs: number;
  resistanceMOhm: number; delayMs: number; weightMVPerSite: number;
}>;
export const SHIU_PARAMETERS: LIFParameters = Object.freeze({
  restMV: -52, resetMV: -52, thresholdMV: -45,
  membraneTauMs: 20, synapseTauMs: 5, refractoryMs: 2.2,
  resistanceMOhm: 100, delayMs: 1.8, weightMVPerSite: .275,
});
export type LIFState = { membraneMV: number; synapticMV: number; refractoryUntilMs: number };
export type LIFCoefficients = Readonly<{ membraneDecay: number; synapseDecay: number; coupling: number; currentGain: number }>;

/** Exact solution of the two linear equations over one fixed step. */
export function lifCoefficients(dtMs: number, p: LIFParameters = SHIU_PARAMETERS): LIFCoefficients {
  if (!Number.isFinite(dtMs) || dtMs <= 0) throw new RangeError('dtMs must be positive');
  const membraneDecay = Math.exp(-dtMs / p.membraneTauMs), synapseDecay = Math.exp(-dtMs / p.synapseTauMs);
  const coupling = p.synapseTauMs === p.membraneTauMs
    ? dtMs / p.membraneTauMs * membraneDecay
    : p.synapseTauMs / (p.synapseTauMs - p.membraneTauMs) * (synapseDecay - membraneDecay);
  return Object.freeze({ membraneDecay, synapseDecay, coupling, currentGain: p.resistanceMOhm * (1 - membraneDecay) });
}

/** Threshold is sampled at tick boundaries; refractory state freezes v and g, as in the cited model. */
export function stepLIF(state: LIFState, inputNA: number, timeMs: number, dtMs: number, p: LIFParameters = SHIU_PARAMETERS): boolean {
  if (![state.membraneMV, state.synapticMV, state.refractoryUntilMs, inputNA, timeMs].every(Number.isFinite)) throw new RangeError('LIF state and input must be finite');
  const c = lifCoefficients(dtMs, p);
  if (timeMs + 1e-10 < state.refractoryUntilMs) return false;
  state.membraneMV = p.restMV + (state.membraneMV - p.restMV) * c.membraneDecay + state.synapticMV * c.coupling + inputNA * c.currentGain;
  state.synapticMV *= c.synapseDecay;
  if (state.membraneMV > p.thresholdMV) {
    state.membraneMV = p.resetMV; state.synapticMV = 0; state.refractoryUntilMs = timeMs + dtMs + p.refractoryMs;
    return true;
  }
  return false;
}
