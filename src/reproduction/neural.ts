import type { Stimulus } from '../contracts.ts';
import { ContractError, finite } from '../foundation.ts';
import type { ReceptorProfile, SensoryLevel } from '../mapping/sensory.ts';

/** Supplemental v1 port; frozen BrainBackend and source connectome are unchanged. */
export type ReproductiveConfig = Readonly<{ sex: 'male' | 'female'; matingDrive: number; receptivity: number }>;
export type ReproductiveObservation = Readonly<{ courtshipOdor: SensoryLevel; partnerVisual: SensoryLevel; courtshipSong: SensoryLevel; genitalContact: number; mountedContact?: number }>;
export type ReproductivePools = Readonly<{ drive: readonly string[]; receptivity: readonly string[]; courtshipOdor: readonly string[]; partnerVisual: readonly string[]; courtshipSong: readonly string[]; genitalContact: readonly string[]; mountedContact: readonly string[] }>;
export type ReproductiveSourceProfile = Pick<ReceptorProfile, 'origin' | 'populations'>;
export type ReproductiveActivity = ReproductiveConfig & Readonly<{ driveHz: number; receptivityHz: number }>;
export type ReproductiveReadout = ReproductiveActivity & Readonly<{ schema: 1; sourceLabel: string; pools: ReproductivePools; statePools: Readonly<{ drive: readonly string[]; receptivity: readonly string[] }>; unavailable: readonly string[] }>;
export const SANDBOX_REPRODUCTIVE = Object.freeze({ drive: [3696, 3700], receptivity: [3700, 3704], courtshipOdor: [3704, 3706], partnerVisual: [3706, 3708], courtshipSong: [3708, 3710], genitalContact: [3710, 3712], mountedContact: [3851, 3853], driveState: [3720, 3724], receptiveState: [3724, 3728] } as const);
export const ZERO_REPRODUCTIVE_OBSERVATION: ReproductiveObservation = Object.freeze({ courtshipOdor: 0, partnerVisual: 0, courtshipSong: 0, genitalContact: 0, mountedContact: 0 });
/** Fixed engineering transduction; unchanged generic modality gain remains1nA. */
export const REPRODUCTIVE_CUE_GAIN_NA = 10;
export const REPRODUCTIVE_SONG_GAIN_NA = 100;
const PROFILE_POOLS = new WeakMap<ReproductiveSourceProfile, ReproductivePools>();
const PROFILE_CELLS = new WeakMap<ReceptorProfile, Map<string, ReceptorProfile['receptors'][number]>>();
function frozenPools(pools: ReproductivePools): ReproductivePools { return Object.freeze(Object.fromEntries(Object.entries(pools).map(([name, ids]) => [name, Object.freeze([...ids])]))) as ReproductivePools; }
export function validateReproductiveConfig(value: ReproductiveConfig): ReproductiveConfig {
  if (!value || typeof value !== 'object' || Object.keys(value).some(key => !['sex', 'matingDrive', 'receptivity'].includes(key)) || !['male', 'female'].includes(value.sex)) throw new ContractError('REPRODUCTION_CONFIG', 'Reproductive configuration requires sex, mating drive and receptivity');
  return Object.freeze({ sex: value.sex, matingDrive: finite(value.matingDrive, 'mating drive', 0, 1), receptivity: finite(value.receptivity, 'receptivity', 0, 1) });
}
export function validateReproductiveObservation(value: ReproductiveObservation): ReproductiveObservation {
  if (!value || typeof value !== 'object' || ![4, 5].includes(Object.keys(value).length) || Object.keys(value).some(key => !['courtshipOdor', 'partnerVisual', 'courtshipSong', 'genitalContact', 'mountedContact'].includes(key))) throw new ContractError('REPRODUCTION_INPUT', 'Invalid reproductive sensory observation');
  const level = (v: SensoryLevel): SensoryLevel => {
    if (typeof v === 'number') return finite(v, 'reproductive cue', 0, 1);
    if (!v || typeof v !== 'object' || Object.keys(v).length !== 2 || Object.keys(v).some(key => !['left', 'right'].includes(key))) throw new ContractError('REPRODUCTION_INPUT', 'Cue must be normalized scalar or bilateral observation');
    return { left: finite(v.left, 'left reproductive cue', 0, 1), right: finite(v.right, 'right reproductive cue', 0, 1) };
  };
  return { courtshipOdor: level(value.courtshipOdor), partnerVisual: level(value.partnerVisual), courtshipSong: level(value.courtshipSong), genitalContact: finite(value.genitalContact, 'genital contact', 0, 1), mountedContact: Object.hasOwn(value, 'mountedContact') ? finite(value.mountedContact!, 'mounted contact', 0, 1) : 0 };
}
export function reproductivePools(profile: ReproductiveSourceProfile): ReproductivePools {
  const existing = PROFILE_POOLS.get(profile); if (existing) return existing;
  if (profile.origin === 'synthetic') {
    const result = Object.fromEntries(Object.entries(SANDBOX_REPRODUCTIVE).filter(([name]) => !name.endsWith('State')).map(([name, [start, end]]) => [name, Array.from({ length: end - start }, (_, i) => String(start + i + 1))])) as unknown as ReproductivePools;
    const fixed = frozenPools(result); PROFILE_POOLS.set(profile, fixed); return fixed;
  }
  // These are disclosed source-sensory recruitment proxies, never P1, pC1 or
  // reconstructed reproductive/VNC motor anatomy. Source identity is retained.
  const result = { drive: profile.populations.olfactory.map(cell => cell.id), receptivity: profile.populations.auditory.map(cell => cell.id),
    courtshipOdor: profile.populations.olfactory.map(cell => cell.id), partnerVisual: profile.populations.visual.map(cell => cell.id),
    courtshipSong: profile.populations.auditory.map(cell => cell.id), genitalContact: profile.populations.mechano.map(cell => cell.id), mountedContact: profile.populations.mechano.map(cell => cell.id) };
  const fixed = frozenPools(result); PROFILE_POOLS.set(profile, fixed); return fixed;
}
/** Returns receptor current only; no motor, body position, stage or timer enters. */
export function reproductiveCurrents(profile: ReceptorProfile, tick: number, config: ReproductiveConfig, observation: ReproductiveObservation): Stimulus {
  const settings = validateReproductiveConfig(config), input = validateReproductiveObservation(observation), pools = reproductivePools(profile), currents = new Map<string, number>();
  const sided = (value: SensoryLevel, side: string): number => typeof value === 'number' ? value : side === 'left' ? value.left : side === 'right' ? value.right : (value.left + value.right) / 2;
  const male = settings.sex === 'male';
  if (profile.origin === 'synthetic') {
    for (const id of pools.drive) currents.set(id, male ? .4 * settings.matingDrive : 0);
    for (const id of pools.receptivity) currents.set(id, male ? 0 : .4 * settings.receptivity);
    for (const name of ['courtshipOdor', 'partnerVisual', 'courtshipSong', 'genitalContact', 'mountedContact'] as const) pools[name].forEach((id, i) => currents.set(id, Math.min(1, (name === 'courtshipSong' ? REPRODUCTIVE_SONG_GAIN_NA : REPRODUCTIVE_CUE_GAIN_NA) * sided(input[name] ?? 0, i === 0 ? 'left' : 'right'))));
  } else {
    let receptorById = PROFILE_CELLS.get(profile); if (!receptorById) { receptorById = new Map(profile.receptors.map(cell => [cell.id, cell])); PROFILE_CELLS.set(profile, receptorById); }
    const features = ['courtshipOdor', 'partnerVisual', 'courtshipSong', 'genitalContact', 'mountedContact'] as const;
    for (const name of features) {
      const gain = male ? settings.matingDrive : settings.receptivity;
      const feature = input[name] ?? 0;
      const positive = typeof feature === 'number' ? feature > 0 : feature.left > 0 || feature.right > 0;
      if (positive && pools[name].length === 0) throw new ContractError('REPRODUCTION_UNAVAILABLE', `Retained scientific graph has no ${name} sensory population`);
      if (!positive || gain === 0) continue;
      for (const id of pools[name]) {
        const receptor = receptorById.get(id)!;
        currents.set(id, Math.max(currents.get(id) ?? 0, sided(feature, receptor.side) * gain));
      }
    }
  }
  return { tick, currents: [...currents].filter(([, currentNA]) => currentNA > 0).map(([receptorId, currentNA]) => ({ receptorId, currentNA })) };
}
