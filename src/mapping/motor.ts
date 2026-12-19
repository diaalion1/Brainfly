import type { ConnectomeGraph } from '../brain/graph.ts';
import { MOTOR_NAMES } from '../brain/sandbox.ts';
import type { MotorGroup } from '../brain/sandbox.ts';
import { ContractError } from '../foundation.ts';

export const SCIENTIFIC_MOTOR_PROXY_LABEL = 'Uncalibrated engineering motor-to-body proxy v2; fixed reverse polarity, source motor cells only';
type MotorChannel = typeof MOTOR_NAMES[number];
export type ScientificMotorNeuron = Readonly<{
  id: string; sourceSide: string; side: 'left' | 'right' | 'unknown';
  cellClass: string; cellSubClass: string; cellType: string;
  channel: MotorChannel | null; polarity: 1 | -1 | null;
}>;
export type ScientificMotorProfile = Readonly<{
  policy: 'source-side-round-robin-v2-reverse-proxy'; label: typeof SCIENTIFIC_MOTOR_PROXY_LABEL;
  scope: 'full' | 'selection'; source: string; graphRootIds: readonly string[];
  motors: readonly ScientificMotorNeuron[]; motorGroups: readonly MotorGroup[];
  channelIds: Readonly<Record<MotorChannel, Readonly<{ positive: readonly string[]; negative: readonly string[] }>>>;
  unmappedIds: readonly string[]; unavailableChannels: readonly MotorChannel[]; assumptions: readonly string[];
}>;
type GraphIdentity = Pick<ConnectomeGraph, 'header' | 'neuronIds' | 'roles'>;
type ExactIds = BigUint64Array | readonly string[];

const ASSUMPTIONS = Object.freeze([
  'The published annotation motor role and left/right side are source data. Effector identity, muscle targets and body-channel physiology are absent; this is an uncalibrated engineering proxy, not an anatomical reconstruction.',
  'Within each published side, motors sorted by exact source root ID are assigned round-robin to forward, lateral, yaw, lift, same-side wing, proboscis and reproductive. This arbitrary partition is fixed before stimulation and is not fitted to a desired behavior.',
  'The v2 avoidance proxy fixes every existing forward-assigned source motor to negative polarity, before stimulation and for every stimulus, including food if it reaches these cells. This deliberately global reverse convention does not identify escape neurons or establish chemotaxis. Lift, wings, proboscis and reproductive remain positive. Lateral is right minus left; yaw is left minus right. These signs are engineering coordinate conventions, not published motor functions.',
  'Every mapped cell must have source role motor. Descending cells, new edges, changed weights, sensory shortcuts, learned mappings and spontaneous activity are never introduced by this module. Unknown source sides remain unmapped.',
  'The existing backend decodes only actual motor spike-rate EMA (50 ms), mean positive minus mean negative, divided by 100 Hz and clamped to [-1,1]. Physics force/joint gains remain separate uncalibrated body assumptions.',
  'Projection preserves original source-ID channel assignments and only changes graph indices. Signed forward/lateral/yaw channels remain available with either polarity retained; a missing sign contributes zero to its mean. Other channels require positive cells. No retained cell is reassigned or has its polarity changed.',
]);

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new ContractError('MOTOR_DATA', 'Motor annotations must be an ordinary object');
  return value as Record<string, unknown>;
}
function exactId(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || BigInt(value) > 0xffffffffffffffffn) throw new ContractError('MOTOR_ID', 'Motor graph IDs must be exact positive decimal u64 strings');
  return value;
}
function graphIds(value: ExactIds): string[] {
  if (!(value instanceof BigUint64Array) && !Array.isArray(value)) throw new ContractError('MOTOR_ID', 'Expected exact motor graph IDs');
  let previous = 0n;
  return Array.from(value as readonly (string | bigint)[], raw => {
    const id = exactId(typeof raw === 'bigint' ? raw.toString() : raw), numeric = BigInt(id);
    if (numeric <= previous) throw new ContractError('MOTOR_ID', 'Motor graph IDs must be sorted and unique');
    previous = numeric; return id;
  });
}
function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new ContractError('MOTOR_DATA', `Motor annotation ${field} must be a string`);
  return value;
}
function makeProfile(source: string, scope: ScientificMotorProfile['scope'], ids: readonly string[], entries: readonly ScientificMotorNeuron[]): ScientificMotorProfile {
  const index = new Map(ids.map((id, offset) => [id, offset]));
  const motors = Object.freeze(entries.map(entry => Object.freeze({ ...entry })));
  const channelIds = Object.fromEntries(MOTOR_NAMES.map(channel => [channel, Object.freeze({
    positive: Object.freeze(motors.filter(motor => motor.channel === channel && motor.polarity === 1).map(motor => motor.id)),
    negative: Object.freeze(motors.filter(motor => motor.channel === channel && motor.polarity === -1).map(motor => motor.id)),
  })])) as ScientificMotorProfile['channelIds'];
  const available = MOTOR_NAMES.filter(channel => channelIds[channel].positive.length > 0 ||
    (channel === 'forward' || channel === 'lateral' || channel === 'yaw') && channelIds[channel].negative.length > 0);
  const motorGroups = Object.freeze(available.map(channel => Object.freeze({ channel,
    positive: Object.freeze(channelIds[channel].positive.map(id => index.get(id)!)),
    negative: Object.freeze(channelIds[channel].negative.map(id => index.get(id)!)),
  })));
  return Object.freeze({ policy: 'source-side-round-robin-v2-reverse-proxy', label: SCIENTIFIC_MOTOR_PROXY_LABEL, scope, source,
    graphRootIds: Object.freeze([...ids]), motors, motorGroups, channelIds: Object.freeze(channelIds),
    unmappedIds: Object.freeze(motors.filter(motor => motor.channel === null || !available.includes(motor.channel)).map(motor => motor.id)),
    unavailableChannels: Object.freeze(MOTOR_NAMES.filter(channel => !available.includes(channel))), assumptions: ASSUMPTIONS });
}

