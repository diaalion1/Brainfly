import type { BrainBackend, Stimulus } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import { encodeSensoryFrame } from '../mapping/sensory.ts';
import type { ReceptorProfile, SensoryFrame } from '../mapping/sensory.ts';
import { reproductiveCurrents, reproductivePools, ZERO_REPRODUCTIVE_OBSERVATION } from '../reproduction/neural.ts';
import type { ReproductiveConfig, ReproductiveObservation } from '../reproduction/neural.ts';

/** The world supplies observations, never a brain tick or a motor command. */
export type WorldSensoryInput = Readonly<{
  levels: SensoryFrame['levels'];
  features?: SensoryFrame['features'];
  heldReceptorDrive?: boolean;
  reproduction?: ReproductiveObservation;
  trainingCurrents?: Stimulus['currents'];
  isolatedTraining?: boolean;
}>;
export type WorldSensoryInputs = Readonly<Record<string, WorldSensoryInput>>;

/** Pure preparation lets a worker validate every fly before changing any input. */
export function prepareSensorySnapshot(profile: ReceptorProfile, localTick: number, input: WorldSensoryInput, reproduction?: ReproductiveConfig): Stimulus {
  integer(localTick, 'receiving brain local tick');
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => key !== 'levels' && key !== 'features' && key !== 'heldReceptorDrive' && key !== 'reproduction' && key !== 'trainingCurrents' && key !== 'isolatedTraining') ||
      (input.heldReceptorDrive !== undefined && typeof input.heldReceptorDrive !== 'boolean') || (input.isolatedTraining !== undefined && typeof input.isolatedTraining !== 'boolean')) {
    throw new ContractError('SENSORY_PACKET', 'Invalid world sensory input');
  }
  const encoded = encodeSensoryFrame(profile, { tick: localTick, levels: input.isolatedTraining ? {} : input.levels, ...(!input.isolatedTraining && input.features !== undefined ? { features: input.features } : {}) });
  if (!input.heldReceptorDrive && !reproduction && !input.reproduction && input.trainingCurrents === undefined) return encoded;
  // Explicit operator experiment, merged at the same local-tick boundary. It
  // never stimulates a motor or substitutes for a sampled environmental input.
  const currents = new Map(encoded.currents.map(current => [current.receptorId, current.currentNA]));
  if (!input.isolatedTraining && (reproduction || input.reproduction)) {
    const reproductive = reproductiveCurrents(profile, localTick, reproduction ?? { sex: 'female', matingDrive: 0, receptivity: 0 }, input.reproduction ?? ZERO_REPRODUCTIVE_OBSERVATION);
    for (const current of reproductive.currents) currents.set(current.receptorId, Math.max(currents.get(current.receptorId) ?? 0, current.currentNA));
  }
  if (!input.isolatedTraining && input.heldReceptorDrive) for (const receptor of profile.receptors.slice(0, 16)) currents.set(receptor.id, Math.min(100, (currents.get(receptor.id) ?? 0) + 1));
  if (input.trainingCurrents !== undefined) {
    if (!Array.isArray(input.trainingCurrents) || input.trainingCurrents.length > 20000) throw new ContractError('TRAINING_RECEPTOR', 'Training currents must be a bounded receptor array');
    // Supplemental interoceptive/courtship pools are genuine backend-declared
    // sensory cells too; environmental profiles deliberately omit those cells.
    const receptors = new Set([...profile.receptors.map(cell => cell.id), ...Object.values(reproductivePools(profile)).flat()]);
    const seen = new Set<string>();
    for (const current of input.trainingCurrents) {
      if (!current || typeof current !== 'object' || !receptors.has(current.receptorId) || seen.has(current.receptorId)) throw new ContractError('TRAINING_RECEPTOR', 'Training requires distinct declared sensory receptors only');
      finite(current.currentNA, 'training current', -100, 100); seen.add(current.receptorId);
      currents.set(current.receptorId, Math.max(-100, Math.min(100, (currents.get(current.receptorId) ?? 0) + current.currentNA)));
    }
  }
  return Object.freeze({ tick: localTick, currents: Object.freeze([...currents].map(([receptorId, currentNA]) => Object.freeze({ receptorId, currentNA }))) });
}

export async function deliverWorldSnapshot(brain: Pick<BrainBackend, 'stimulate'>, profile: ReceptorProfile, localTick: number, input: WorldSensoryInput): Promise<void> {
  await brain.stimulate(prepareSensorySnapshot(profile, localTick, input));
}
