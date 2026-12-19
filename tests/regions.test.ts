import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import {
  REGION_PARTITION_LABEL, REGION_PARTITION_METHOD, parseRegionMembership, projectRegionMembership,
  captureRegionRateSnapshot, computeRegionRates,
} from '../src/brain/regions.ts';

const GRAPH_HASH = 'a'.repeat(64);
const IDS = ['720575940596125868', '720575940597856265', '720575940597944841'];
function payload() {
  return { schema: 1, method: REGION_PARTITION_METHOD, label: REGION_PARTITION_LABEL, graphSha256: GRAPH_HASH,
    rootIds: [...IDS], regionNames: ['unassigned', 'AL_L', 'AL_R'], membership: [0, 1, 1], regionNeuronCounts: [1, 2, 0] };
}
function partition() { return parseRegionMembership(payload(), BigUint64Array.from(IDS.map(BigInt)), GRAPH_HASH); }

test('region partition binds exact u64 ID order/hash/counts and protects its metadata from caller mutation', () => {
  const raw = payload(), parsed = parseRegionMembership(raw, IDS, GRAPH_HASH);
  raw.membership[0] = 1; raw.rootIds[0] = '1'; raw.regionNames[0] = 'changed';
  assert.deepEqual(parsed.rootIds, IDS);
  assert.deepEqual(parsed.membership, [0, 1, 1]);
  assert.deepEqual(parsed.regionNeuronCounts, [1, 2, 0]);
  assert.equal(parsed.regionNames[0], 'unassigned');
  assert.match(parsed.label, /engineering partition; not universal neuron location/);
  assert.equal(parsed.scope, 'full');
  assert.throws(() => parseRegionMembership(payload(), IDS, 'b'.repeat(64)), /different graph hash/);
  assert.throws(() => parseRegionMembership({ ...payload(), regionNeuronCounts: [0, 3, 0] }, IDS, GRAPH_HASH), /neuron counts/);
  assert.throws(() => parseRegionMembership({ ...payload(), membership: [0, 1] }, IDS, GRAPH_HASH), /length/);
});

test('duplicate, missing, unsafe, reordered and unknown root IDs never silently acquire an anatomical region', () => {
  assert.throws(() => parseRegionMembership({ ...payload(), rootIds: [IDS[0], IDS[0], IDS[2]] }, IDS, GRAPH_HASH), /Duplicate/);
  assert.throws(() => parseRegionMembership({ ...payload(), rootIds: [IDS[1], IDS[0], IDS[2]] }, IDS, GRAPH_HASH), /sorted/);
  assert.throws(() => parseRegionMembership({ ...payload(), rootIds: [Number(IDS[0]), IDS[1], IDS[2]] }, IDS, GRAPH_HASH), /exact positive decimal/);
  assert.throws(() => parseRegionMembership(payload(), IDS.slice(1), GRAPH_HASH), /align/);
  assert.throws(() => projectRegionMembership(partition(), [IDS[0], IDS[0]]), /Duplicate/);
  assert.throws(() => projectRegionMembership(partition(), [IDS[0], '999']), /absent/);
});

test('region membership rejects invalid signed/fractional/NaN codes, counts and ambiguous names', () => {
  for (const code of [-1, .5, NaN, Infinity, 3]) assert.throws(() => parseRegionMembership({ ...payload(), membership: [0, code, 1] }, IDS, GRAPH_HASH), /region|Region/);
  for (const count of [-1, .5, NaN, Infinity]) assert.throws(() => parseRegionMembership({ ...payload(), regionNeuronCounts: [1, count, 0] }, IDS, GRAPH_HASH), /region|Region/);
  assert.throws(() => parseRegionMembership({ ...payload(), regionNames: ['unassigned', 'AL_L', 'AL_L'] }, IDS, GRAPH_HASH), /duplicate/);
  assert.throws(() => parseRegionMembership({ ...payload(), regionNames: ['elsewhere', 'AL_L', 'AL_R'] }, IDS, GRAPH_HASH), /unassigned/);
});

test('rates use complete cumulative counters and exact neural-time denominators, including silent/empty regions', () => {
  const membership = partition();
  const report = computeRegionRates(membership, new Uint32Array([0, 4, 6]), 10, 1);
  assert.deepEqual(report.regions[1], { name: 'AL_L', neuronCount: 2, spikeCount: 10, meanHz: 500 });
  assert.deepEqual(report.regions[2], { name: 'AL_R', neuronCount: 0, spikeCount: 0, meanHz: 0 });
  assert.equal(report.elapsedTicks, 10); assert.equal(report.durationMs, 10); assert.equal(report.totalSpikes, 10);
  assert.equal(report.totalNeurons, 3);
  const zero = computeRegionRates(membership, [0, 0, 0], 0, 1);
  assert.ok(zero.regions.every(region => region.meanHz === 0));
  const empty = computeRegionRates(projectRegionMembership(membership, []), [], 0, 1);
  assert.equal(empty.totalNeurons, 0); assert.ok(empty.regions.every(region => Number.isFinite(region.meanHz)));
});

