import type { Id, ScentField, Vec3 } from '../contracts.ts';
import { ContractError, finite } from '../foundation.ts';
import { WorldPhysics, validateVector } from '../world/physics.ts';
import type { BodyState, PhysicalContact, PhysicalRayHit } from '../world/physics.ts';
import type { SensoryFrame, SensoryLevel, SensoryModality } from './sensory.ts';

type Side = 'left' | 'right';
type Bilateral<T> = Readonly<Record<Side, T>>;
export type LocalFieldSource = Readonly<{ id: Id; position: Vec3; radius: number; delta: number }>;
export type PhysicalLight = Readonly<{ id: Id; position: Vec3; radius: number; intensity: number }>;
export type SugarRegion = Readonly<{ id: Id; position: Vec3; radius: number; concentration: number }>;
export type VibrationSource = Readonly<{ id: Id; position: Vec3; radius: number; amplitudeMPS: number }>;
export type WaterRegion = Readonly<{ id: Id; position: Vec3; radius: number; humidityDelta: number }>;
/** References an existing physical object; threat comes from its current geometry. */
export type PhysicalPredator = Readonly<{ id: Id; contrast: number }>;
export type CourtshipPartnerObservation = Readonly<{ id: Id; sex: 'male' | 'female'; distanceM: number; visual: number; frontAlignment: number; rearContact: boolean }>;
export type WorldSensorOptions = Readonly<{
  visionDistanceM?: number; ambientLight?: number; scentHalfSaturation?: number;
  sugarHalfSaturation?: number; contactForceHalfSaturationN?: number; vibrationHalfSaturationMPS?: number;
  acousticRadiusM?: number; acousticHalfSaturation?: number; ambientHumidity?: number;
  humiditySpan?: number; ambientTemperatureC?: number; temperatureSpanC?: number;
  noxiousForceThresholdN?: number; noxiousForceHalfSaturationN?: number;
}>;
export type WorldSensorObservations = Readonly<{
  antennae: Bilateral<Vec3>; eyes: Bilateral<Vec3>; vision: Bilateral<readonly (PhysicalRayHit | null)[]>;
  olfactoryConcentrations: Bilateral<Readonly<Record<Id, number>>>;
  contacts: readonly PhysicalContact[]; sugarConcentration: number; contactForceN: number;
  vibrationSpeedMPS: number; externalVibrationMPS: number; damageFraction: number; acousticWingActivity: Bilateral<number>;
  humidity: Bilateral<number>; temperatureC: Bilateral<number>;
  noxiousForceN: Bilateral<number>; noxiousDamage: Bilateral<number>;
  courtshipPartners: readonly CourtshipPartnerObservation[];
  waterContact: number; predatorThreat: Bilateral<number>;
}>;
export type WorldSensorSample = Readonly<{
  levels: Readonly<Partial<Record<SensoryModality, SensoryLevel>>>; features: NonNullable<SensoryFrame['features']>; observations: WorldSensorObservations;
  reproduction: Readonly<{ courtshipOdor: Bilateral<number>; partnerVisual: Bilateral<number>; courtshipSong: Bilateral<number>; genitalContact: number; mountedContact: number }>;
}>;

