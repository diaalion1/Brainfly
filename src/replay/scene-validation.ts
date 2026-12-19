import { ContractError, finite, integer } from '../foundation.ts';
import type { RecordedScene } from '../scene.ts';
import { verifyRecording } from './recording.ts';
import type { StateRecording } from './recording.ts';
import { validateIntegratedNeuralState } from './integrated-neural.ts';

const CHANNELS = ['bodies', 'objects', 'particles', 'sources', 'chemicals', 'markers'] as const;
const BODY_PARTS = ['head', 'thorax', 'abdomen', 'antennaLeft', 'antennaRight', 'wingLeft', 'wingRight', 'leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5'];
const MOTOR_CHANNELS = ['forward', 'lateral', 'yaw', 'lift', 'wingLeft', 'wingRight', 'proboscis', 'reproductive'];

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractError('REPLAY_SCENE', `${path} must be an object`);
  return value as Record<string, unknown>;
}
function number(value: unknown, path: string, min = -Infinity, max = Infinity): number {
  if (typeof value !== 'number') throw new ContractError('REPLAY_SCENE', `${path} must be a number`);
  return finite(value, path, min, max);
}
function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.length || value.length > 256) throw new ContractError('REPLAY_SCENE', `${path} must be a nonempty ID`);
  return value;
}
function vector(value: unknown, path: string): Record<string, unknown> {
  const result = object(value, path); for (const axis of ['x', 'y', 'z']) number(result[axis], `${path}.${axis}`); return result;
}
function quaternion(value: unknown, path: string): void {
  const result = vector(value, path); number(result.w, `${path}.w`);
}
function unique(value: string | number, seen: Set<string | number>, path: string): void {
  if (seen.has(value)) throw new ContractError('REPLAY_SCENE', `${path} has duplicate ID ${value}`); seen.add(value);
}

/** Validates display data only; it neither steps nor restores a live world. */
export function validateRecordedScene(value: unknown): asserts value is RecordedScene {
  const state = object(value, 'scene');
  for (const channel of CHANNELS) if (!Array.isArray(state[channel])) throw new ContractError('REPLAY_SCENE', `scene.${channel} must be a recorded array`);
  const collections = state as Record<typeof CHANNELS[number], unknown[]>;
  const physicalIds = new Set<string | number>(), chemicalIds = new Set<string | number>();
  for (const [index, item] of collections.chemicals.entries()) {
    const path = `chemicals[${index}]`, chemical = object(item, path);
    unique(id(chemical.id, `${path}.id`), chemicalIds, path); integer(number(chemical.color, `${path}.color`), `${path}.color`, 0, 0xffffff);
  }
  for (const [index, item] of collections.bodies.entries()) {
    const path = `bodies[${index}]`, body = object(item, path), fly = object(body.fly, `${path}.fly`);
    unique(id(fly.id, `${path}.fly.id`), physicalIds, path);
    if (fly.sex !== 'male' && fly.sex !== 'female') throw new ContractError('REPLAY_SCENE', `${path}.fly.sex is invalid`);
    if (fly.birthMode !== 'SANDBOX' && fly.birthMode !== 'SCIENTIFIC') throw new ContractError('REPLAY_SCENE', `${path}.fly.birthMode is invalid`);
    integer(number(fly.structureSeed, `${path}.fly.structureSeed`), `${path}.fly.structureSeed`, 0, 0xffffffff); vector(fly.position, `${path}.fly.position`);
    vector(body.position, `${path}.position`); quaternion(body.quaternion, `${path}.quaternion`); vector(body.velocity, `${path}.velocity`); vector(body.angularVelocity, `${path}.angularVelocity`);
    if (!Array.isArray(body.joints) || body.joints.length !== 18) throw new ContractError('REPLAY_SCENE', `${path}.joints must contain 18 recorded values`);
    body.joints.forEach((joint, at) => number(joint, `${path}.joints[${at}]`));
    const damage = object(body.damage, `${path}.damage`), motors = object(body.motors, `${path}.motors`);
    for (const part of BODY_PARTS) number(damage[part], `${path}.damage.${part}`, 0, 1);
    for (const channel of MOTOR_CHANNELS) number(motors[channel], `${path}.motors.${channel}`, -1, 1);
    if (typeof body.grounded !== 'boolean') throw new ContractError('REPLAY_SCENE', `${path}.grounded must be boolean`);
  }
  for (const [index, item] of collections.objects.entries()) {
    const path = `objects[${index}]`, entry = object(item, path); unique(id(entry.id, `${path}.id`), physicalIds, path);
    vector(entry.position, `${path}.position`); quaternion(entry.quaternion, `${path}.quaternion`);
    const extents = vector(entry.halfExtents, `${path}.halfExtents`);
    for (const axis of ['x', 'y', 'z']) if ((extents[axis] as number) <= 0) throw new ContractError('REPLAY_SCENE', `${path}.halfExtents.${axis} must be positive`);
    number(entry.massKg, `${path}.massKg`, 0);
  }
  for (const channel of ['particles', 'sources'] as const) {
    const seen = new Set<string | number>();
    for (const [index, item] of collections[channel].entries()) {
      const path = `${channel}[${index}]`, entry = object(item, path);
      const identity = channel === 'particles' ? integer(number(entry.id, `${path}.id`), `${path}.id`) : id(entry.id, `${path}.id`);
      unique(identity, seen, path); vector(entry.position, `${path}.position`);
      if (!chemicalIds.has(id(entry.chemical, `${path}.chemical`))) throw new ContractError('REPLAY_SCENE', `${path}.chemical has no recorded palette entry`);
      number(channel === 'particles' ? entry.mass : entry.emissionPerSecond, `${path}.${channel === 'particles' ? 'mass' : 'emissionPerSecond'}`, 0);
    }
  }
  const markerIds = new Set<string | number>();
  for (const [index, item] of collections.markers.entries()) {
    const path = `markers[${index}]`, marker = object(item, path); unique(id(marker.id, `${path}.id`), markerIds, path);
    vector(marker.position, `${path}.position`); integer(number(marker.color, `${path}.color`), `${path}.color`, 0, 0xffffff);
  }
}

/** Check checksums first, then every reconstructed frame, including delta removals. */
export function validateSceneRecording(recording: StateRecording): void {
  const verified = verifyRecording(recording);
  if (!verified.passed) throw new ContractError('REPLAY_CORRUPT', `Recording differs: ${verified.difference}`);
  if (!recording.frameCount) throw new ContractError('REPLAY_SCENE', 'Record at least one actual frame first.');
  const integrated = recording.frames.some(frame => Object.hasOwn(frame.values, 'neural') || Object.hasOwn(frame.values, 'neuralMetadata'));
  let state: Record<string, unknown> = {};
  for (const frame of recording.frames) {
    if (frame.keyframe) state = {};
    for (const key of frame.removed) delete state[key];
    Object.assign(state, frame.values);
    try {
      validateRecordedScene(state);
      if (integrated && (!Object.hasOwn(state, 'neural') || !Object.hasOwn(state, 'neuralMetadata'))) throw new ContractError('REPLAY_NEURAL', 'Integrated recording cannot omit all-brain state from a stored scene frame');
      validateIntegratedNeuralState(state, state.bodies.map(body => body.fly.id));
    }
    catch (error) { throw new ContractError('REPLAY_SCENE', `Recorded frame ${frame.index}: ${error instanceof Error ? error.message : String(error)}`); }
  }
}
