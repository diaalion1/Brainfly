import { Body, Box, Material, Plane, PointToPointConstraint, Quaternion, SAPBroadphase, Sphere, Vec3 as CannonVec3, World, ContactMaterial, GSSolver } from 'cannon-es';
import type { BodyBackend, Fly, Id, MotorChannels, Vec3, WorldBackend, WorldSnapshot } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';

/** All public positions/distances are SI metres. The solver uses mm and mg. */
const LENGTH = 1000;
const FORCE = 1e9; // N -> mg mm / s²
const TORQUE = 1e12; // N m -> mg mm² / s²
export const ZERO_MOTORS: MotorChannels = Object.freeze({ forward: 0, lateral: 0, yaw: 0, lift: 0, wingLeft: 0, wingRight: 0, proboscis: 0, reproductive: 0 });
export const BODY_PARTS = ['head', 'thorax', 'abdomen', 'antennaLeft', 'antennaRight', 'wingLeft', 'wingRight', 'leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5'] as const;
export type BodyPart = typeof BODY_PARTS[number];
export type BodyState = Readonly<{
  fly: Fly; position: Vec3; quaternion: Readonly<{ x: number; y: number; z: number; w: number }>;
  velocity: Vec3; angularVelocity: Vec3; joints: readonly number[];
  damage: Readonly<Record<BodyPart, number>>; motors: MotorChannels; grounded: boolean;
}>;
export type RigidObject = Readonly<{ id: Id; position: Vec3; halfExtents: Vec3; massKg: number }>;
export type CrushAxis = 'x' | 'y' | 'z';
/** Geometric engineering deformation, not a material fracture model. Older recordings may omit crush. */
export type ObjectState = RigidObject & Readonly<{ quaternion: { x: number; y: number; z: number; w: number }; crush?: Readonly<Record<CrushAxis, number>> }>;
export type PhysicalIdentity = Readonly<{ id: Id; kind: 'fly' | 'object' | 'boundary' }>;
export type PhysicalRayHit = PhysicalIdentity & Readonly<{ distanceM: number; position: Vec3; normal: Vec3 }>;
export type PhysicalContact = Readonly<{ other: PhysicalIdentity; position: Vec3; normal: Vec3; normalForceN: number; impactSpeedMPS: number }>;
/** Supplemental acknowledged neural state; physiology settings alone cannot attach a socket. */
export type MountNeuralActivity = Readonly<{ sex: 'male' | 'female'; matingDrive: number; receptivity: number; driveHz: number; receptivityHz: number }>;
export type PhysicalMount = Readonly<{ male: Id; female: Id; attachedAtTick: number; attachment: 'motor-gated-tarsal-sockets' }>;
type MountRecord = { state: PhysicalMount; sockets: readonly PointToPointConstraint[] };
type FlyRecord = { fly: Fly; body: Body; joints: number[]; damage: Record<BodyPart, number>; motors: MotorChannels };
type ContactPose = Readonly<{ body: Body; pose: readonly number[] }>;
function contactPose(body: Body): ContactPose { return { body, pose: [body.position.x, body.position.y, body.position.z, body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w] }; }
function unchangedContactPose(saved: ContactPose): boolean {
  const body = saved.body, current = [body.position.x, body.position.y, body.position.z, body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w];
  return current.every((value, index) => value === saved.pose[index]);
}

export function validateVector(value: Vec3, name = 'position', bound = 100): void {
  finite(value.x, `${name}.x`, -bound, bound); finite(value.y, `${name}.y`, -bound, bound); finite(value.z, `${name}.z`, -bound, bound);
}
function cloneMotors(motors: MotorChannels): MotorChannels {
  const output = { ...ZERO_MOTORS };
  for (const key of Object.keys(ZERO_MOTORS) as (keyof MotorChannels)[]) output[key] = finite(motors[key], `motor.${key}`, -1, 1);
  return output;
}
function requireId(id: string): void { if (!id || id.length > 256) throw new ContractError('ID', 'ID must contain 1–256 characters'); }