/** Every gain/offset below is an engineering parameter, not fitted Drosophila physiology. */
export const WORLD_SENSOR_DEFAULTS = Object.freeze({
  visionDistanceM: .01, ambientLight: 0, scentHalfSaturation: 1e8, sugarHalfSaturation: 1,
  contactForceHalfSaturationN: 1e-5, vibrationHalfSaturationMPS: .01,
  acousticRadiusM: .01, acousticHalfSaturation: 1, ambientHumidity: .5,
  humiditySpan: .5, ambientTemperatureC: 25, temperatureSpanC: 15,
  noxiousForceThresholdN: 5e-5, noxiousForceHalfSaturationN: 1e-4,
});
export const WORLD_SENSOR_ASSUMPTIONS = Object.freeze([
  'Body-local +X is forward, -Z is left; antenna/eye offsets follow the procedural SI body, not empirical receptive-field anatomy.',
  'Vision is a three-ray horizontal fan per eye over actual solver geometry plus occluded point-light sampling. Ambient contrast and distance falloff are engineering proxies, not photometry or compound-eye optics.',
  'Olfaction samples actual mass-carrying concentration at each antenna. The generic modality retains its pooled observation; the historical foodOdor feature independently transduces all non-alarm mass as a coarse fallback, while alarmOdor transduces only alarm mass. Other pheromone/custom chemical selectivity and valence remain uncalibrated. The alarm preset is an arbitrary-unit CO2/stress-odor proxy, not identified pheromone chemistry. No feature concentration is inferred from goals or neighbors rather than the field.',
  'Sugar exists in explicit world-space regions and is tasted only at actual collision-manifold positions. The compound support envelope does not resolve individual tarsi or proboscis contact.',
  'Touch pools actual collision normal force and normal relative velocity; the reduced tarsal contact envelope is attenuated by mean leg health, thorax health and head health. Structural injury remains a distinct noxious feature and cannot restore a destroyed tactile receptor. Sleeping bodies retain their last valid collision manifold. External vibration is a configured substrate-velocity envelope sampled at actual contacts, not a mechanical wave solver. No damage reaction or motor response is supplied.',
  'Noxious input is separate from ordinary touch: per-side contact force above 50 microN (engineering threshold) plus structural damage. Center contact/damage feeds both sides; named left/right antenna/wing damage retains its side. This is an unvalidated tissue-injury proxy, not a measured adult nociceptor model. Ordinary body-weight floor support and configured substrate vibration do not generate a noxious feature.',
  'Audition observes neighboring neural wing actuator amplitudes with spatial falloff and structural wing health. It is an activity-envelope proxy, not measured wingbeat acoustics, song, sound pressure, frequency or an authored oscillator.',
  'Reproductive receptors sample opposite-sex male/female cue mass plus an optional registered courtship chemical, actual illuminated partner visibility, and the same motor-wing activity envelope. Sex changes static receptor tuning only. No partner implies no visual/song signal; an unpainted partner produces no odor by its identity alone. These are engineering receptor proxies, not identified courtship chemistry or reconstructed sex-specific anatomy.',
  'The genitalContact sensory input is a rear-contact proxy: actual mutual solver contact and parallel male-front/female-rear proximity can recruit neural mounting attempts. It is not proof of copulation. A separate strict mating geometry requires parallel male-above/female-below posterior terminal proximity; the caller must also verify mutual physical contact and actual reproductive motor outputs. Nominal terminal positions and all thresholds reflect the reduced upright procedural body, not calibrated genital coupling.',
  'Mounted-contact proprioception requires actual mutual opposite-sex solver contact, an upward support normal above 0.3, parallel heading, upper-body height of at least 0.45 mm, and a rear/lateral support envelope of 0.8/0.6 mm. It is a physical support observation, not a mating stage or completion signal. Synthetic support afferents drive a fixed inhibitory neural brake; scientific mode recruits existing mechanosensory source afferents without changing source connectivity. All thresholds and projections are engineering assumptions.',
  'Humidity and temperature are configurable local compact-support scalar fields, not fluid or heat solvers. Generic thermal deviation magnitude remains available; independent warmth/cooling features use signed deviation from ambient. Receptor subtype selection belongs to the input profile, not the world sampler. Moist/dry subtype tuning remains unavailable.',
  'Water is an explicit physical surface and local humidity region. Actual solver contacts overlapping the region produce a separate waterContact exposure; an uncalibrated crossmodal contact-to-hygrosensory input supplements humidity. Water never adds sugar, food odor or training reinforcement. This is not a water-taste cell identification, ingestion model or hydration homeostasis.',
  'Predators are registered physical objects, never steering agents. Current visible angular extent, eye side and forward direction form a high-contrast visual-threat proxy; raycast occlusion and missing/removed objects suppress it. The proxy recruits existing noxious/aversive receptors as an explicit crossmodal engineering assumption. It does not identify native looming neurons, simulate predator pursuit or certify escape behavior. Contrast is prescribed independently of scene photometry.',
  'Damage attenuates the corresponding antenna and head sensors; leg damage reduces the pooled tactile/substrate-vibration receptor by mean surviving leg health. The reduced support envelope does not identify individual tarsal receptors. All transduction half-saturation values, field radii, contrast and actuator-to-acoustic gains are disclosed engineering choices, not FlyWire connectivity data.',
  'Sampling is an observation only. It never stimulates neurons, reads goals, changes connectivity, selects motor channels, applies forces or mutates bodies, scent mass or source definitions.',
]);
const SIDES = ['left', 'right'] as const;
const clamp = (value: number): number => Math.max(0, Math.min(1, value));
const saturate = (value: number, half: number): number => value <= 0 ? 0 : value / (value + half);
const distance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function sourceId(id: string): void { if (!id || id.length > 256) throw new ContractError('ID', 'Field source ID must contain 1–256 characters'); }
function weight(position: Vec3, source: Readonly<{ position: Vec3; radius: number }>): number { return Math.max(0, 1 - distance(position, source.position) / source.radius) ** 2; }
/** Quaternion transform is shared by all body-relative probes; it does not move the body. */
export function bodyLocalToWorld(state: Pick<BodyState, 'position' | 'quaternion'>, local: Vec3): Vec3 {
  const q = state.quaternion, tx = 2 * (q.y * local.z - q.z * local.y), ty = 2 * (q.z * local.x - q.x * local.z), tz = 2 * (q.x * local.y - q.y * local.x);
  return { x: state.position.x + local.x + q.w * tx + q.y * tz - q.z * ty,
    y: state.position.y + local.y + q.w * ty + q.z * tx - q.x * tz,
    z: state.position.z + local.z + q.w * tz + q.x * ty - q.y * tx };
}

