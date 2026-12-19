import type { BrainBackend, Stimulus } from '../contracts.ts';
import { ContractError, finite, integer } from '../foundation.ts';
import type { ConnectomeGraph } from '../brain/graph.ts';
import { SANDBOX_RANGES } from '../brain/sandbox.ts';

export const SENSORY_MODALITIES = Object.freeze(['olfactory', 'visual', 'gustatory', 'mechano', 'auditory', 'hygro', 'thermo'] as const);
export type SensoryModality = typeof SENSORY_MODALITIES[number];
export const SENSORY_FEATURES = Object.freeze(['foodOdor', 'alarmOdor', 'noxious', 'warmth', 'cooling'] as const);
export type SensoryFeature = typeof SENSORY_FEATURES[number];
export type ReceptorSide = 'left' | 'right' | 'center' | 'unknown';
export type SensoryReceptor = Readonly<{
  id: string; modality: SensoryModality | null; side: ReceptorSide;
  sourceSide: string; cellType: string; cellClass: string; cellSubClass: string; currentGain: number;
  sourceType: string; feature: SensoryFeature | null; legacyInput: boolean;
}>;
export type ReceptorProfile = Readonly<{
  origin: 'annotation' | 'synthetic'; scope: 'full' | 'selection'; source: string;
  aversiveRecruitment: 'none' | 'mechanosensory-max-v1';
  graphRootIds: readonly string[]; receptors: readonly SensoryReceptor[];
  populations: Readonly<Record<SensoryModality, readonly SensoryReceptor[]>>;
  unknownIds: readonly string[]; unavailableModalities: readonly SensoryModality[];
  features: Readonly<Record<SensoryFeature, readonly SensoryReceptor[]>>;
  unavailableFeatures: readonly SensoryFeature[];
  assumptions: readonly string[];
}>;
/** Bilateral center/unknown cells receive the arithmetic mean, an engineering input convention. */
export type SensoryLevel = number | Readonly<{ left: number; right: number }>;
/** tick is the receiving brain's local neural tick, never a world/physics tick. */
export type SensoryFrame = Readonly<{ tick: number; levels: Readonly<Partial<Record<SensoryModality, SensoryLevel>>>;
  features?: Readonly<Partial<Record<SensoryFeature, SensoryLevel>>> }>;
export type SensoryEncoderOptions = Readonly<{ maxCurrentNA?: number }>;
export type AnnotatedReceptorOptions = Readonly<{ aversiveRecruitment?: boolean }>;
type GraphIdentity = Pick<ConnectomeGraph, 'header' | 'neuronIds' | 'roles'>;
type ExactIds = BigUint64Array | readonly string[];