/** Exact source/role validation; caller authenticates annotation bytes against the pinned asset manifest. */
export function buildScientificMotorProfile(annotations: unknown, fullGraph: GraphIdentity): ScientificMotorProfile {
  const data = object(annotations);
  if (data.schema !== 1 || typeof data.release !== 'string' || !data.release.trim() || !Array.isArray(data.fields) || !Array.isArray(data.neurons)) throw new ContractError('MOTOR_DATA', 'Unknown motor annotation schema or release');
  const fields = data.fields.map(field => text(field, 'field'));
  if (fields.some(field => !field || field.trim() !== field) || new Set(fields).size !== fields.length) throw new ContractError('MOTOR_DATA', 'Invalid or duplicate motor annotation field');
  const columns = new Map(fields.map((field, offset) => [field, offset]));
  for (const name of ['rootId', 'superClass', 'cellClass', 'cellSubClass', 'cellType', 'side']) if (!columns.has(name)) throw new ContractError('MOTOR_DATA', `Missing motor annotation ${name} field`);
  const ids = graphIds(fullGraph.neuronIds);
  if (!ids.length || fullGraph.header.neuronCount !== ids.length || fullGraph.roles.length !== ids.length || data.neurons.length !== ids.length) throw new ContractError('MOTOR_DATA', 'Motor annotation and graph lengths must exactly align');
  const entries: ScientificMotorNeuron[] = [], sideRanks = { left: 0, right: 0 };
  for (let index = 0; index < ids.length; index++) {
    const row = data.neurons[index];
    if (!Array.isArray(row) || row.length !== fields.length) throw new ContractError('MOTOR_DATA', 'Motor annotation row length must match fields');
    const read = (field: string): unknown => row[columns.get(field)!];
    if (exactId(read('rootId')) !== ids[index]) throw new ContractError('MOTOR_ID', 'Motor annotation IDs do not exactly align with graph');
    const superClass = text(read('superClass'), 'superClass');
    const role = superClass === 'sensory' ? 1 : superClass === 'descending' ? 2 : superClass === 'motor' ? 3 : 0;
    if (fullGraph.roles[index] !== role) throw new ContractError('MOTOR_ROLE', 'Motor annotations must agree with every source graph role; descending cells cannot become motors');
    const sourceSide = text(read('side'), 'side'), cellClass = text(read('cellClass'), 'cellClass');
    const cellSubClass = text(read('cellSubClass'), 'cellSubClass'), cellType = text(read('cellType'), 'cellType');
    if (role !== 3) continue;
    const side = sourceSide === 'left' || sourceSide === 'right' ? sourceSide : 'unknown';
    let channel: MotorChannel | null = null, polarity: 1 | -1 | null = null;
    if (side !== 'unknown') {
      const channels: readonly MotorChannel[] = ['forward', 'lateral', 'yaw', 'lift', side === 'left' ? 'wingLeft' : 'wingRight', 'proboscis', 'reproductive'];
      channel = channels[sideRanks[side]++ % channels.length];
      polarity = channel === 'forward' || channel === 'lateral' && side === 'left' || channel === 'yaw' && side === 'right' ? -1 : 1;
    }
    entries.push({ id: ids[index], sourceSide, side, cellClass, cellSubClass, cellType, channel, polarity });
  }
  return makeProfile(data.release, 'full', ids, entries);
}

/** Source assignments are immutable under subgraph selection; omitted motors never supply output. */
export function projectScientificMotorProfile(parent: ScientificMotorProfile, selectedRootIds: ExactIds): ScientificMotorProfile {
  const ids = graphIds(selectedRootIds), known = new Set(parent.graphRootIds), selected = new Set(ids);
  if (ids.some(id => !known.has(id))) throw new ContractError('MOTOR_ID', 'Selected graph ID is absent from source motor profile');
  return makeProfile(parent.source, 'selection', ids, parent.motors.filter(motor => selected.has(motor.id)));
}