export type CourtshipGeometry = Readonly<{ distanceM: number; alignment: number; genitalDistanceM: number; inContact: boolean }>;
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
function axis(state: BodyState, local: Vec3): Vec3 {
  const point = bodyLocalToWorld(state, local);
  return { x: point.x - state.position.x, y: point.y - state.position.y, z: point.z - state.position.z };
}
/** Nominal posterior tip follows only the same reproductive motor joint rendered on the mesh. */
function reproductiveTerminal(state: BodyState): Vec3 {
  const angle = (state.joints[12] ?? 0) * .45, x = state.fly.sex === 'female' ? -.00092 : -.00078, y = state.fly.sex === 'female' ? -.000015 : -.00001;
  return bodyLocalToWorld(state, { x: -.00066 + x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle), z: 0 });
}
/** Read-only posterior geometry; this never selects a stage, moves a body, or asserts mating. */
export function courtshipGeometry(a: BodyState, b: BodyState): CourtshipGeometry {
  const male = a.fly.sex === 'male' ? a : b, female = a.fly.sex === 'female' ? a : b;
  const delta = { x: male.position.x - female.position.x, y: male.position.y - female.position.y, z: male.position.z - female.position.z };
  const alignment = Math.max(-1, Math.min(1, dot(axis(a, { x: 1, y: 0, z: 0 }), axis(b, { x: 1, y: 0, z: 0 }))));
  const behind = -dot(delta, axis(female, { x: 1, y: 0, z: 0 }));
  const lateral = Math.abs(dot(delta, axis(female, { x: 0, y: 0, z: 1 })));
  const above = dot(delta, axis(female, { x: 0, y: 1, z: 0 }));
  const genitalDistanceM = distance(reproductiveTerminal(a), reproductiveTerminal(b));
  return { distanceM: distance(a.position, b.position), alignment, genitalDistanceM,
    inContact: a.fly.id !== b.fly.id && a.fly.sex !== b.fly.sex && alignment >= .85 && behind >= -1e-8 && behind <= .0008 && lateral <= .00035
      && above >= .00045 && above <= .0014 && genitalDistanceM <= .0014 && male.damage.abdomen < .999 && female.damage.abdomen < .999 };
}
/** Head-to-rear approach is an afferent cue only; it deliberately fails the strict mating geometry. */
function rearApproachGeometry(a: BodyState, b: BodyState): boolean {
  if (a.fly.id === b.fly.id || a.fly.sex === b.fly.sex) return false;
  const male = a.fly.sex === 'male' ? a : b, female = a.fly.sex === 'female' ? a : b;
  const delta = { x: male.position.x - female.position.x, y: male.position.y - female.position.y, z: male.position.z - female.position.z };
  const behind = -dot(delta, axis(female, { x: 1, y: 0, z: 0 }));
  return dot(axis(male, { x: 1, y: 0, z: 0 }), axis(female, { x: 1, y: 0, z: 0 })) >= .85
    && behind >= .0008 && behind <= .0032 && Math.abs(dot(delta, axis(female, { x: 0, y: 0, z: 1 }))) <= .00045
    && distance(bodyLocalToWorld(male, { x: .00108, y: .0001, z: 0 }), reproductiveTerminal(female)) <= .0025;
}

