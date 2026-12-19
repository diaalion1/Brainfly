import type { Id } from '../contracts.ts';
import { ContractError } from '../foundation.ts';
import type { CrushAxis, ObjectState, WorldPhysics } from './physics.ts';
import type { ParticleScentField } from './scent.ts';

/** The object and scent barrier share exactly the same compressed geometry.
 * Static scent barriers are axis aligned. This operator never drives fly motors. */
export function crushWorldObject(world: WorldPhysics, scent: ParticleScentField, id: Id, forceN: number, axis: CrushAxis = 'y'): ObjectState {
  const old = world.objectStates().find(object => object.id === id);
  if (!old) throw new ContractError('UNKNOWN', `Unknown object ${id}`);
  const barrier = scent.barriers().find(candidate => candidate.id === id);
  if (barrier && (old.massKg !== 0 || Math.abs(old.quaternion.x) + Math.abs(old.quaternion.y) + Math.abs(old.quaternion.z) > 1e-10)) throw new ContractError('CRUSH_BARRIER', 'A scent barrier must remain static and axis aligned.');
  if (barrier && (['x', 'y', 'z'] as const).some(key => Math.abs(old.position[key] - old.halfExtents[key] - barrier.min[key]) > 1e-12 || Math.abs(old.position[key] + old.halfExtents[key] - barrier.max[key]) > 1e-12)) throw new ContractError('CRUSH_BARRIER', 'Object and scent barrier geometry must agree before compression.');
  const next = world.crushObject(id, forceN, axis);
  if (barrier) {
    // Preserve the exact anchored face. Recomputing centre-minus-halfExtent
    // can yield -2e-20 at the floor and fail the bounded field after mutation.
    const max = { ...barrier.max, [axis]: barrier.min[axis] + next.halfExtents[axis] * 2 };
    scent.addBarrier({ id, min: { ...barrier.min }, max });
  }
  return next;
}
