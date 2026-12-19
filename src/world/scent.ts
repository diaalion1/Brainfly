import type { Id, ScentField, ScentSnapshot, ScentSource, Vec3 } from '../contracts.ts';
import { ContractError, finite, integer, SeededRandom } from '../foundation.ts';
import { validateVector } from './physics.ts';

export type Chemical = Readonly<{ id: Id; label: string; color: number; diffusionM2S: number; decayPerSecond: number }>;
/** Engineering transport presets in arbitrary mass units, not measured pheromone chemistry. */
export const DEFAULT_CHEMICALS: readonly Chemical[] = Object.freeze([
  { id: 'food', label: 'Food odor (generic)', color: 0xd4b477, diffusionM2S: 1e-7, decayPerSecond: .09 },
  { id: 'alarm', label: 'Alarm blend (hypothesis)', color: 0xeb796e, diffusionM2S: 1.4e-7, decayPerSecond: .18 },
  { id: 'aggregation', label: 'Aggregation blend (hypothesis)', color: 0x82bd97, diffusionM2S: 8e-8, decayPerSecond: .07 },
  { id: 'male', label: 'Male-associated cue (generic)', color: 0x8eafff, diffusionM2S: 4e-8, decayPerSecond: .04 },
  { id: 'female', label: 'Female-associated cue (generic)', color: 0xd49bdf, diffusionM2S: 4e-8, decayPerSecond: .04 },
  { id: 'custom', label: 'Custom chemical', color: 0xeee0a1, diffusionM2S: 1e-7, decayPerSecond: .1 }
]);
export type ScentParticle = Readonly<{ id: number; chemical: Id; position: Vec3; mass: number }>;
type Particle = { id: number; chemical: Id; position: { x: number; y: number; z: number }; mass: number };
export type ScentBarrier = Readonly<{ id: Id; min: Vec3; max: Vec3 }>;
export type WindSource = Readonly<{ id: Id; position: Vec3; velocity: Vec3; radius: number }>;
type SourceRecord = { source: ScentSource; credit: number };
export type ScentStats = Readonly<{ elapsedSeconds: number; simulatedSeconds: number; activeParticles: number; activeMass: number; emittedMass: number; decayedMass: number; escapedMass: number; coalescedParticles: number; fieldVoxelVolumeM3: number }>;

/**
 * Lagrangian advection–diffusion. These weighted parcels are BOTH the visible particles
 * and the sole mass deposited into the concentration raster. No unrelated decorative plume.
 * Fixed 20ms transport; seeded Brownian diffusion; reflecting arena and solid AABBs.
 * A prescribed incompressible analytic eddy field approximates turbulence (not CFD).
 */
export class ParticleScentField implements ScentField {
  readonly bounds: Readonly<{ min: Vec3; max: Vec3 }>;
  readonly resolution: readonly [number, number, number];
  readonly transportSeconds: number;
  readonly maxParticles: number;
  readonly packetsPerSecond: number;
  #chemicals = new Map<Id, Chemical>();
  #sources = new Map<Id, SourceRecord>();
  #paint = new Map<Id, Map<Id, number>>();
  #flyPositions = new Map<Id, Vec3>();
  #barriers = new Map<Id, ScentBarrier>();
  #windSources = new Map<Id, WindSource>();
  #particles: Particle[] = [];
  #fields = new Map<Id, Float64Array>();
  #rng: SeededRandom;
  #phases: readonly number[];
  #accumulator = 0;
  #elapsed = 0;
  #simulated = 0;
  #nextId = 0;
  #dirty = true;
  #emitted = 0;
  #decayed = 0;
  #escaped = 0;
  #coalesced = 0;
  #turbulence: number;
  #paintCredits = new Map<string, number>();
  #particleVersion = 0;
  #sourceVersion = 0;
  #chemicalVersion = 0;