/** Motor-controlled rigid bodies. No sensory references, reaction rules, phase oscillator or locomotion clips. */
export class WorldPhysics implements WorldBackend, BodyBackend {
  readonly engine: World;
  readonly arenaHalfSize: number;
  readonly fixedSeconds: number;
  readonly viscousDragPerSecond: number;
  #flies = new Map<Id, FlyRecord>();
  #objects = new Map<Id, { spec: RigidObject; body: Body; originalHalfExtents: Vec3; crush: Record<CrushAxis, number> }>();
  #identities = new Map<number, PhysicalIdentity>();
  #contacts = new Map<Id, PhysicalContact[]>();
  #contactPoses = new WeakMap<PhysicalContact, Readonly<{ self: ContactPose; other: ContactPose }>>();
  #material = new Material('body');
  #tick = 0;
  #accumulator = 0;
  #mounts = new Map<Id, MountRecord>();
  #nextMountActivity: Readonly<Record<Id, MountNeuralActivity>> | undefined;

  constructor(options: { arenaHalfSize?: number; fixedSeconds?: number; gravity?: number; viscousDragPerSecond?: number } = {}) {
    this.arenaHalfSize = finite(options.arenaHalfSize ?? .01, 'arena half size', .003, 1);
    this.fixedSeconds = finite(options.fixedSeconds ?? .001, 'physics fixed seconds', .0001, .02);
    this.viscousDragPerSecond = finite(options.viscousDragPerSecond ?? 200, 'passive viscous drag per second', 0, 1000);
    this.engine = new World({ gravity: new CannonVec3(0, -finite(options.gravity ?? 9.81, 'gravity', 0, 100) * LENGTH, 0), allowSleep: true });
    this.engine.broadphase = new SAPBroadphase(this.engine);
    const solver = new GSSolver(); solver.iterations = 12; this.engine.solver = solver;
    this.engine.defaultContactMaterial.contactEquationStiffness = 1e7;
    this.engine.defaultContactMaterial.contactEquationRelaxation = 4;
    const floorMaterial = new Material('floor');
    // cannon-es 0.20 caps friction lambda as an impulse but constructs it from
    // mu*gravity*reducedMass. Convert the intended Coulomb force to this step's
    // impulse, rather than making friction grow inversely with the timestep.
    this.engine.addContactMaterial(new ContactMaterial(this.#material, floorMaterial, { friction: .01 * this.fixedSeconds, restitution: .02 }));
    this.engine.addContactMaterial(new ContactMaterial(this.#material, this.#material, { friction: .1 * this.fixedSeconds, restitution: 0 }));
    const floor = new Body({ mass: 0, material: floorMaterial, shape: new Plane() });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0); floor.aabbNeedsUpdate = true; this.engine.addBody(floor); this.#identities.set(floor.id, { id: 'floor', kind: 'boundary' });
    const edge = this.arenaHalfSize * LENGTH;
    for (const [x, z, sx, sz] of [[-edge - .25, 0, .25, edge], [edge + .25, 0, .25, edge], [0, -edge - .25, edge, .25], [0, edge + .25, edge, .25]]) {
      const wall = new Body({ mass: 0, material: floorMaterial, shape: new Box(new CannonVec3(sx!, 4, sz!)) });
      wall.position.set(x!, 4, z!); wall.aabbNeedsUpdate = true; this.engine.addBody(wall); this.#identities.set(wall.id, { id: `arena-wall-${this.#identities.size - 1}`, kind: 'boundary' });
    }
  }
  spawn(fly: Fly): void {
    requireId(fly.id); validateVector(fly.position); integer(fly.structureSeed, 'structureSeed', 0, 0xffffffff);
    if (this.#flies.has(fly.id) || this.#objects.has(fly.id)) throw new ContractError('DUPLICATE', `Duplicate body ${fly.id}`);
    if (fly.sex !== 'male' && fly.sex !== 'female') throw new ContractError('SEX', 'Unknown fly sex');
    if (fly.birthMode !== 'SANDBOX' && fly.birthMode !== 'SCIENTIFIC') throw new ContractError('MODE', 'Unknown birth mode');
    if (Math.abs(fly.position.x) > this.arenaHalfSize - .0015 || Math.abs(fly.position.z) > this.arenaHalfSize - .0015 || fly.position.y < 0) throw new ContractError('BOUNDS', 'Spawn must be inside the arena and above the floor');
    const body = new Body({ mass: fly.sex === 'female' ? 1.2 : 1, material: this.#material, linearDamping: .8, angularDamping: .9999999999, allowSleep: true, sleepSpeedLimit: .1, sleepTimeLimit: .4 });
    // A compound support envelope, not an articulated leg/contact model.
    body.addShape(new Box(new CannonVec3(.75, .55, .42)));
    // A single spherical leg-support contact avoids an ordered box-contact solver
    // introducing a horizontal impulse under perfectly vertical gravity.
    body.addShape(new Sphere(.31), new CannonVec3(0, -.30, 0));
    body.addShape(new Sphere(.43), new CannonVec3(.8, .05, 0));
    body.addShape(new Sphere(fly.sex === 'female' ? .50 : .45), new CannonVec3(-.65, .03, 0));
    body.position.set(fly.position.x * LENGTH, Math.max(.00061, fly.position.y) * LENGTH, fly.position.z * LENGTH);
    body.aabbNeedsUpdate = true;
    body.angularFactor.set(0, 1, 0); // Roll/pitch unsupported: documented upright-body reduction.
    // Cannon applies angularFactor after its constraint solve. Remove the
    // locked axes from that solve too; otherwise it assumes compliance which
    // the integrator subsequently discards, destabilizing stacked contacts.
    body.invInertia.x = 0; body.invInertia.z = 0;
    // Disclosed effective yaw inertia includes omitted limbs. The matching
    // motor torque gain preserves active yaw acceleration; collisions use the
    // same passive inertia for every body and stimulus.
    body.inertia.y *= 20; body.invInertia.y /= 20; body.updateInertiaWorld(true);
    this.engine.addBody(body);
    this.#identities.set(body.id, { id: fly.id, kind: 'fly' });
    this.#flies.set(fly.id, { fly: structuredClone(fly), body, joints: Array<number>(18).fill(0), damage: Object.fromEntries(BODY_PARTS.map(part => [part, 0])) as Record<BodyPart, number>, motors: { ...ZERO_MOTORS } });
  }
  apply(id: Id, motors: MotorChannels, dtSeconds: number): void {
    finite(dtSeconds, 'body dt', 0, .25); const next = cloneMotors(motors);
    const record = this.#require(id); record.motors = next;
    // Targets map directly to the signed motor values; no clock-dependent gait or wingbeat.
    const tau = .025; const blend = 1 - Math.exp(-dtSeconds / tau);
    const targets = [next.forward, next.lateral, next.yaw, next.wingLeft * (1 - record.damage.wingLeft), next.wingRight * (1 - record.damage.wingRight), next.proboscis, next.reproductive];
    const angles = [next.forward + next.lateral, next.forward - next.lateral, next.forward + next.yaw, next.forward - next.yaw, next.forward + next.lateral, next.forward - next.lateral].map(value => Math.max(-1, Math.min(1, value)) * .6);
    for (let i = 0; i < 6; i++) record.joints[i] += ((angles[i] ?? 0) * (1 - record.damage[`leg${i}` as BodyPart]) - record.joints[i]!) * blend;
    for (let i = 0; i < targets.length; i++) record.joints[6 + i] += (targets[i]! - record.joints[6 + i]!) * blend;
    record.joints[13] = record.damage.antennaLeft; record.joints[14] = record.damage.antennaRight;
    record.joints[15] = record.damage.wingLeft; record.joints[16] = record.damage.wingRight; record.joints[17] = record.damage.thorax;
  }
  step(dtSeconds: number, motors: Readonly<Record<Id, MotorChannels>>): void {
    finite(dtSeconds, 'world dt', 0, .25);
    // Validate every supplied channel before mutating any body.
    for (const [id, channels] of Object.entries(motors)) { this.#require(id); cloneMotors(channels); }
    for (const [id] of this.#flies) this.apply(id, motors[id] ?? ZERO_MOTORS, dtSeconds);
    // Each packet is single-use. Missing acknowledgements, reset or neutral
    // motors therefore release attachment rather than retaining stale drive.
    const activity = this.#nextMountActivity; this.#nextMountActivity = undefined;
    this.#syncMounts(activity);
    this.#accumulator += dtSeconds;
    while (this.#accumulator + 1e-12 >= this.fixedSeconds) {
      for (const record of this.#flies.values()) this.#force(record);
      this.engine.step(this.fixedSeconds); this.#captureContacts(); this.#accumulator = Math.max(0, this.#accumulator - this.fixedSeconds); this.#tick++;
    }
  }
  #force(record: FlyRecord): void {
    const { body, motors, damage } = record;
    const life = (1 - damage.thorax) * (1 - damage.head);
    const legHealth = Array.from({ length: 6 }, (_, i) => 1 - damage[`leg${i}` as BodyPart]).reduce((a, b) => a + b, 0) / 6;
    const grounded = this.#supported(record.fly.id, body);
    const traction = grounded ? legHealth : Math.max(0, Math.min(1, 3 * (motors.wingLeft * (1 - damage.wingLeft) + motors.wingRight * (1 - damage.wingRight)) / 2));
    const lift = Math.max(0, motors.lift);
    const force = new CannonVec3(motors.forward * 6e-6 * FORCE * life * traction, lift / (lift + .1) * 1.2e-5 * FORCE * life * (2 - damage.wingLeft - damage.wingRight) / 2, motors.lateral * 3e-6 * FORCE * life * traction);
    body.quaternion.vmult(force, force);
    const torque = motors.yaw * 3e-10 * TORQUE * life * Math.max(.1 * legHealth, traction);
    const powered = force.lengthSquared() > 0 || torque !== 0;
    // Passive viscous drag in solver units, shared by all bodies and modes.
    // It dissipates velocity and contains no partner, sensory, or goal input.
    force.x -= body.mass * this.viscousDragPerSecond * body.velocity.x;
    force.y -= body.mass * this.viscousDragPerSecond * body.velocity.y;
    force.z -= body.mass * this.viscousDragPerSecond * body.velocity.z;
    if (powered) body.wakeUp();
    // Applying even a zero Cannon force wakes sleeping bodies; neutral bodies must rest.
    if (force.lengthSquared() > 0) body.applyForce(force);
    body.torque.y += torque;
  }
  /** Passive support can be provided by the floor, an object, or another body. */
  #supported(id: Id, body: Body): boolean {
    return body.position.y <= .68 || (this.#contacts.get(id) ?? []).some(contact => contact.normal.y > .3);
  }
  /** Stage this exact acknowledged frame for the next world commit only. */
  setReproductiveActivity(activity: Readonly<Record<Id, MountNeuralActivity>> | undefined): void {
    if (activity === undefined) { this.#nextMountActivity = undefined; return; }
    const next: Record<Id, MountNeuralActivity> = {};
    for (const [id, value] of Object.entries(activity)) {
      const record = this.#require(id);
      if (value.sex !== record.fly.sex) throw new ContractError('MOUNT_SEX', 'Acknowledged reproductive sex must match the structural body');
      next[id] = Object.freeze({ sex: value.sex, matingDrive: finite(value.matingDrive, 'mount drive input', 0, 1), receptivity: finite(value.receptivity, 'mount receptivity input', 0, 1),
        driveHz: finite(value.driveHz, 'mount drive neural rate', 0, 1e6), receptivityHz: finite(value.receptivityHz, 'mount receptivity neural rate', 0, 1e6) });
    }
    this.#nextMountActivity = Object.freeze(next);
  }
  mounts(): readonly PhysicalMount[] { return Object.freeze([...this.#mounts.values()].map(value => Object.freeze({ ...value.state }))); }
  clearMounts(): void {
    for (const male of [...this.#mounts.keys()]) this.#releaseMount(male);
    this.#nextMountActivity = undefined;
  }
  #releaseMount(male: Id): void {
    const record = this.#mounts.get(male); if (!record) return;
    for (const socket of record.sockets) this.engine.removeConstraint(socket);
    this.#mounts.delete(male);
  }
  #mountDrive(male: FlyRecord, female: FlyRecord, activity: Readonly<Record<Id, MountNeuralActivity>> | undefined): boolean {
    const drive = activity?.[male.fly.id], receptive = activity?.[female.fly.id];
    return drive?.sex === 'male' && drive.matingDrive > 0 && drive.driveHz > 0 && receptive?.sex === 'female' && receptive.receptivity > 0 && receptive.receptivityHz > 0
      && male.motors.reproductive > .02 && female.motors.reproductive > .02
      && male.damage.abdomen < .999 && female.damage.abdomen < .999 && male.damage.thorax < .999 && female.damage.thorax < .999;
  }
  /** Two fixed tarsal-pad sockets are an explicit motor actuator, not a pose
   * controller. Their immutable body-local anchors are solved by Cannon alongside
   * contacts; no transform, velocity, attraction force or alignment is assigned.
   */
  #syncMounts(activity: Readonly<Record<Id, MountNeuralActivity>> | undefined): void {
    for (const [maleId, mount] of this.#mounts) {
      const male = this.#flies.get(maleId), female = this.#flies.get(mount.state.female);
      if (!male || !female || !this.#mountDrive(male, female, activity)) this.#releaseMount(maleId);
    }
    const occupied = new Set([...this.#mounts.values()].map(value => value.state.female));
    for (const male of this.#flies.values()) {
      if (male.fly.sex !== 'male' || this.#mounts.has(male.fly.id)) continue;
      for (const female of this.#flies.values()) {
        if (female.fly.sex !== 'female' || occupied.has(female.fly.id) || !this.#mountDrive(male, female, activity)) continue;
        const delta = male.body.position.vsub(female.body.position), local = female.body.quaternion.conjugate().vmult(delta);
        const maleForward = male.body.quaternion.vmult(new CannonVec3(1, 0, 0)), femaleForward = female.body.quaternion.vmult(new CannonVec3(1, 0, 0));
        const mutualContact = (this.#contacts.get(male.fly.id) ?? []).some(contact => contact.other.kind === 'fly' && contact.other.id === female.fly.id)
          && (this.#contacts.get(female.fly.id) ?? []).some(contact => contact.other.kind === 'fly' && contact.other.id === male.fly.id);
        if (!mutualContact || maleForward.dot(femaleForward) < .85 || local.x > .05 || local.x < -2.6 || Math.abs(local.z) > .6 || local.y < -.1 || local.y > 1.5) continue;
        // cannon-es GSSolver clamps lambda as impulse: N -> solver force * dt.
        const impulseLimit = 8e-5 * FORCE * this.fixedSeconds;
        const sockets = [-.3, .3].map(offset => {
          // The pad rests 40 um inside the compound collision envelope. Its
          // finite compliance therefore maintains contact pressure instead of
          // alternating between an exactly tangent contact and no manifold.
          const socket = new PointToPointConstraint(male.body, new CannonVec3(offset, -.60, 0), female.body, new CannonVec3(offset - .40, .52, 0), impulseLimit);
          for (const equation of socket.equations) equation.setSpookParams(1e6, 8, this.fixedSeconds);
          this.engine.addConstraint(socket); return socket;
        });
        this.#mounts.set(male.fly.id, { state: Object.freeze({ male: male.fly.id, female: female.fly.id, attachedAtTick: this.#tick, attachment: 'motor-gated-tarsal-sockets' }), sockets });
        occupied.add(female.fly.id); break;
      }
    }
  }
  damage(id: Id, part: string, forceN: number): void {
    finite(forceN, 'damage force N', 0, 100);
    if (!BODY_PARTS.includes(part as BodyPart)) throw new ContractError('PART', `Unknown body part ${part}`);
    const record = this.#require(id); record.damage[part as BodyPart] = Math.min(1, record.damage[part as BodyPart] + forceN / 1e-4);
    record.body.wakeUp();
  }
  addObject(object: RigidObject): void {
    requireId(object.id); validateVector(object.position); validateVector(object.halfExtents, 'halfExtents', 1); finite(object.massKg, 'mass kg', 0, 1);
    if (Math.min(object.halfExtents.x, object.halfExtents.y, object.halfExtents.z) <= 0) throw new ContractError('SIZE', 'Object extents must be positive');
    if (this.#objects.has(object.id) || this.#flies.has(object.id)) throw new ContractError('DUPLICATE', `Duplicate body ${object.id}`);
    const body = new Body({ mass: object.massKg * 1e6, material: this.#material, shape: new Box(new CannonVec3(object.halfExtents.x * LENGTH, object.halfExtents.y * LENGTH, object.halfExtents.z * LENGTH)) });
    body.position.set(object.position.x * LENGTH, object.position.y * LENGTH, object.position.z * LENGTH);
    body.aabbNeedsUpdate = true;
    this.engine.addBody(body); this.#objects.set(object.id, { spec: structuredClone(object), body, originalHalfExtents: { ...object.halfExtents }, crush: { x: 0, y: 0, z: 0 } });
    this.#identities.set(body.id, { id: object.id, kind: 'object' });
  }
  /** Explicit operator crush: shrink the actual solver box and retain its negative local face.
   * 0.1 mN reaches 90% compression. No neural signal, active force or fly pose is written here. */
  crushObject(id: Id, forceN: number, axis: CrushAxis = 'y'): ObjectState {
    finite(forceN, 'crush force N', 0, 100);
    if (!['x', 'y', 'z'].includes(axis)) throw new ContractError('CRUSH_AXIS', 'Choose x, y or z crush axis');
    const record = this.#objects.get(id); if (!record) throw new ContractError('UNKNOWN', `Unknown object ${id}`);
    if (forceN === 0) return this.objectStates().find(object => object.id === id)!;
    const nextDamage = Math.min(1, record.crush[axis] + forceN / 1e-4), previousExtent = record.spec.halfExtents[axis];
    const halfExtents = { ...record.spec.halfExtents, [axis]: record.originalHalfExtents[axis] * (1 - .9 * nextDamage) };
    const offset = new CannonVec3(); offset[axis] = (halfExtents[axis] - previousExtent) * LENGTH;
    record.body.quaternion.vmult(offset, offset); record.body.position.vadd(offset, record.body.position);
    for (const shape of [...record.body.shapes]) record.body.removeShape(shape);
    record.body.addShape(new Box(new CannonVec3(halfExtents.x * LENGTH, halfExtents.y * LENGTH, halfExtents.z * LENGTH)));
    record.body.updateMassProperties(); record.body.updateBoundingRadius(); record.body.aabbNeedsUpdate = true; this.engine.broadphase.dirty = true;
    record.body.wakeUp(); record.crush[axis] = nextDamage; record.spec = { ...record.spec, halfExtents };
    // Dependent support contacts are invalid after collider deformation, even if both bodies slept.
    for (const [flyId, contacts] of this.#contacts) if (contacts.some(contact => contact.other.id === id)) {
      this.#flies.get(flyId)?.body.wakeUp(); this.#contacts.set(flyId, contacts.filter(contact => contact.other.id !== id));
    }
    return this.objectStates().find(object => object.id === id)!;
  }
  objectStates(): readonly ObjectState[] {
    return [...this.#objects.values()].map(({ spec, body, crush }) => ({ ...structuredClone(spec), crush: { ...crush }, position: { x: body.position.x / LENGTH, y: body.position.y / LENGTH, z: body.position.z / LENGTH }, quaternion: { x: body.quaternion.x, y: body.quaternion.y, z: body.quaternion.z, w: body.quaternion.w } }));
  }
  remove(id: Id): void {
    for (const [male, mount] of this.#mounts) if (male === id || mount.state.female === id) this.#releaseMount(male);
    const record = this.#flies.get(id) ?? this.#objects.get(id);
    // A sleeping body resting on removed geometry must re-enter passive gravity
    // and contact solving. Cannon removal alone leaves the dependent body asleep.
    // This changes no pose, velocity, force or motor command.
    if (record) for (const [flyId, contacts] of this.#contacts) {
      if (flyId !== id && contacts.some(contact => contact.other.kind !== 'boundary' && contact.other.id === id)) this.#flies.get(flyId)?.body.wakeUp();
    }
    if (record) { this.engine.removeBody(record.body); this.#identities.delete(record.body.id); }
    this.#contacts.delete(id);
    for (const [flyId, contacts] of this.#contacts) this.#contacts.set(flyId, contacts.filter(contact => contact.other.kind === 'boundary' || contact.other.id !== id));
    this.#flies.delete(id); this.#objects.delete(id);
  }
  /** Geometry query only: closest actual solver shape, excluding the observer's compound body. SI units. */
  raycast(origin: Vec3, direction: Vec3, maxDistanceM: number, excludeFly?: Id): PhysicalRayHit | null {
    validateVector(origin); validateVector(direction, 'ray direction', 1e6); finite(maxDistanceM, 'ray distance m', .000000001, 100);
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (length === 0) throw new ContractError('RAY', 'Ray direction must be nonzero');
    const excluded = excludeFly === undefined ? undefined : this.#require(excludeFly).body;
    const from = new CannonVec3(origin.x * LENGTH, origin.y * LENGTH, origin.z * LENGTH);
    const to = new CannonVec3(from.x + direction.x / length * maxDistanceM * LENGTH, from.y + direction.y / length * maxDistanceM * LENGTH, from.z + direction.z / length * maxDistanceM * LENGTH);
    let closest: PhysicalRayHit | null = null;
    this.engine.raycastAll(from, to, { skipBackfaces: false }, result => {
      if (!result.body || result.body === excluded || (closest !== null && result.distance / LENGTH >= closest.distanceM)) return;
      const identity = this.#identities.get(result.body.id); if (!identity) return;
      closest = { ...identity, distanceM: result.distance / LENGTH,
        position: { x: result.hitPointWorld.x / LENGTH, y: result.hitPointWorld.y / LENGTH, z: result.hitPointWorld.z / LENGTH },
        normal: { x: result.hitNormalWorld.x, y: result.hitNormalWorld.y, z: result.hitNormalWorld.z } };
    });
    return closest;
  }
  /** Actual collision manifolds; a resting body's last manifold remains valid while it sleeps. */
  contactObservations(id: Id): readonly PhysicalContact[] { this.#require(id); return structuredClone(this.#contacts.get(id) ?? []); }
  #captureContacts(): void {
    const current = new Map<Id, PhysicalContact[]>();
    for (const contact of this.engine.contacts) for (const [body, other, relative, sign] of [[contact.bi, contact.bj, contact.ri, -1], [contact.bj, contact.bi, contact.rj, 1]] as const) {
      const identity = this.#identities.get(body.id), otherIdentity = this.#identities.get(other.id);
      if (identity?.kind !== 'fly' || !otherIdentity) continue;
      const entries = current.get(identity.id) ?? [];
      const observation = { other: { ...otherIdentity }, position: { x: (body.position.x + relative.x) / LENGTH, y: (body.position.y + relative.y) / LENGTH, z: (body.position.z + relative.z) / LENGTH },
        normal: { x: contact.ni.x * sign, y: contact.ni.y * sign, z: contact.ni.z * sign }, normalForceN: Math.abs(contact.multiplier) / FORCE, impactSpeedMPS: Math.abs(contact.getImpactVelocityAlongNormal()) / LENGTH };
      this.#contactPoses.set(observation, { self: contactPose(body), other: contactPose(other) }); entries.push(observation);
      current.set(identity.id, entries);
    }
    for (const [id, record] of this.#flies) {
      const entries = current.get(id);
      if (entries) this.#contacts.set(id, entries);
      else if (record.body.sleepState !== Body.SLEEPING) this.#contacts.set(id, []);
      else {
        const retained: PhysicalContact[] = [];
        for (const previous of this.#contacts.get(id) ?? []) {
          const poses = this.#contactPoses.get(previous);
          if (!poses || !this.engine.bodies.includes(poses.self.body) || !this.engine.bodies.includes(poses.other.body) || !unchangedContactPose(poses.self) || !unchangedContactPose(poses.other)) continue;
          // A prior collision velocity is not an ongoing vibration while bodies rest.
          const resting = { ...previous, impactSpeedMPS: 0 }; this.#contactPoses.set(resting, poses); retained.push(resting);
        }
        this.#contacts.set(id, retained);
      }
    }
  }
  getFly(id: Id): Fly { const record = this.#require(id); return { ...structuredClone(record.fly), position: this.bodySnapshot(id).position }; }
  bodySnapshot(id: Id): BodyState {
    const record = this.#require(id); const { body } = record;
    return { fly: structuredClone(record.fly), position: { x: body.position.x / LENGTH, y: body.position.y / LENGTH, z: body.position.z / LENGTH }, quaternion: { x: body.quaternion.x, y: body.quaternion.y, z: body.quaternion.z, w: body.quaternion.w }, velocity: { x: body.velocity.x / LENGTH, y: body.velocity.y / LENGTH, z: body.velocity.z / LENGTH }, angularVelocity: { x: body.angularVelocity.x, y: body.angularVelocity.y, z: body.angularVelocity.z }, joints: [...record.joints], damage: { ...record.damage }, motors: { ...record.motors }, grounded: this.#supported(id, body) };
  }
  bodies(): readonly BodyState[] { return [...this.#flies.keys()].map(id => this.bodySnapshot(id)); }
  snapshot(): WorldSnapshot & { joints: readonly number[] };
  snapshot(id: Id): { status: 'ready'; joints: readonly number[] };
  snapshot(id?: Id): (WorldSnapshot & { joints: readonly number[] }) | { status: 'ready'; joints: readonly number[] } {
    if (id !== undefined) return { status: 'ready', joints: [...this.#require(id).joints] };
    return { tick: this.#tick, flies: [...this.#flies.keys()].map(flyId => this.getFly(flyId)), objectIds: [...this.#objects.keys()], lineage: [], status: 'ready', joints: [] };
  }
  #require(id: Id): FlyRecord { const value = this.#flies.get(id); if (!value) throw new ContractError('UNKNOWN', `Unknown fly ${id}`); return value; }
}

// Export a simple SI yaw conversion helper for selection/inspection tools.
export function yawQuaternion(yaw: number): Readonly<{ x: number; y: number; z: number; w: number }> {
  const q = new Quaternion(); q.setFromAxisAngle(new CannonVec3(0, 1, 0), finite(yaw, 'yaw')); return { x: q.x, y: q.y, z: q.z, w: q.w };
}