test('window rates subtract immutable snapshots; monotonic-clock reset requires a fresh explicit baseline', () => {
  const membership = partition(), counters = [0, 1, 1];
  const previous = captureRegionRateSnapshot(membership, counters, 4);
  counters[1] = 100;
  assert.deepEqual(previous.cumulativeSpikes, [0, 1, 1]);
  const report = computeRegionRates(membership, [0, 4, 6], 10, .5, previous);
  assert.equal(report.fromTick, 4); assert.equal(report.toTick, 10); assert.equal(report.durationMs, 3);
  assert.equal(report.regions[1].spikeCount, 8);
  assert.equal(report.regions[1].meanHz, 8 / 2 * 1000 / 3);
  assert.throws(() => computeRegionRates(membership, [0, 0, 0], 10, 1, previous), /decreased/);
  assert.throws(() => computeRegionRates(membership, [0, 1, 1], 3, 1, previous), /tick regressed/);
  const resetBaseline = captureRegionRateSnapshot(membership, [0, 0, 0], 200);
  const afterReset = computeRegionRates(membership, [0, 4, 6], 210, 1, resetBaseline);
  assert.equal(afterReset.fromTick, 200); assert.equal(afterReset.durationMs, 10);
  assert.equal(afterReset.regions[1].meanHz, 500);
});

test('subgraph projection maps retained IDs in their own order and excludes omitted cells from rate denominators', () => {
  const full = partition(), subset = projectRegionMembership(full, [IDS[2], IDS[0]]);
  assert.equal(subset.scope, 'selection');
  assert.deepEqual(subset.rootIds, [IDS[2], IDS[0]]);
  assert.deepEqual(subset.membership, [1, 0]);
  assert.deepEqual(subset.regionNeuronCounts, [1, 1, 0]);
  const report = computeRegionRates(subset, [4, 0], 10, 1);
  assert.equal(report.totalNeurons, 2); assert.equal(report.regions[1].meanHz, 400);
  const previous = captureRegionRateSnapshot(full, [0, 0, 0], 0);
  assert.throws(() => computeRegionRates(subset, [0, 0], 1, 1, previous), /association mismatch/);
  const reversed = projectRegionMembership(full, [IDS[0], IDS[2]]);
  const subPrevious = captureRegionRateSnapshot(subset, [0, 0], 0);
  assert.throws(() => computeRegionRates(reversed, [0, 0], 1, 1, subPrevious), /alignment mismatch/);
});

test('invalid spike readings and time boundaries fail instead of producing signed, infinite or NaN rates', () => {
  const membership = partition();
  for (const value of [-1, .5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => computeRegionRates(membership, [0, value, 0], 10, 1), /counter/);
  assert.throws(() => computeRegionRates(membership, new Int32Array([0, -1, 0]), 10, 1), /counter/);
  for (const dt of [0, -1, NaN, Infinity]) assert.throws(() => computeRegionRates(membership, [0, 1, 0], 10, dt), /duration/);
  for (const tick of [-1, .5, NaN, Infinity]) assert.throws(() => computeRegionRates(membership, [0, 1, 0], tick, 1), /tick/);
  assert.throws(() => computeRegionRates(membership, [0, 1, 0], 0, 1), /zero neural tick/);
  assert.throws(() => computeRegionRates(membership, [0, 0], 10, 1), /align/);
  const previous = captureRegionRateSnapshot(membership, [0, 0, 0], 10);
  assert.throws(() => computeRegionRates(membership, [0, 1, 0], 10, 1, previous), /without elapsed/);
  assert.throws(() => computeRegionRates(membership, [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0], 10, 1), /exact integer range/);
});

test('derived local complete-data region asset has a checked hash, exact graph IDs and a conserved all-neuron partition', async () => {
  const base = new URL('../public/data/fafb-783/', import.meta.url);
  const [bytes, manifestBytes, graphManifestBytes] = await Promise.all([
    readFile(new URL('regions.json', base)), readFile(new URL('regions-manifest.json', base)), readFile(new URL('manifest.json', base)),
  ]);
  const manifest = JSON.parse(manifestBytes.toString()), graphManifest = JSON.parse(graphManifestBytes.toString());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  assert.equal(bytes.length, manifest.bytes); assert.equal(manifest.graphSha256, graphManifest.sha256);
  assert.equal(manifest.sourceSynapseSites, 54492922); assert.equal(manifest.endpointSynapseSites, 108985844);
  const handle = await open(new URL('graph.bin', base));
  try {
    const prefix = Buffer.alloc(8); await handle.read(prefix, 0, 8, 0);
    const headerBytes = Buffer.alloc(prefix.readUInt32LE(4)); await handle.read(headerBytes, 0, headerBytes.length, 8);
    const header = JSON.parse(headerBytes.toString());
    const section = header.sections.find((entry: { name: string }) => entry.name === 'neuronIds');
    const idBytes = new Uint8Array(section.length * 8); await handle.read(idBytes, 0, idBytes.length, section.byteOffset);
    const parsed = parseRegionMembership(JSON.parse(bytes.toString()), new BigUint64Array(idBytes.buffer), graphManifest.sha256);
    assert.equal(parsed.rootIds.length, 139255);
    assert.equal(parsed.regionNames.length, manifest.regionCount);
    assert.equal(parsed.regionNeuronCounts.reduce((sum, count) => sum + count, 0), 139255);
    assert.ok(parsed.regionNames.includes('UNASGD'), 'published UNASGD label is distinct from isolated unassigned');
    assert.ok(parsed.regionNames.includes('AL_L') && parsed.regionNames.includes('ME_R'));
  } finally { await handle.close(); }
});