const INPUT_ASSUMPTIONS = Object.freeze([
  'Annotation modality and side identify provisional input populations, not measured receptor tuning, chemical selectivity, receptive fields or current calibration.',
  'Unknown sensory labels are retained as unassigned afferents and receive no invented modality or automatic current.',
  'Normalized input uses a uniform maximum current (default 1 nA) multiplied by immutable per-receptor gain. All scientific gains are 1; synthetic olfactory gain variation is separately disclosed. Center/unknown sides receive the mean of bilateral levels. No spontaneous input is added.',
  'Each delivered snapshot replaces held receptor currents through BrainBackend.stimulate; absent/zero modalities clear previous currents. This module does not sample the world or compute motor output.',
  'Selective physical features override matching receptor inputs. Scientific alarm selects exact ORN_V labels as a CO2/stress-odor proxy; food remains an uncalibrated broad input to the other olfactory cells. VP2 is a warming input and VP3a/VP3b cooling. Unknown thermal tuning is not guessed. Scientific noxious input uses every source sensory-role, nonauditory mechanosensory afferent as a coarse injury/crush proxy, selected by class/subclass rather than by behavioral outcomes. These cells retain their original labels and are not identified as adult nociceptors. Explicit noxious levels replace generic mechanosensory input to these cells, so ordinary floor support/vibration with zero injury does not drive the proxy; modality-only experiments remain available. Missing retained features reject positive input instead of aliasing omitted populations.',
]);

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new ContractError('SENSORY_DATA', `${name} must be an ordinary object`);
  return value as Record<string, unknown>;
}
function exactId(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || BigInt(value) > 0xffffffffffffffffn) throw new ContractError('SENSORY_ID', 'Receptor graph IDs must be exact positive decimal u64 strings');
  return value;
}
function exactIds(value: ExactIds, sorted = false): string[] {
  if (!(value instanceof BigUint64Array) && !Array.isArray(value)) throw new ContractError('SENSORY_ID', 'Expected exact receptor graph IDs');
  const ids: string[] = [], seen = new Set<string>(); let previous = 0n;
  for (const raw of value) {
    const id = exactId(typeof raw === 'bigint' ? raw.toString() : raw);
    if (seen.has(id)) throw new ContractError('SENSORY_ID', 'Duplicate receptor graph ID');
    if (sorted && BigInt(id) <= previous) throw new ContractError('SENSORY_ID', 'Full receptor graph IDs must be sorted');
    ids.push(id); seen.add(id); previous = BigInt(id);
  }
  return ids;
}
function text(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new ContractError('SENSORY_DATA', `Annotation ${name} must be a string`);
  return value;
}
function modality(cellClass: string, cellSubClass: string): SensoryModality | null {
  // In this release JO-A and JO-B are auditory subclasses of mechanosensory;
  // other Johnston's-organ labels must not acquire auditory tuning by name alone.
  if (cellSubClass === 'auditory') return 'auditory';
  switch (cellClass) {
    case 'olfactory': return 'olfactory';
    case 'visual': return 'visual';
    case 'gustatory': return 'gustatory';
    case 'mechanosensory': return 'mechano';
    case 'hygrosensory': return 'hygro';
    case 'thermosensory': return 'thermo';
    default: return null;
  }
}
function makeProfile(spec: Omit<ReceptorProfile, 'populations' | 'unknownIds' | 'unavailableModalities' | 'features' | 'unavailableFeatures'>): ReceptorProfile {
  const receptors = Object.freeze(spec.receptors.map(receptor => Object.freeze({ ...receptor, currentGain: finite(receptor.currentGain, 'fixed receptor current gain', Number.MIN_VALUE, 1) })));
  const populations = Object.fromEntries(SENSORY_MODALITIES.map(name => [name, Object.freeze(receptors.filter(receptor => receptor.modality === name))])) as Record<SensoryModality, readonly SensoryReceptor[]>;
  const features = Object.fromEntries(SENSORY_FEATURES.map(name => [name, Object.freeze(receptors.filter(receptor => receptor.feature === name))])) as Record<SensoryFeature, readonly SensoryReceptor[]>;
  return Object.freeze({ ...spec, graphRootIds: Object.freeze([...spec.graphRootIds]), receptors,
    populations: Object.freeze(populations), unknownIds: Object.freeze(receptors.filter(receptor => receptor.modality === null).map(receptor => receptor.id)),
    unavailableModalities: Object.freeze(SENSORY_MODALITIES.filter(name => populations[name].length === 0)), features: Object.freeze(features),
    unavailableFeatures: Object.freeze(SENSORY_FEATURES.filter(name => features[name].length === 0)), assumptions: Object.freeze([...spec.assumptions]) });
}

/**
 * Retains every annotation-declared afferent and verifies every graph ID/role,
 * including non-afferents. The local asset adapter must separately authenticate
 * annotation bytes against the pinned manifest before runtime use.
 */