/** Upper-body support geometry only; solver contacts must independently exist. */
function mountedSupportGeometry(upper: BodyState, lower: BodyState): boolean {
  const delta = { x: upper.position.x - lower.position.x, y: upper.position.y - lower.position.y, z: upper.position.z - lower.position.z };
  const behind = -dot(delta, axis(lower, { x: 1, y: 0, z: 0 }));
  return upper.fly.id !== lower.fly.id && upper.fly.sex !== lower.fly.sex
    && dot(axis(upper, { x: 1, y: 0, z: 0 }), axis(lower, { x: 1, y: 0, z: 0 })) >= .85
    && behind >= -1e-8 && behind <= .0008
    && Math.abs(dot(delta, axis(lower, { x: 0, y: 0, z: 1 }))) <= .0006
    && dot(delta, axis(lower, { x: 0, y: 1, z: 0 })) >= .00045;
}

/** Backend-independent physical observation. No navigation or sensory-to-motor rules. */
export class WorldSensorEnvironment {
  readonly options: Readonly<Required<WorldSensorOptions>>;
  #lights = new Map<Id, PhysicalLight>();
  #sugar = new Map<Id, SugarRegion>();
  #humidity = new Map<Id, LocalFieldSource>();
  #temperature = new Map<Id, LocalFieldSource>();
  #vibration = new Map<Id, VibrationSource>();
  #water = new Map<Id, WaterRegion>();
  #predators = new Map<Id, PhysicalPredator>();
  constructor(options: WorldSensorOptions = {}) {
    for (const key of Object.keys(options)) if (!Object.hasOwn(WORLD_SENSOR_DEFAULTS, key)) throw new ContractError('SENSOR_OPTIONS', `Unknown world sensor option ${key}`);
    const next = { ...WORLD_SENSOR_DEFAULTS, ...options };
    for (const name of ['visionDistanceM', 'scentHalfSaturation', 'sugarHalfSaturation', 'contactForceHalfSaturationN', 'vibrationHalfSaturationMPS', 'acousticRadiusM', 'acousticHalfSaturation', 'humiditySpan', 'temperatureSpanC', 'noxiousForceHalfSaturationN'] as const) finite(next[name], name, 1e-12, 1e15);
    finite(next.noxiousForceThresholdN, 'noxious force threshold N', 1e-12, 1e15);
    finite(next.ambientLight, 'ambient light', 0, 1); finite(next.ambientHumidity, 'ambient humidity', 0, 1); finite(next.ambientTemperatureC, 'ambient temperature C', -273.15, 1000);
    this.options = Object.freeze(next);
  }
  setLight(source: PhysicalLight): void { this.#validateSource(source, this.#lights); finite(source.intensity, 'light intensity', 0, 1e6); this.#lights.set(source.id, structuredClone(source)); }
  setSugar(source: SugarRegion): void { this.#validateSource(source, this.#sugar); finite(source.concentration, 'sugar concentration', 0, 1e15); this.#sugar.set(source.id, structuredClone(source)); }
  setHumidity(source: LocalFieldSource): void { this.#validateSource(source, this.#humidity); finite(source.delta, 'humidity delta', -1, 1); this.#humidity.set(source.id, structuredClone(source)); }
  setTemperature(source: LocalFieldSource): void { this.#validateSource(source, this.#temperature); finite(source.delta, 'temperature delta C', -1000, 1000); this.#temperature.set(source.id, structuredClone(source)); }
  setVibration(source: VibrationSource): void { this.#validateSource(source, this.#vibration); finite(source.amplitudeMPS, 'substrate vibration amplitude m/s', 0, 100); this.#vibration.set(source.id, structuredClone(source)); }
  setWater(source: WaterRegion): void { this.#validateSource(source, this.#water); finite(source.humidityDelta, 'water humidity delta', 0, 1); this.#water.set(source.id, structuredClone(source)); }
  setPredator(source: PhysicalPredator): void {
    sourceId(source.id); finite(source.contrast, 'predator contrast', 0, 1);
    if (!this.#predators.has(source.id) && this.#predators.size >= 256) throw new ContractError('CAPACITY', 'At most 256 predator objects');
    this.#predators.set(source.id, structuredClone(source));
  }
  removeSource(id: Id): void { this.#lights.delete(id); this.#sugar.delete(id); this.#humidity.delete(id); this.#temperature.delete(id); this.#vibration.delete(id); this.#water.delete(id); this.#predators.delete(id); }
  sources(): Readonly<{ lights: readonly PhysicalLight[]; sugar: readonly SugarRegion[]; humidity: readonly LocalFieldSource[]; temperature: readonly LocalFieldSource[]; vibration: readonly VibrationSource[]; water: readonly WaterRegion[]; predators: readonly PhysicalPredator[] }> {
    return structuredClone({ lights: [...this.#lights.values()], sugar: [...this.#sugar.values()], humidity: [...this.#humidity.values()], temperature: [...this.#temperature.values()], vibration: [...this.#vibration.values()], water: [...this.#water.values()], predators: [...this.#predators.values()] });
  }
  #validateSource(source: Readonly<{ id: Id; position: Vec3; radius: number }>, map: ReadonlyMap<Id, unknown>): void {
    sourceId(source.id); validateVector(source.position); finite(source.radius, 'field source radius m', 1e-9, 100);
    if (!map.has(source.id) && map.size >= 256) throw new ContractError('CAPACITY', 'At most 256 sources per physical field');
  }
  sample(world: WorldPhysics, scent: Pick<ScentField, 'sampleScent'>, flyId: Id): WorldSensorSample {
    const state = world.bodySnapshot(flyId), options = this.options;
    const neighbors = world.bodies().filter(neighbor => neighbor.fly.id !== flyId);
    const objects = new Map(world.objectStates().map(object => [object.id, object]));
    const partnerVisibility = new Map<Id, number>();
    const antennae = {} as Record<Side, Vec3>, eyes = {} as Record<Side, Vec3>;
    const concentrations = {} as Record<Side, Readonly<Record<Id, number>>>;
    const vision = {} as Record<Side, (PhysicalRayHit | null)[]>;
    const olfactory = { left: 0, right: 0 }, visual = { left: 0, right: 0 }, acoustic = { left: 0, right: 0 };
    const foodOdor = { left: 0, right: 0 }, alarmOdor = { left: 0, right: 0 };
    const courtshipOdor = { left: 0, right: 0 }, partnerVisual = { left: 0, right: 0 };
    const humidity = { left: 0, right: 0 }, temperature = { left: 0, right: 0 };
    const predatorThreat = { left: 0, right: 0 };
    const headHealth = 1 - state.damage.head;
    for (const side of SIDES) {
      const sign = side === 'left' ? -1 : 1;
      antennae[side] = bodyLocalToWorld(state, { x: .00109, y: .00013, z: sign * .00015 });
      eyes[side] = bodyLocalToWorld(state, { x: .000745, y: .00015, z: sign * .00030 });
      concentrations[side] = { ...scent.sampleScent(antennae[side]).concentration };
      let total = 0; for (const concentration of Object.values(concentrations[side])) total += finite(concentration, 'sampled scent concentration', 0, 1e100);
      const antennaHealth = (1 - state.damage[side === 'left' ? 'antennaLeft' : 'antennaRight']) * headHealth;
      olfactory[side] = saturate(total, options.scentHalfSaturation) * antennaHealth;
      // Preserve the existing coarse input for every non-alarm chemical; exact
      // aggregation/courtship/custom receptor tuning remains a later gate.
      const nonAlarm = Object.entries(concentrations[side]).reduce((sum, [chemical, concentration]) => sum + (chemical === 'alarm' ? 0 : concentration), 0);
      foodOdor[side] = saturate(nonAlarm, options.scentHalfSaturation) * antennaHealth;
      alarmOdor[side] = saturate(concentrations[side].alarm ?? 0, options.scentHalfSaturation) * antennaHealth;
      courtshipOdor[side] = saturate((concentrations[side][state.fly.sex === 'male' ? 'female' : 'male'] ?? 0) + (concentrations[side].courtship ?? 0), options.scentHalfSaturation) * antennaHealth;
      vision[side] = [];
      for (const angle of [sign * Math.PI / 3, sign * Math.PI / 6, 0]) {
        const end = bodyLocalToWorld(state, { x: .000745 + Math.cos(angle), y: .00015, z: sign * .00030 + Math.sin(angle) });
        const direction = { x: end.x - eyes[side].x, y: end.y - eyes[side].y, z: end.z - eyes[side].z };
        const hit = world.raycast(eyes[side], direction, options.visionDistanceM, flyId); vision[side].push(hit);
        if (hit) visual[side] += options.ambientLight * (1 - hit.distanceM / options.visionDistanceM) / 3;
      }
      const forwardPoint = bodyLocalToWorld(state, { x: 1, y: 0, z: 0 });
      const forward = { x: forwardPoint.x - state.position.x, y: forwardPoint.y - state.position.y, z: forwardPoint.z - state.position.z };
      for (const light of this.#lights.values()) {
        const delta = { x: light.position.x - eyes[side].x, y: light.position.y - eyes[side].y, z: light.position.z - eyes[side].z }, d = Math.hypot(delta.x, delta.y, delta.z);
        if (d >= light.radius || d <= 1e-9) continue;
        const facing = Math.max(0, (delta.x * forward.x + delta.y * forward.y + delta.z * forward.z) / d);
        if (facing === 0 || world.raycast(eyes[side], delta, Math.max(1e-9, d - 1e-8), flyId)) continue;
        visual[side] += light.intensity * weight(eyes[side], light) * facing;
      }
      for (const predator of this.#predators.values()) {
        const object = objects.get(predator.id); if (!object || predator.contrast === 0) continue;
        const delta = { x: object.position.x - eyes[side].x, y: object.position.y - eyes[side].y, z: object.position.z - eyes[side].z }, d = Math.hypot(delta.x, delta.y, delta.z);
        if (d <= 1e-9 || d >= options.visionDistanceM) continue;
        const facing = Math.max(0, dot(delta, forward) / d);
        if (facing === 0) continue;
        const hit = world.raycast(eyes[side], delta, d + Math.max(object.halfExtents.x, object.halfExtents.y, object.halfExtents.z), flyId);
        if (hit?.kind !== 'object' || hit.id !== predator.id) continue;
        const size = Math.max(object.halfExtents.x, object.halfExtents.y, object.halfExtents.z), lateral = dot(delta, axis(state, { x: 0, y: 0, z: sign })) / d;
        predatorThreat[side] = Math.max(predatorThreat[side], predator.contrast * clamp(4 * size / Math.hypot(size, d)) * facing * clamp(.5 + lateral * .5) * headHealth);
      }
      visual[side] = clamp(visual[side] * headHealth + predatorThreat[side]);
      humidity[side] = clamp(options.ambientHumidity + [...this.#humidity.values()].reduce((sum, source) => sum + source.delta * weight(antennae[side], source), 0)
        + [...this.#water.values()].reduce((sum, source) => sum + source.humidityDelta * weight(antennae[side], source), 0));
      temperature[side] = options.ambientTemperatureC + [...this.#temperature.values()].reduce((sum, source) => sum + source.delta * weight(antennae[side], source), 0);
      for (const neighbor of neighbors) {
        const activity = (Math.abs(neighbor.motors.wingLeft) * (1 - neighbor.damage.wingLeft) + Math.abs(neighbor.motors.wingRight) * (1 - neighbor.damage.wingRight)) / 2;
        acoustic[side] += activity * Math.max(0, 1 - distance(antennae[side], neighbor.position) / options.acousticRadiusM) ** 2;
        if (neighbor.fly.sex === state.fly.sex) continue;
        const delta = { x: neighbor.position.x - eyes[side].x, y: neighbor.position.y - eyes[side].y, z: neighbor.position.z - eyes[side].z }, d = Math.hypot(delta.x, delta.y, delta.z);
        if (d <= 1e-9 || d >= options.visionDistanceM) continue;
        const facing = Math.max(0, dot(delta, forward) / d), lateral = dot(delta, axis(state, { x: 0, y: 0, z: sign })) / d;
        const hit = world.raycast(eyes[side], delta, d + .0015, flyId);
        if (hit?.kind === 'fly' && hit.id === neighbor.fly.id) {
          const visible = facing * clamp(.5 + lateral * .5) * (1 - d / options.visionDistanceM) * clamp(options.ambientLight + visual[side]) * headHealth;
          partnerVisual[side] += visible; partnerVisibility.set(neighbor.fly.id, (partnerVisibility.get(neighbor.fly.id) ?? 0) + visible / 2);
        }
      }
      partnerVisual[side] = clamp(partnerVisual[side]);
    }
    const contacts = world.contactObservations(flyId);
    const courtshipPartners = neighbors.filter(neighbor => neighbor.fly.sex !== state.fly.sex).map(neighbor => {
      const d = distance(state.position, neighbor.position), delta = { x: neighbor.position.x - state.position.x, y: neighbor.position.y - state.position.y, z: neighbor.position.z - state.position.z };
      const rearContact = (courtshipGeometry(state, neighbor).inContact || rearApproachGeometry(state, neighbor))
        && contacts.some(contact => contact.other.kind === 'fly' && contact.other.id === neighbor.fly.id)
        && world.contactObservations(neighbor.fly.id).some(contact => contact.other.kind === 'fly' && contact.other.id === flyId);
      return { id: neighbor.fly.id, sex: neighbor.fly.sex, distanceM: d, visual: clamp(partnerVisibility.get(neighbor.fly.id) ?? 0),
        frontAlignment: d <= 1e-9 ? 0 : clamp(dot(delta, axis(state, { x: 1, y: 0, z: 0 })) / d), rearContact };
    });
    const genitalContact = courtshipPartners.some(partner => partner.rearContact) ? (1 - state.damage.abdomen) * headHealth : 0;
    const supportedByPartner = neighbors.some(neighbor => mountedSupportGeometry(state, neighbor)
      && contacts.some(contact => contact.other.kind === 'fly' && contact.other.id === neighbor.fly.id && contact.normal.y > .3)
      && world.contactObservations(neighbor.fly.id).some(contact => contact.other.kind === 'fly' && contact.other.id === flyId));
    const legHealth = (['leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5'] as const).reduce((sum, part) => sum + 1 - state.damage[part], 0) / 6;
    const mountedContact = supportedByPartner ? legHealth * (1 - state.damage.thorax) * headHealth : 0;
    let sugarConcentration = 0;
    for (const source of this.#sugar.values()) {
      let contactWeight = 0; for (const contact of contacts) contactWeight = Math.max(contactWeight, weight(contact.position, source));
      sugarConcentration += source.concentration * contactWeight;
    }
    let waterContact = 0;
    for (const source of this.#water.values()) for (const contact of contacts) {
      if (contact.other.kind === 'object' && contact.other.id === source.id) waterContact = Math.max(waterContact, weight(contact.position, source));
    }
    const contactForceN = contacts.reduce((sum, contact) => sum + contact.normalForceN, 0);
    const externalVibrationMPS = [...this.#vibration.values()].reduce((sum, source) => sum + source.amplitudeMPS * contacts.reduce((maximum, contact) => Math.max(maximum, weight(contact.position, source)), 0), 0);
    const vibrationSpeedMPS = Math.max(externalVibrationMPS, contacts.reduce((maximum, contact) => Math.max(maximum, contact.impactSpeedMPS), 0));
    const damageFraction = Math.max(...Object.values(state.damage));
    const hygro = { left: 0, right: 0 }, thermo = { left: 0, right: 0 }, auditory = { left: 0, right: 0 };
    const warmth = { left: 0, right: 0 }, cooling = { left: 0, right: 0 }, noxious = { left: 0, right: 0 };
    const noxiousForceN = { left: 0, right: 0 }, noxiousDamage = { left: 0, right: 0 };
    const leftPoint = bodyLocalToWorld(state, { x: 0, y: 0, z: -1 });
    const leftAxis = { x: leftPoint.x - state.position.x, y: leftPoint.y - state.position.y, z: leftPoint.z - state.position.z };
    for (const contact of contacts) {
      const excessForce = Math.max(0, contact.normalForceN - options.noxiousForceThresholdN);
      const lateral = (contact.position.x - state.position.x) * leftAxis.x + (contact.position.y - state.position.y) * leftAxis.y + (contact.position.z - state.position.z) * leftAxis.z;
      if (lateral >= -1e-8) noxiousForceN.left += excessForce;
      if (lateral <= 1e-8) noxiousForceN.right += excessForce;
    }
    const centerDamage = Math.max(state.damage.head, state.damage.thorax, state.damage.abdomen);
    noxiousDamage.left = Math.max(centerDamage, state.damage.antennaLeft, state.damage.wingLeft, state.damage.leg0, state.damage.leg2, state.damage.leg4);
    noxiousDamage.right = Math.max(centerDamage, state.damage.antennaRight, state.damage.wingRight, state.damage.leg1, state.damage.leg3, state.damage.leg5);
    for (const side of SIDES) {
      const health = (1 - state.damage[side === 'left' ? 'antennaLeft' : 'antennaRight']) * headHealth;
      auditory[side] = saturate(acoustic[side], options.acousticHalfSaturation) * health;
      hygro[side] = Math.max(clamp(Math.abs(humidity[side] - options.ambientHumidity) / options.humiditySpan), waterContact) * health;
      thermo[side] = clamp(Math.abs(temperature[side] - options.ambientTemperatureC) / options.temperatureSpanC) * health;
      warmth[side] = clamp((temperature[side] - options.ambientTemperatureC) / options.temperatureSpanC) * health;
      cooling[side] = clamp((options.ambientTemperatureC - temperature[side]) / options.temperatureSpanC) * health;
      noxious[side] = Math.max(clamp(saturate(noxiousForceN[side], options.noxiousForceHalfSaturationN) + noxiousDamage[side]) * headHealth, predatorThreat[side]);
    }
    return { levels: { olfactory, visual, gustatory: saturate(sugarConcentration, options.sugarHalfSaturation) * headHealth,
      mechano: clamp(saturate(contactForceN, options.contactForceHalfSaturationN) + saturate(vibrationSpeedMPS, options.vibrationHalfSaturationMPS)) * legHealth * (1 - state.damage.thorax) * headHealth,
      auditory, hygro, thermo }, features: { foodOdor, alarmOdor, noxious, warmth, cooling }, reproduction: { courtshipOdor, partnerVisual, courtshipSong: auditory, genitalContact, mountedContact }, observations: { antennae, eyes, vision, olfactoryConcentrations: concentrations, contacts, sugarConcentration,
      contactForceN, vibrationSpeedMPS, externalVibrationMPS, damageFraction, acousticWingActivity: acoustic, humidity, temperatureC: temperature, noxiousForceN, noxiousDamage, courtshipPartners, waterContact, predatorThreat } };
  }
}
