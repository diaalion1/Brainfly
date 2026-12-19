import type { Stimulus } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import type { ReceptorProfile, SensoryReceptor } from '../mapping/sensory.ts';

export type TrainingCueType = 'light' | 'food-odor';
export type TrainingOutcome = 'sugar' | 'punishment' | 'unpaired';
export type TrainingControls = Readonly<{
  cueType: TrainingCueType; intensity: number; outcome: TrainingOutcome;
  strength: number; dopamine: number; windowTicks: number; washoutTicks?: number;
}>;
export type TrainingProtocol = Readonly<{
  cue: string; label: string; cueType: TrainingCueType; intensity: number; kind: 'pairing' | 'probe'; outcome: TrainingOutcome;
  reward: number; dopamine: number; windowTicks: number; washoutTicks?: number; isolated?: boolean;
  currents: Stimulus['currents']; cueCurrents: Stimulus['currents']; reinforcementCurrents: Stimulus['currents']; disclosure: string;
}>;

export const TRAINING_INPUT_DISCLOSURE = 'Experimental current injection into declared sensory populations. Light, generic food odor, gustatory sugar and noxious input are engineering proxies with uncalibrated 1 nA maximum gain; they do not identify specific biological reward cells.';

function currents(population: readonly SensoryReceptor[], intensity: number, name: string): Stimulus['currents'] {
  if (!population.length) throw new ContractError('TRAINING_UNAVAILABLE', `${name} receptors are unavailable in this brain. Choose an available cue or switch fidelity explicitly.`);
  return Object.freeze(population.map(receptor => Object.freeze({ receptorId: receptor.id,
    currentNA: intensity * finite(receptor.currentGain, `${name} receptor gain`, Number.MIN_VALUE, 1) })));
}

/** Maps declared receptor identities only. Time, neural stepping and reinforcement belong to the session runner. */
export function buildTrainingProtocol(profile: ReceptorProfile, controls: TrainingControls, probe = false): TrainingProtocol {
  if (controls.cueType !== 'light' && controls.cueType !== 'food-odor') throw new ContractError('TRAINING_CUE', 'Choose a light or food odor cue.');
  if (!['sugar', 'punishment', 'unpaired'].includes(controls.outcome)) throw new ContractError('TRAINING_OUTCOME', 'Choose sugar, punishment or an unpaired cue.');
  const intensity = finite(controls.intensity, 'cue intensity', 0, 1), strength = finite(controls.strength, 'outcome strength', 0, 1);
  const dopamine = finite(controls.dopamine, 'dopamine gate', 0, 1), windowTicks = integer(controls.windowTicks, 'training window ticks', 2, 1000000);
  const washoutTicks = integer(controls.washoutTicks ?? 0, 'cue-free settling ticks', 0, 5000);
  const cue = controls.cueType === 'light' ? 'Light cue' : 'Food odor cue';
  const cueCurrents = currents(controls.cueType === 'light' ? profile.populations.visual : profile.features.foodOdor, intensity, cue);
  const outcome = probe ? 'unpaired' : controls.outcome, kind = outcome === 'unpaired' ? 'probe' : 'pairing';
  const reinforcementCurrents = outcome === 'unpaired' ? Object.freeze([]) : currents(outcome === 'sugar' ? profile.populations.gustatory : profile.features.noxious, strength, outcome === 'sugar' ? 'Gustatory sugar proxy' : 'Noxious punishment proxy');
  const combined = new Map<string, number>();
  for (const current of [...cueCurrents, ...reinforcementCurrents]) combined.set(current.receptorId, (combined.get(current.receptorId) ?? 0) + current.currentNA);
  return Object.freeze({ cue, label: `${cue} · ${outcome === 'sugar' ? 'sugar pairing' : outcome === 'punishment' ? 'aversive pairing' : 'unreinforced probe'}`,
    cueType: controls.cueType, intensity, kind, outcome, reward: outcome === 'unpaired' ? 0 : outcome === 'sugar' ? strength : -strength,
    dopamine: outcome === 'unpaired' ? 0 : dopamine, windowTicks, washoutTicks, cueCurrents, reinforcementCurrents,
    currents: Object.freeze([...combined].map(([receptorId, currentNA]) => Object.freeze({ receptorId, currentNA }))), disclosure: TRAINING_INPUT_DISCLOSURE });
}