export function buildAnnotatedReceptorProfile(annotations: unknown, graph: GraphIdentity, options: AnnotatedReceptorOptions = {}): ReceptorProfile {
  const configuration = object(options, 'Annotated receptor options');
  if (Object.keys(configuration).some(key => key !== 'aversiveRecruitment') || (Object.hasOwn(configuration, 'aversiveRecruitment') && typeof configuration.aversiveRecruitment !== 'boolean')) throw new ContractError('SENSORY_OPTIONS', 'Invalid annotated aversive recruitment option');
  const aversiveRecruitment = configuration.aversiveRecruitment === false ? 'none' : 'mechanosensory-max-v1';
  const data = object(annotations, 'Annotations');
  if (data.schema !== 1 || typeof data.release !== 'string' || !data.release.trim()) throw new ContractError('SENSORY_DATA', 'Unknown annotation schema or release');
  if (!Array.isArray(data.fields) || !Array.isArray(data.neurons)) throw new ContractError('SENSORY_DATA', 'Missing annotation fields or neurons');
  const fields = data.fields.map(value => text(value, 'field'));
  if (fields.some(field => !field || field.trim() !== field) || new Set(fields).size !== fields.length) throw new ContractError('SENSORY_DATA', 'Invalid or duplicate annotation field');
  const columns = new Map(fields.map((field, index) => [field, index]));
  for (const name of ['rootId', 'superClass', 'cellClass', 'cellSubClass', 'cellType', 'side']) if (!columns.has(name)) throw new ContractError('SENSORY_DATA', `Missing annotation ${name} field`);
  const ids = exactIds(graph.neuronIds, true), count = ids.length;
  if (count === 0 || graph.header.neuronCount !== count || graph.roles.length !== count || data.neurons.length !== count) throw new ContractError('SENSORY_DATA', 'Annotation and graph lengths must exactly align');
  const receptors: SensoryReceptor[] = [];
  for (let index = 0; index < count; index++) {
    const row: unknown = data.neurons[index];
    if (!Array.isArray(row) || row.length !== fields.length) throw new ContractError('SENSORY_DATA', 'Annotation row length must match its fields');
    const read = (name: string): unknown => row[columns.get(name)!];
    if (exactId(read('rootId')) !== ids[index]) throw new ContractError('SENSORY_ID', 'Annotation IDs do not exactly align with the graph');
    const superClass = text(read('superClass'), 'superClass');
    const expectedRole = superClass === 'sensory' ? 1 : superClass === 'descending' ? 2 : superClass === 'motor' ? 3 : 0;
    if (graph.roles[index] !== expectedRole) throw new ContractError('SENSORY_ROLE', 'Annotation role does not match the graph; only sensory afferents may become receptors');
    const cellClass = text(read('cellClass'), 'cellClass'), cellSubClass = text(read('cellSubClass'), 'cellSubClass');
    const cellType = text(read('cellType'), 'cellType'), sourceSide = text(read('side'), 'side');
    const sourceType = columns.has('hemibrainType') ? text(read('hemibrainType'), 'hemibrainType') : '';
    const labels = [cellType, sourceType];
    const feature: SensoryFeature | null = cellClass === 'olfactory' ? labels.includes('ORN_V') ? 'alarmOdor' : 'foodOdor'
      : cellClass === 'thermosensory' ? labels.includes('TRN_VP2') ? 'warmth' : labels.some(label => label === 'TRN_VP3a' || label === 'TRN_VP3b') ? 'cooling' : null
      : cellClass === 'mechanosensory' && cellSubClass !== 'auditory' ? 'noxious' : null;
    if (expectedRole === 1) receptors.push({ id: ids[index], modality: modality(cellClass, cellSubClass), cellClass, cellSubClass, cellType, sourceSide, sourceType, feature, legacyInput: true, currentGain: 1,
      side: sourceSide === 'left' || sourceSide === 'right' || sourceSide === 'center' ? sourceSide : 'unknown' });
  }
  return makeProfile({ origin: 'annotation', scope: 'full', source: data.release, aversiveRecruitment, graphRootIds: ids, receptors,
    assumptions: [...INPUT_ASSUMPTIONS, aversiveRecruitment === 'mechanosensory-max-v1'
      ? 'Scientific aversive recruitment policy mechanosensory-max-v1 is a static engineering crossmodal input proxy: the per-side maximum of explicit noxious, alarmOdor, warmth and cooling features also drives the same retained nonauditory mechanosensory source afferents, while preserving each native feature input. It does not identify those mechanosensors as chemical or thermal receptors and changes no source label, edge or weight. Each native positive feature must still exist in the retained profile. Currents are capped by the same configured maximum. This proxy is not a validated FAFB avoidance circuit; buildAnnotatedReceptorProfile(..., { aversiveRecruitment: false }) provides native-only experiments.'
      : 'Scientific aversive recruitment is disabled for this native-only experimental profile. Only each annotated feature population receives its explicit feature input.' ] });
}

