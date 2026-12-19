/** Read-only reporting partition. Never changes the graph or neural dynamics. */
export const REGION_PARTITION_METHOD = 'dominant-pre-post-synaptic-neuropil-v1';
export const REGION_PARTITION_LABEL = 'Dominant pre+post synaptic neuropil (engineering partition; not universal neuron location)';
export type ExactRootIds = BigUint64Array | readonly string[];
export type RegionMembership = Readonly<{
  method: typeof REGION_PARTITION_METHOD;
  label: typeof REGION_PARTITION_LABEL;
  graphSha256: string;
  rootIds: readonly string[];
  regionNames: readonly string[];
  membership: readonly number[];
  regionNeuronCounts: readonly number[];
  scope: 'full' | 'selection';
}>;
export type RegionRateSnapshot = Readonly<{
  tick: number;
  graphSha256: string;
  rootIds: readonly string[];
  membership: readonly number[];
  cumulativeSpikes: readonly number[];
}>;
export type RegionRateReport = Readonly<{
  method: typeof REGION_PARTITION_METHOD;
  label: typeof REGION_PARTITION_LABEL;
  scope: 'full' | 'selection';
  fromTick: number; toTick: number; elapsedTicks: number; durationMs: number;
  totalNeurons: number; totalSpikes: number;
  regions: readonly Readonly<{ name: string; neuronCount: number; spikeCount: number; meanHz: number }>[];
}>;

function natural(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid region ' + name);
}
function hash(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid region graph SHA-256');
}
function rootId(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || BigInt(value) > 0xffffffffffffffffn) throw new Error('Region root IDs must be exact positive decimal u64 strings');
  return value;
}
function exactIds(ids: ExactRootIds, sorted = false): string[] {
  if (!(ids instanceof BigUint64Array) && !Array.isArray(ids)) throw new Error('Expected exact region root IDs');
  const output: string[] = [], seen = new Set<string>();
  let previous = 0n;
  for (const input of ids) {
    const id = rootId(typeof input === 'bigint' ? input.toString() : input);
    if (seen.has(id)) throw new Error('Duplicate region root ID');
    if (sorted && BigInt(id) <= previous) throw new Error('Full region root IDs must be sorted');
    previous = BigInt(id); seen.add(id); output.push(id);
  }
  return output;
}
function makeMembership(graphSha256: string, ids: readonly string[], names: readonly string[], membership: readonly number[], scope: RegionMembership['scope']): RegionMembership {
  const counts = Array<number>(names.length).fill(0);
  for (const code of membership) counts[code]++;
  return Object.freeze({ method: REGION_PARTITION_METHOD, label: REGION_PARTITION_LABEL, graphSha256,
    rootIds: Object.freeze([...ids]), regionNames: Object.freeze([...names]), membership: Object.freeze([...membership]),
    regionNeuronCounts: Object.freeze(counts), scope });
}

/** Hash association is checked here; the asset adapter must verify JSON bytes against regions-manifest.json separately. */
export function parseRegionMembership(value: unknown, expectedFullRootIds: ExactRootIds, expectedGraphSha256: string): RegionMembership {
  hash(expectedGraphSha256);
  if (!value || typeof value !== 'object') throw new Error('Missing region membership');
  const data = value as Record<string, unknown>;
  if (data.schema !== 1 || data.method !== REGION_PARTITION_METHOD || data.label !== REGION_PARTITION_LABEL) throw new Error('Unknown region partition schema, method or disclosure');
  hash(data.graphSha256);
  if (data.graphSha256 !== expectedGraphSha256) throw new Error('Region membership belongs to a different graph hash');
  if (!Array.isArray(data.rootIds) || !Array.isArray(data.regionNames) || !Array.isArray(data.membership) || !Array.isArray(data.regionNeuronCounts)) throw new Error('Missing region arrays');
  const ids = exactIds(data.rootIds as string[], true), expected = exactIds(expectedFullRootIds, true);
  if (ids.length !== expected.length || ids.some((id, index) => id !== expected[index])) throw new Error('Region IDs do not exactly align with the complete graph');
  const names: string[] = [], seen = new Set<string>();
  for (const name of data.regionNames) {
    if (typeof name !== 'string' || name.trim() !== name || !name || seen.has(name)) throw new Error('Invalid or duplicate region name');
    seen.add(name); names.push(name);
  }
  if (names[0] !== 'unassigned' || names.length > 0xffff) throw new Error('Region code zero must mean unassigned');
  const codes = data.membership;
  if (codes.length !== ids.length || data.regionNeuronCounts.length !== names.length) throw new Error('Region partition length mismatch');
  for (const code of codes) { natural(code, 'membership code'); if (code >= names.length) throw new Error('Region code out of range'); }
  const result = makeMembership(expectedGraphSha256, ids, names, codes as number[], 'full');
  for (let region = 0; region < names.length; region++) {
    natural(data.regionNeuronCounts[region], 'neuron count');
    if (data.regionNeuronCounts[region] !== result.regionNeuronCounts[region]) throw new Error('Region neuron counts do not match membership');
  }
  return result;
}

