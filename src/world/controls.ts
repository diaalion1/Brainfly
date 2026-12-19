import type { Id, Vec3 } from '../contracts.ts';
import { ContractError } from '../foundation.ts';
import { WorldSensorEnvironment } from '../mapping/world-sensors.ts';
import { WorldPhysics, validateVector } from './physics.ts';

export type WorldExtraKind = 'water' | 'predator';
export type WorldExtra = Readonly<{ id: Id; kind: WorldExtraKind; position: Vec3; color: number }>;

/** Explicit operator placement only. Neither entity reads a fly's goals or moves it. */
export class WorldExtras {
  #entries = new Map<Id, WorldExtra>();
  #world: WorldPhysics;
  #environment: WorldSensorEnvironment;
  constructor(world: WorldPhysics, environment: WorldSensorEnvironment) { this.#world = world; this.#environment = environment; }
  add(kind: WorldExtraKind, id: Id, floorPosition: Vec3): WorldExtra {
    if (kind !== 'water' && kind !== 'predator') throw new ContractError('WORLD_EXTRA', 'Choose water or predator.');
    validateVector(floorPosition);
    if (this.#entries.size >= 64) throw new ContractError('CAPACITY', 'Remove a water or predator object before adding more than 64.');
    const allSources = Object.values(this.#environment.sources()).flat();
    if (this.#world.bodies().some(body => body.fly.id === id) || this.#world.objectStates().some(object => object.id === id) || allSources.some(source => source.id === id)) throw new ContractError('DUPLICATE', `Duplicate world entity ${id}`);
    const halfExtents = kind === 'water' ? { x: .0012, y: .00003, z: .0012 } : { x: .0012, y: .0012, z: .0008 };
    if (Math.abs(floorPosition.x) + halfExtents.x > this.#world.arenaHalfSize || Math.abs(floorPosition.z) + halfExtents.z > this.#world.arenaHalfSize) throw new ContractError('BOUNDS', 'Place this object fully inside the arena.');
    const position = { x: floorPosition.x, y: halfExtents.y, z: floorPosition.z };
    this.#world.addObject({ id, position, halfExtents, massKg: 0 });
    try {
      if (kind === 'water') this.#environment.setWater({ id, position: { ...position, y: 2 * halfExtents.y }, radius: .0017, humidityDelta: .5 });
      else this.#environment.setPredator({ id, contrast: 1 });
    } catch (error) { this.#world.remove(id); throw error; }
    const entry = Object.freeze({ id, kind, position: Object.freeze(position), color: kind === 'water' ? 0x74b8d3 : 0xc58169 });
    this.#entries.set(id, entry); return structuredClone(entry);
  }
  remove(id: Id): void {
    if (!this.#entries.has(id)) throw new ContractError('WORLD_EXTRA', 'Choose an existing water or predator object.');
    this.#world.remove(id); this.#environment.removeSource(id); this.#entries.delete(id);
  }
  entries(): readonly WorldExtra[] { return structuredClone([...this.#entries.values()]); }
}