  /** Render revisions let observers reuse buffers while the corresponding data is unchanged. */
  get particleVersion(): number { return this.#particleVersion; }
  get sourceVersion(): number { return this.#sourceVersion; }
  get chemicalVersion(): number { return this.#chemicalVersion; }

  constructor(options: { seed?: number; bounds?: { min: Vec3; max: Vec3 }; resolution?: readonly [number, number, number]; maxParticles?: number; transportSeconds?: number; packetsPerSecond?: number; turbulenceMPS?: number } = {}) {
    this.bounds = structuredClone(options.bounds ?? { min: { x: -.01, y: 0, z: -.01 }, max: { x: .01, y: .008, z: .01 } });
    validateVector(this.bounds.min); validateVector(this.bounds.max);
    for (const axis of ['x', 'y', 'z'] as const) if (this.bounds.max[axis] <= this.bounds.min[axis]) throw new ContractError('BOUNDS', 'Field bounds must have positive volume');
    this.resolution = [...(options.resolution ?? [32, 12, 32])] as [number, number, number];
    for (const count of this.resolution) integer(count, 'field resolution', 2, 128);
    this.maxParticles = integer(options.maxParticles ?? 12000, 'max particles', 64, 100000);
    this.transportSeconds = finite(options.transportSeconds ?? .02, 'scent transport seconds', .001, .1);
    this.packetsPerSecond = finite(options.packetsPerSecond ?? 40, 'packets per second', 1, 1000);
    this.#turbulence = finite(options.turbulenceMPS ?? .00015, 'turbulence m/s', 0, .1);
    this.#rng = new SeededRandom(options.seed ?? 20261021);
    this.#phases = Array.from({ length: 3 }, () => this.#rng.next() * Math.PI * 2);
    for (const chemical of DEFAULT_CHEMICALS) this.registerChemical(chemical);
  }
  registerChemical(chemical: Chemical): void {
    this.#id(chemical.id); if (!chemical.label || chemical.label.length > 200) throw new ContractError('LABEL', 'Chemical label required');
    integer(chemical.color, 'chemical color', 0, 0xffffff); finite(chemical.diffusionM2S, 'diffusion m²/s', 0, .001); finite(chemical.decayPerSecond, 'decay /s', 0, 1000);
    if (!this.#chemicals.has(chemical.id) && this.#chemicals.size >= 32) throw new ContractError('CAPACITY', 'At most 32 simultaneous chemical channels');
    this.#chemicals.set(chemical.id, { ...chemical }); this.#dirty = true; this.#chemicalVersion++;
  }
  chemicals(): readonly Chemical[] { return [...this.#chemicals.values()].map(value => ({ ...value })); }
  emit(source: ScentSource): void {
    this.#id(source.id); this.#chemical(source.chemical); this.#position(source.position); finite(source.emissionPerSecond, 'emission /s', 0, 1e6);
    if (!this.#sources.has(source.id) && this.#sources.size >= 256) throw new ContractError('CAPACITY', 'At most 256 scent sources');
    this.#sources.set(source.id, { source: structuredClone(source), credit: this.#sources.get(source.id)?.credit ?? 0 }); this.#sourceVersion++;
  }
  removeSource(id: Id): void { if (this.#sources.delete(id)) this.#sourceVersion++; }
  sources(): readonly ScentSource[] { return [...this.#sources.values()].map(record => structuredClone(record.source)); }
  paint(fly: Id, chemical: Id, amount: number): void {
    this.#id(fly); this.#chemical(chemical); finite(amount, 'paint emission amount /s', 0, 1e6);
    if (!this.#paint.has(fly) && this.#paint.size >= 256) throw new ContractError('CAPACITY', 'At most 256 painted flies');
    const channels = this.#paint.get(fly) ?? new Map<Id, number>(); channels.set(chemical, amount); this.#paint.set(fly, channels);
  }
  removePaint(fly: Id, chemical: Id): void { this.#paint.get(fly)?.delete(chemical); this.#paintCredits.delete(JSON.stringify([fly, chemical])); if (this.#paint.get(fly)?.size === 0) this.#paint.delete(fly); }
  removeFlyPaint(fly: Id): void { for (const chemical of this.#paint.get(fly)?.keys() ?? []) this.#paintCredits.delete(JSON.stringify([fly, chemical])); this.#paint.delete(fly); this.#flyPositions.delete(fly); }
  updateFlyPosition(fly: Id, position: Vec3): void { this.#id(fly); validateVector(position); this.#flyPositions.set(fly, { ...position }); }
  addBarrier(barrier: ScentBarrier): void {
    this.#id(barrier.id); this.#position(barrier.min); this.#position(barrier.max);
    for (const axis of ['x', 'y', 'z'] as const) if (barrier.max[axis] <= barrier.min[axis]) throw new ContractError('BOUNDS', 'Barrier must have positive extents');
    // Requiring clear space avoids silently deleting scent already inside a new solid.
    if (this.#particles.some(particle => this.#insideBox(particle.position, barrier))) throw new ContractError('OCCUPIED', 'Move/remove existing scent parcels before placing an overlapping barrier');
    this.#barriers.set(barrier.id, structuredClone(barrier)); this.#dirty = true;
  }
  removeBarrier(id: Id): void { this.#barriers.delete(id); this.#dirty = true; }
  barriers(): readonly ScentBarrier[] { return structuredClone([...this.#barriers.values()]); }
  addWindSource(source: WindSource): void {
    this.#id(source.id); this.#position(source.position); validateVector(source.velocity, 'wind velocity', 1); finite(source.radius, 'wind radius', .00001, 100);
    this.#windSources.set(source.id, structuredClone(source));
  }
  removeWindSource(id: Id): void { this.#windSources.delete(id); }
  windSources(): readonly WindSource[] { return structuredClone([...this.#windSources.values()]); }
  /** One-shot mass tool, also useful for reproducible transport experiments. */
  deposit(chemical: Id, position: Vec3, mass: number, parcels = 1): void {
    this.#chemical(chemical); this.#position(position); finite(mass, 'deposited mass', 0, 1e9); integer(parcels, 'parcels', 1, this.maxParticles);
    if (this.#solid(position)) throw new ContractError('SOLID', 'Cannot deposit scent inside a solid barrier');
    if (mass === 0) return;
    this.#particleVersion++;
    for (let i = 0; i < parcels; i++) this.#insert(chemical, position, mass / parcels);
    this.#emitted += mass; this.#dirty = true;
  }
  step(dtSeconds: number, wind: Vec3): void {
    finite(dtSeconds, 'scent dt', 0, .25); validateVector(wind, 'wind velocity', 1);
    this.#elapsed += dtSeconds; this.#accumulator += dtSeconds;
    while (this.#accumulator + 1e-12 >= this.transportSeconds) {
      this.#transport(this.transportSeconds, wind); this.#accumulator = Math.max(0, this.#accumulator - this.transportSeconds); this.#simulated += this.transportSeconds;
    }
  }
  #transport(dt: number, wind: Vec3): void {
    for (const record of this.#sources.values()) {
      record.credit += this.packetsPerSecond * dt;
      const count = Math.floor(record.credit + 1e-10); record.credit -= count;
      if (count > 0 && record.source.emissionPerSecond > 0 && !this.#solid(record.source.position)) this.deposit(record.source.chemical, record.source.position, count * record.source.emissionPerSecond / this.packetsPerSecond, count);
    }
    for (const [fly, channels] of this.#paint) {
      const position = this.#flyPositions.get(fly); if (!position || !this.#inBounds(position) || this.#solid(position)) continue;
      for (const [chemical, amount] of channels) {
        const key = JSON.stringify([fly, chemical]); const credit = (this.#paintCredits.get(key) ?? 0) + this.packetsPerSecond * dt;
        const count = Math.floor(credit + 1e-10); this.#paintCredits.set(key, credit - count);
        if (count > 0 && amount > 0) this.deposit(chemical, position, count * amount / this.packetsPerSecond, count);
      }
    }
    for (const particle of this.#particles) {
      const chemical = this.#chemical(particle.chemical);
      const keep = Math.exp(-chemical.decayPerSecond * dt); const mass = particle.mass * keep;
      this.#decayed += particle.mass - mass; particle.mass = mass;
      const velocity = this.#wind(particle.position, wind);
      const sigma = Math.sqrt(2 * chemical.diffusionM2S * dt);
      const proposal = { x: particle.position.x + velocity.x * dt + (sigma > 0 ? this.#normal() * sigma : 0), y: particle.position.y + velocity.y * dt + (sigma > 0 ? this.#normal() * sigma : 0), z: particle.position.z + velocity.z * dt + (sigma > 0 ? this.#normal() * sigma : 0) };
      // Fold any excursion across reflecting walls, including extreme drift/diffusion.
      for (const axis of ['x', 'y', 'z'] as const) {
        const min = this.bounds.min[axis], size = this.bounds.max[axis] - min;
        if (proposal[axis] >= min && proposal[axis] <= min + size) continue;
        let position = ((proposal[axis] - min) % (2 * size) + 2 * size) % (2 * size);
        if (position > size) position = 2 * size - position; proposal[axis] = min + position;
      }
      // Segment/slab test prevents thin-barrier tunnelling. Collision is no-flux:
      // retain the old parcel position for this substep, including tangential motion.
      if (![...this.#barriers.values()].some(barrier => this.#segmentHits(particle.position, proposal, barrier))) particle.position = proposal;
    }
    // Remove only masses below IEEE-safe relevance, and account for them explicitly.
    this.#particles = this.#particles.filter(particle => { if (particle.mass >= 1e-20) return true; this.#escaped += particle.mass; return false; });
    this.#dirty = true; this.#particleVersion++;
  }
  #wind(position: Vec3, base: Vec3): { x: number; y: number; z: number } {
    const k = 900, time = this.#simulated * .7;
    const value = { x: base.x + this.#turbulence * Math.sin(k * position.z + time + this.#phases[0]!), y: base.y + this.#turbulence * .3 * Math.sin(k * position.x + time + this.#phases[1]!), z: base.z + this.#turbulence * Math.cos(k * position.y + time + this.#phases[2]!) };
    for (const source of this.#windSources.values()) {
      if (this.#solid(source.position)) continue;
      const distance = Math.hypot(position.x - source.position.x, position.y - source.position.y, position.z - source.position.z);
      if ([...this.#barriers.values()].some(barrier => this.#segmentHits(source.position, position, barrier))) continue;
      const weight = Math.max(0, 1 - distance / source.radius) ** 2;
      value.x += source.velocity.x * weight; value.y += source.velocity.y * weight; value.z += source.velocity.z * weight;
    }
    return value;
  }
  #normal(): number { return Math.sqrt(-2 * Math.log(Math.max(Number.MIN_VALUE, this.#rng.next()))) * Math.cos(2 * Math.PI * this.#rng.next()); }
  #insert(chemical: Id, position: Vec3, mass: number): void {
    if (this.#particles.length < this.maxParticles) { this.#particles.push({ id: this.#nextId++, chemical, position: { ...position }, mass }); return; }
    // Capacity coalesces mass, never silently discards it or substitutes a decorative cloud.
    let nearest: Particle | undefined, distance = Infinity;
    for (const candidate of this.#particles) {
      if (candidate.chemical !== chemical || [...this.#barriers.values()].some(barrier => this.#segmentHits(candidate.position, position, barrier))) continue;
      const d = (candidate.position.x - position.x) ** 2 + (candidate.position.y - position.y) ** 2 + (candidate.position.z - position.z) ** 2;
      if (d < distance) { distance = d; nearest = candidate; }
    }
    if (!nearest) {
      // A newly introduced chemical or a source across a solid still gets a parcel.
      // Free one slot by merging an existing same-chemical, mutually visible pair.
      const previous = new Map<Id, number[]>();
      for (let i = 0; i < this.#particles.length; i++) {
        const current = this.#particles[i]!; const candidates = previous.get(current.chemical) ?? [];
        const prior = candidates.find(index => ![...this.#barriers.values()].some(barrier => this.#segmentHits(this.#particles[index]!.position, current.position, barrier)));
        if (prior !== undefined) {
          const first = this.#particles[prior]!, total = first.mass + current.mass;
          first.position = { x: (first.position.x * first.mass + current.position.x * current.mass) / total, y: (first.position.y * first.mass + current.position.y * current.mass) / total, z: (first.position.z * first.mass + current.position.z * current.mass) / total };
          first.mass = total; this.#particles.splice(i, 1); this.#coalesced++;
          this.#particles.push({ id: this.#nextId++, chemical, position: { ...position }, mass }); return;
        }
        candidates.push(i); previous.set(current.chemical, candidates);
      }
      throw new ContractError('CAPACITY', 'Particle budget full with mutually isolated parcels; increase the explicit particle budget');
    }
    const total = nearest.mass + mass;
    const merged = { x: (nearest.position.x * nearest.mass + position.x * mass) / total, y: (nearest.position.y * nearest.mass + position.y * mass) / total, z: (nearest.position.z * nearest.mass + position.z * mass) / total };
    // Avoid merging mass through solids; keep the existing valid position instead.
    if (!this.#solid(merged) && ![...this.#barriers.values()].some(barrier => this.#segmentHits(nearest!.position, position, barrier))) nearest.position = merged;
    nearest.mass = total; this.#coalesced++;
  }
  #stencil(position: Vec3): { index: number; weight: number }[] {
    const axes = (['x', 'y', 'z'] as const).map((axis, i) => {
      const count = this.resolution[i]!;
      const value = Math.max(0, Math.min(count - 1, (position[axis] - this.bounds.min[axis]) / (this.bounds.max[axis] - this.bounds.min[axis]) * count - .5));
      const lower = Math.floor(value); return { lower, upper: Math.min(count - 1, lower + 1), alpha: value - lower };
    });
    const entries = new Map<number, number>();
    for (let i = 0; i < 8; i++) {
      const ix = i & 1, iy = i >> 1 & 1, iz = i >> 2 & 1;
      const x = ix ? axes[0]!.upper : axes[0]!.lower, y = iy ? axes[1]!.upper : axes[1]!.lower, z = iz ? axes[2]!.upper : axes[2]!.lower;
      const center = { x: this.bounds.min.x + (x + .5) / this.resolution[0] * (this.bounds.max.x - this.bounds.min.x), y: this.bounds.min.y + (y + .5) / this.resolution[1] * (this.bounds.max.y - this.bounds.min.y), z: this.bounds.min.z + (z + .5) / this.resolution[2] * (this.bounds.max.z - this.bounds.min.z) };
      if (this.#solid(center) || [...this.#barriers.values()].some(barrier => this.#segmentHits(position, center, barrier))) continue;
      const index = x + this.resolution[0] * (y + this.resolution[1] * z);
      const weight = (ix ? axes[0]!.alpha : 1 - axes[0]!.alpha) * (iy ? axes[1]!.alpha : 1 - axes[1]!.alpha) * (iz ? axes[2]!.alpha : 1 - axes[2]!.alpha);
      entries.set(index, (entries.get(index) ?? 0) + weight);
    }
    const total = [...entries.values()].reduce((a, b) => a + b, 0);
    if (total > 0) return [...entries].map(([index, weight]) => ({ index, weight: weight / total }));
    // Coarse barrier boundaries can hide all eight local centers. Find the nearest
    // visible free center rather than losing parcel mass or leaking it through a wall.
    let nearest = -1, nearestDistance = Infinity;
    for (let z = 0; z < this.resolution[2]; z++) for (let y = 0; y < this.resolution[1]; y++) for (let x = 0; x < this.resolution[0]; x++) {
      const center = { x: this.bounds.min.x + (x + .5) / this.resolution[0] * (this.bounds.max.x - this.bounds.min.x), y: this.bounds.min.y + (y + .5) / this.resolution[1] * (this.bounds.max.y - this.bounds.min.y), z: this.bounds.min.z + (z + .5) / this.resolution[2] * (this.bounds.max.z - this.bounds.min.z) };
      const distance = (center.x - position.x) ** 2 + (center.y - position.y) ** 2 + (center.z - position.z) ** 2;
      if (distance >= nearestDistance || this.#solid(center) || [...this.#barriers.values()].some(barrier => this.#segmentHits(position, center, barrier))) continue;
      nearestDistance = distance; nearest = x + this.resolution[0] * (y + this.resolution[1] * z);
    }
    if (nearest < 0) throw new ContractError('RESOLUTION', 'No field voxel resolves this free-space pocket; increase concentration-field resolution or move the source');
    return [{ index: nearest, weight: 1 }];
  }
  #raster(): void {
    if (!this.#dirty) return;
    const volume = this.#voxelVolume(); const size = this.resolution.reduce((a, b) => a * b, 1);
    for (const chemical of this.#chemicals.keys()) { let field = this.#fields.get(chemical); if (!field) { field = new Float64Array(size); this.#fields.set(chemical, field); } else field.fill(0); }
    for (const particle of this.#particles) {
      const field = this.#fields.get(particle.chemical)!;
      for (const entry of this.#stencil(particle.position)) field[entry.index] = field[entry.index]! + particle.mass * entry.weight / volume;
    }
    this.#dirty = false;
  }
  sampleScent(position: Vec3): { status: 'ready'; concentration: Readonly<Record<Id, number>> } {
    validateVector(position); const concentration: Record<Id, number> = Object.create(null) as Record<Id, number>;
    if (!this.#inBounds(position) || this.#solid(position)) return { status: 'ready', concentration };
    this.#raster(); const stencil = this.#stencil(position);
    for (const [chemical, field] of this.#fields) {
      let value = 0; for (const entry of stencil) value += field[entry.index]! * entry.weight;
      if (value > 0) concentration[chemical] = value;
    }
    return { status: 'ready', concentration };
  }
  fieldMass(chemical: Id): number { this.#chemical(chemical); this.#raster(); const field = this.#fields.get(chemical); if (!field) return 0; return field.reduce((a, b) => a + b, 0) * this.#voxelVolume(); }
  particles(): readonly ScentParticle[] { return this.#particles.map(particle => ({ ...particle, position: { ...particle.position } })); }
  /** Copy the same mass-carrying parcels into reusable GPU attribute buffers without exposing mutable state. */
  writeParticleBuffers(positions: Float32Array, colors: Float32Array, palette: ReadonlyMap<Id, Readonly<{ r: number; g: number; b: number }>>): number {
    const count = this.#particles.length;
    if (positions.length < count * 3 || colors.length < count * 3) throw new ContractError('CAPACITY', 'Particle attribute buffers must fit every active parcel');
    for (const particle of this.#particles) if (!palette.has(particle.chemical)) throw new ContractError('CHEMICAL', `Missing render color for ${particle.chemical}`);
    for (let i = 0; i < count; i++) {
      const particle = this.#particles[i]!, color = palette.get(particle.chemical)!, offset = i * 3;
      positions[offset] = particle.position.x; positions[offset + 1] = particle.position.y; positions[offset + 2] = particle.position.z;
      colors[offset] = color.r; colors[offset + 1] = color.g; colors[offset + 2] = color.b;
    }
    return count;
  }
  stats(): ScentStats { return { elapsedSeconds: this.#elapsed, simulatedSeconds: this.#simulated, activeParticles: this.#particles.length, activeMass: this.#particles.reduce((a, particle) => a + particle.mass, 0), emittedMass: this.#emitted, decayedMass: this.#decayed, escapedMass: this.#escaped, coalescedParticles: this.#coalesced, fieldVoxelVolumeM3: this.#voxelVolume() }; }
  snapshot(): ScentSnapshot { return { status: 'ready', sources: [...this.#sources.values()].map(record => structuredClone(record.source)), paint: [...this.#paint].flatMap(([fly, values]) => [...values].map(([chemical, amount]) => ({ fly, chemical, amount }))) }; }
  #voxelVolume(): number { return (this.bounds.max.x - this.bounds.min.x) * (this.bounds.max.y - this.bounds.min.y) * (this.bounds.max.z - this.bounds.min.z) / this.resolution.reduce((a, b) => a * b, 1); }
  #insideBox(p: Vec3, b: ScentBarrier): boolean { return p.x >= b.min.x && p.x <= b.max.x && p.y >= b.min.y && p.y <= b.max.y && p.z >= b.min.z && p.z <= b.max.z; }
  #solid(position: Vec3): boolean { return [...this.#barriers.values()].some(barrier => this.#insideBox(position, barrier)); }
  #inBounds(p: Vec3): boolean { return p.x >= this.bounds.min.x && p.x <= this.bounds.max.x && p.y >= this.bounds.min.y && p.y <= this.bounds.max.y && p.z >= this.bounds.min.z && p.z <= this.bounds.max.z; }
  #position(position: Vec3): void { validateVector(position); if (!this.#inBounds(position)) throw new ContractError('BOUNDS', 'Scent position outside bounded field'); }
  #id(id: Id): void { if (!id || id.length > 256) throw new ContractError('ID', 'ID must contain 1–256 characters'); }
  #chemical(id: Id): Chemical { const chemical = this.#chemicals.get(id); if (!chemical) throw new ContractError('CHEMICAL', `Register unknown chemical ${id} before use`); return chemical; }
  #segmentHits(a: Vec3, b: Vec3, barrier: ScentBarrier): boolean {
    let lo = 0, hi = 1;
    for (const axis of ['x', 'y', 'z'] as const) {
      const d = b[axis] - a[axis];
      if (Math.abs(d) < 1e-20) { if (a[axis] < barrier.min[axis] || a[axis] > barrier.max[axis]) return false; continue; }
      let near = (barrier.min[axis] - a[axis]) / d, far = (barrier.max[axis] - a[axis]) / d;
      if (near > far) [near, far] = [far, near]; lo = Math.max(lo, near); hi = Math.min(hi, far); if (lo > hi) return false;
    }
    return hi >= 0 && lo <= 1;
  }
}
