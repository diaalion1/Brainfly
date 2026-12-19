import type { Id } from '../contracts.ts';
import { ContractError, finite } from '../foundation.ts';
import type { SensoryFrame, SensoryLevel } from './sensory.ts';

export type InternalState = Readonly<{ hunger: number; stress: number }>;
export const ZERO_INTERNAL_STATE: InternalState = Object.freeze({ hunger: 0, stress: 0 });
export const INTERNAL_STATE_ASSUMPTIONS = Object.freeze([
  'Hunger is an imposed normalized state. It multiplies existing food-odor and sugar receptor exposure by 1+hunger, capped at the existing normalized sensory limit. Zero hunger preserves the historical input. No food exposure means no appetite current. This is sensory gain modulation, not a reconstructed hunger circuit or caloric homeostasis.',
  'Stress is an imposed normalized state. It supplies tonic bilateral input through the already disclosed noxious/aversive afferent proxy, taking the maximum with sampled physical threat. Structural head damage attenuates this proxy. It is not a native stress-neuron identification or validated physiology.',
  'These per-fly RAM controls only compose sensory inputs before receptor encoding; they never choose motors, forces, weights or reinforcement. Isolated training excludes them with all other physical/interoceptive inputs. Reset clears the imposed state to zero.',
]);

const scale = (value: SensoryLevel, gain: number): SensoryLevel => typeof value === 'number' ? Math.min(1, value * gain) : { left: Math.min(1, value.left * gain), right: Math.min(1, value.right * gain) };
const side = (value: SensoryLevel, which: 'left' | 'right'): number => typeof value === 'number' ? value : value[which];

/** Volatile state only; no worker, storage, world mutation or learned-weight access. */
export class InternalStateInputs {
  #states = new Map<Id, InternalState>();
  set(id: Id, next: InternalState): void {
    if (!id || id.length > 256) throw new ContractError('ID', 'Internal state requires a fly ID.');
    const state = Object.freeze({ hunger: finite(next.hunger, 'hunger', 0, 1), stress: finite(next.stress, 'stress', 0, 1) });
    this.#states.set(id, state);
  }
  read(id: Id): InternalState { return this.#states.get(id) ?? ZERO_INTERNAL_STATE; }
  reset(id?: Id): void { if (id === undefined) this.#states.clear(); else this.#states.delete(id); }
  snapshot(): Readonly<Record<Id, InternalState>> { return Object.freeze(Object.fromEntries([...this.#states].map(([id, state]) => [id, { ...state }]))); }
  apply(id: Id, frame: Pick<SensoryFrame, 'levels' | 'features'>, headHealth = 1): Pick<SensoryFrame, 'levels' | 'features'> {
    finite(headHealth, 'internal sensory head health', 0, 1);
    const state = this.read(id), gain = 1 + state.hunger;
    const levels = { ...frame.levels }, features = { ...frame.features };
    if (levels.gustatory !== undefined) levels.gustatory = scale(levels.gustatory, gain);
    if (features.foodOdor !== undefined) features.foodOdor = scale(features.foodOdor, gain);
    // Explicit selective food features override broad olfaction in the encoder.
    // Avoid scaling pooled alarm mass or courtship cues with hunger.
    if (state.stress > 0) {
      const physical = features.noxious ?? 0, tonic = state.stress * headHealth;
      features.noxious = { left: Math.max(side(physical, 'left'), tonic), right: Math.max(side(physical, 'right'), tonic) };
    }
    return { levels, features };
  }
}
