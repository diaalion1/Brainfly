import { integer } from '../foundation.ts';

/** Cap a neural batch at the next global training boundary without consuming it.
 * Due boundaries are settled by the caller before delivering the next snapshot.
 * This helper owns no neural, physical or session state.
 */
export function nextTrainingBatch(proposedTicks: number, globalTick: number, boundaries: readonly number[]): number {
  integer(proposedTicks, 'proposed batch ticks', 1);
  integer(globalTick, 'global training tick');
  let count = proposedTicks;
  for (const boundary of boundaries) {
    integer(boundary, 'global training boundary');
    if (boundary > globalTick) count = Math.min(count, boundary - globalTick);
  }
  return count;
}