/** Subgraphs keep parent assignments but count only retained IDs, in the requested index order. */
export function projectRegionMembership(full: RegionMembership, selectedRootIds: ExactRootIds): RegionMembership {
  const ids = exactIds(selectedRootIds), lookup = new Map(full.rootIds.map((id, index) => [id, index]));
  const codes = ids.map(id => {
    const index = lookup.get(id);
    if (index === undefined) throw new Error('Selected root ID is absent from parent region partition');
    return full.membership[index];
  });
  return makeMembership(full.graphSha256, ids, full.regionNames, codes, 'selection');
}

function validateReading(membership: RegionMembership, counts: ArrayLike<number>, tick: number): void {
  natural(tick, 'tick');
  if (!counts || counts.length !== membership.rootIds.length) throw new Error('Spike counters must align with selected region IDs');
  for (let index = 0; index < counts.length; index++) {
    natural(counts[index], 'cumulative spike counter');
    if (tick === 0 && counts[index] !== 0) throw new Error('Nonzero spike counter at zero neural tick');
  }
}
/** Capture a fresh zero-count baseline at reset's retained global tick; no snapshot restores a live brain. */
export function captureRegionRateSnapshot(membership: RegionMembership, cumulativeSpikes: ArrayLike<number>, tick: number): RegionRateSnapshot {
  validateReading(membership, cumulativeSpikes, tick);
  return Object.freeze({ tick, graphSha256: membership.graphSha256, rootIds: membership.rootIds, membership: membership.membership,
    cumulativeSpikes: Object.freeze(Array.from(cumulativeSpikes)) });
}

/** Mean firing rate = exact spike-counter difference / retained cells / elapsed neural seconds. */
export function computeRegionRates(membership: RegionMembership, cumulativeSpikes: ArrayLike<number>, tick: number, tickMs: number, from?: RegionRateSnapshot): RegionRateReport {
  validateReading(membership, cumulativeSpikes, tick);
  if (!Number.isFinite(tickMs) || tickMs <= 0) throw new Error('Region rates need a positive finite neural tick duration');
  const fromTick = from?.tick ?? 0;
  natural(fromTick, 'window start tick');
  if (fromTick > tick) throw new Error('Region rate tick regressed; capture a fresh baseline after reset');
  if (from && (from.graphSha256 !== membership.graphSha256 || from.rootIds.length !== membership.rootIds.length || from.membership.length !== membership.membership.length || from.cumulativeSpikes.length !== cumulativeSpikes.length)) throw new Error('Region rate baseline association mismatch');
  const totals = Array<number>(membership.regionNames.length).fill(0);
  let totalSpikes = 0;
  for (let index = 0; index < cumulativeSpikes.length; index++) {
    if (from && (from.rootIds[index] !== membership.rootIds[index] || from.membership[index] !== membership.membership[index])) throw new Error('Region rate baseline ID/partition alignment mismatch');
    const old = from?.cumulativeSpikes[index] ?? 0;
    natural(old, 'baseline spike counter');
    const delta = cumulativeSpikes[index] - old;
    if (delta < 0) throw new Error('Spike counter decreased; capture a fresh baseline after reset or overflow');
    if (tick === fromTick && delta !== 0) throw new Error('Spike counters changed without elapsed neural ticks');
    totals[membership.membership[index]] += delta; totalSpikes += delta;
    if (!Number.isSafeInteger(totalSpikes)) throw new Error('Region spike total exceeds exact integer range');
  }
  const elapsedTicks = tick - fromTick, durationMs = elapsedTicks * tickMs;
  if (!Number.isFinite(durationMs) || (elapsedTicks > 0 && durationMs <= 0)) throw new Error('Invalid region neural-time denominator');
  const regions = membership.regionNames.map((name, region) => {
    const neuronCount = membership.regionNeuronCounts[region], spikeCount = totals[region];
    const meanHz = neuronCount && durationMs ? spikeCount / neuronCount * 1000 / durationMs : 0;
    if (!Number.isFinite(meanHz) || meanHz < 0) throw new Error('Invalid region firing rate');
    return Object.freeze({ name, neuronCount, spikeCount, meanHz });
  });
  return Object.freeze({ method: REGION_PARTITION_METHOD, label: REGION_PARTITION_LABEL, scope: membership.scope,
    fromTick, toTick: tick, elapsedTicks, durationMs, totalNeurons: membership.rootIds.length, totalSpikes, regions: Object.freeze(regions) });
}