/** Synthetic bilateral olfactory layout is an explicit engineering hypothesis. */
export function buildSandboxReceptorProfile(): ReceptorProfile {
  const receptors: SensoryReceptor[] = [];
  for (const name of SENSORY_MODALITIES) {
    const [start, end] = SANDBOX_RANGES[name];
    for (let index = start; index < end; index++) {
      const feature: SensoryFeature | null = name === 'olfactory' ? 'foodOdor' : name === 'mechano' && index >= 152 ? 'noxious' : name === 'thermo' ? index < 188 ? 'warmth' : 'cooling' : null;
      const side: ReceptorSide = name === 'olfactory' ? index < 32 ? 'left' : 'right' : feature === 'noxious' ? index < 156 ? 'left' : 'right'
        : feature === 'warmth' ? index < 186 ? 'left' : 'right' : feature === 'cooling' ? index < 190 ? 'left' : 'right' : 'unknown';
      receptors.push({ id: String(index + 1), modality: name, side, sourceSide: '', cellType: '', cellClass: name, cellSubClass: '', sourceType: '', feature,
        legacyInput: feature !== 'noxious', currentGain: name === 'olfactory' ? .5 + (index % 32) / 62 : 1 });
    }
  }
  for (let index = 112; index < 128; index++) receptors.push({ id: String(index + 1), modality: 'olfactory', side: index < 120 ? 'left' : 'right',
    sourceSide: '', cellType: '', cellClass: 'olfactory', cellSubClass: '', sourceType: '', feature: 'alarmOdor', legacyInput: false, currentGain: 1 });
  return makeProfile({ origin: 'synthetic', scope: 'full', source: 'Brainfly synthetic 4096 bilateral-olfactory-v2 receptor ranges', aversiveRecruitment: 'none',
    graphRootIds: Array.from({ length: 4096 }, (_, index) => String(index + 1)), receptors,
    assumptions: [...INPUT_ASSUMPTIONS,
      'Exactly 192 synthetic receptors in a 4,096-cell engineering circuit. Original food indices 0–31 remain left and 32–63 right. Visual indices 64–111 retain 48 cells; 112–119/120–127 are left/right alarm cells, 152–155/156–159 left/right noxious cells, 184–185/186–187 warming and 188–189/190–191 cooling. These are engineering assignments, not acquired anatomy. Alarm and noxious cells require their explicit feature and never receive generic modality drive.',
      'Synthetic olfactory receptor gain is fixed at 0.5 + (index modulo 32)/62, identically paired left/right. This engineering sensitivity spread reduces homogeneous 1 ms LIF quantization deadbands; it is not measured tuning. Other synthetic modalities and all scientific afferents keep gain 1. No current exceeds the configured maximum.' ] });
}

/** Exact retained IDs keep their parent labels. A missing modality remains unavailable. */
export function projectReceptorProfile(parent: ReceptorProfile, selectedRootIds: ExactIds): ReceptorProfile {
  const ids = exactIds(selectedRootIds), known = new Set(parent.graphRootIds), receptors = new Map(parent.receptors.map(receptor => [receptor.id, receptor]));
  const selected: SensoryReceptor[] = [];
  for (const id of ids) {
    if (!known.has(id)) throw new ContractError('SENSORY_ID', 'Selected graph ID is absent from the parent receptor profile');
    const receptor = receptors.get(id); if (receptor) selected.push(receptor);
  }
  return makeProfile({ origin: parent.origin, scope: 'selection', source: parent.source, aversiveRecruitment: parent.aversiveRecruitment, graphRootIds: ids, receptors: selected,
    assumptions: [...parent.assumptions, 'Only retained source afferents receive input; omitted modalities are unavailable and are never reassigned to another receptor class.'] });
}

function level(value: unknown, name: string): Readonly<{ left: number; right: number; other: number }> {
  if (typeof value === 'number') { const normalized = finite(value, `${name} level`, 0, 1); return { left: normalized, right: normalized, other: normalized }; }
  const bilateral = object(value, `${name} bilateral level`);
  if (Object.keys(bilateral).some(key => key !== 'left' && key !== 'right') || !Object.hasOwn(bilateral, 'left') || !Object.hasOwn(bilateral, 'right')) throw new ContractError('SENSORY_LEVEL', `${name} bilateral level requires only left and right`);
  const left = finite(bilateral.left as number, `${name} left level`, 0, 1), right = finite(bilateral.right as number, `${name} right level`, 0, 1);
  return { left, right, other: (left + right) / 2 };
}

/**
 * Pure input encoding, not a sensory biophysics or behavior model. No graph
 * edges, motor channels, learned weights or persistent state are accessed.
 */
export function encodeSensoryFrame(profile: ReceptorProfile, frame: SensoryFrame, options: SensoryEncoderOptions = {}): Stimulus {
  const input = object(frame, 'Sensory frame'); integer(input.tick as number, 'sensory neural tick');
  const levels = object(input.levels, 'Sensory levels');
  for (const key of Object.keys(levels)) if (!(SENSORY_MODALITIES as readonly string[]).includes(key)) throw new ContractError('SENSORY_MODALITY', `Unknown sensory modality: ${key}`);
  const features = Object.hasOwn(input, 'features') ? object(input.features, 'Sensory features') : {};
  for (const key of Object.keys(features)) if (!(SENSORY_FEATURES as readonly string[]).includes(key)) throw new ContractError('SENSORY_FEATURE', `Unknown sensory feature: ${key}`);
  const featureLevels = new Map<SensoryFeature, ReturnType<typeof level>>();
  for (const feature of SENSORY_FEATURES) if (Object.hasOwn(features, feature)) {
    const value = level(features[feature], feature); featureLevels.set(feature, value);
    if ((value.left > 0 || value.right > 0) && profile.features[feature].length === 0) throw new ContractError('SENSORY_UNAVAILABLE', `Sensory feature unavailable in this profile: ${feature}`);
  }
  let recruited: ReturnType<typeof level> | undefined;
  const aversive = ['noxious', 'alarmOdor', 'warmth', 'cooling'] as const;
  if (profile.aversiveRecruitment === 'mechanosensory-max-v1' && aversive.some(feature => featureLevels.has(feature))) {
    const left = Math.max(0, ...aversive.map(feature => featureLevels.get(feature)?.left ?? 0));
    const right = Math.max(0, ...aversive.map(feature => featureLevels.get(feature)?.right ?? 0));
    recruited = { left, right, other: (left + right) / 2 };
  }
  const configuration = object(options, 'Sensory encoder options');
  if (Object.keys(configuration).some(key => key !== 'maxCurrentNA')) throw new ContractError('SENSORY_OPTIONS', 'Unknown sensory encoder option');
  const maxCurrentNA = finite(Object.hasOwn(configuration, 'maxCurrentNA') ? configuration.maxCurrentNA as number : 1, 'maximum receptor current nA', 0, 100);
  const currents: { receptorId: string; currentNA: number }[] = [];
  for (const name of SENSORY_MODALITIES) {
    const normalized = Object.hasOwn(levels, name) ? level(levels[name], name) : { left: 0, right: 0, other: 0 };
    if ((normalized.left > 0 || normalized.right > 0) && profile.populations[name].length === 0) throw new ContractError('SENSORY_UNAVAILABLE', `Sensory modality unavailable in this profile: ${name}`);
    for (const receptor of profile.populations[name]) {
      const selective = receptor.feature === 'noxious' && recruited ? recruited : receptor.feature ? featureLevels.get(receptor.feature) : undefined;
      // Selective thermal samples do not invent tuning for remaining unknown cells.
      const unknownThermal = name === 'thermo' && receptor.feature === null && (featureLevels.has('warmth') || featureLevels.has('cooling'));
      const effective = selective ?? (receptor.legacyInput && !unknownThermal ? normalized : { left: 0, right: 0, other: 0 });
      const value = receptor.side === 'left' ? effective.left : receptor.side === 'right' ? effective.right : effective.other;
      const currentNA = value * maxCurrentNA * finite(receptor.currentGain, 'fixed receptor current gain', Number.MIN_VALUE, 1);
      if (currentNA > 0) currents.push(Object.freeze({ receptorId: receptor.id, currentNA }));
    }
  }
  return Object.freeze({ tick: input.tick as number, currents: Object.freeze(currents) });
}

/** Delivery depends only on the frozen shared interface; it does not select a backend. */
export async function deliverSensoryFrame(brain: Pick<BrainBackend, 'stimulate'>, profile: ReceptorProfile, frame: SensoryFrame, options: SensoryEncoderOptions = {}): Promise<Stimulus> {
  const stimulus = encodeSensoryFrame(profile, frame, options);
  await brain.stimulate(stimulus); return stimulus;
}
