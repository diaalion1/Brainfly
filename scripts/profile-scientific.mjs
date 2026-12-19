/** Bounded development-only headless profile. This does not measure browser fps.
 * node --expose-gc --experimental-strip-types scripts/profile-scientific.mjs <log.json> [secondsPerSegment=16]
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { decodeGraph } from '../src/brain/graph.ts';
import { ScientificBackend } from '../src/brain/backends.ts';

const destination = process.argv[2];
if (!destination) throw new Error('Expected output JSON path');
const secondsPerSegment = Number(process.argv[3] ?? 16);
if (!Number.isFinite(secondsPerSegment) || secondsPerSegment < 1 || secondsPerSegment > 300) throw new Error('Segment duration must be 1..300 s');
const seed = 20261021, tickMs = 1, batchTicks = 16, currentNA = 1;
const startedUtc = new Date().toISOString(), began = performance.now();
const memorySamples = [], gcEvents = [], forcedGc = [], segments = [], resets = [];
let stage = 'loading';
const observer = new PerformanceObserver(list => {
  for (const entry of list.getEntries()) gcEvents.push({ stage, startMs: entry.startTime, durationMs: entry.duration, kind: entry.detail?.kind ?? null, flags: entry.detail?.flags ?? null });
});
observer.observe({ entryTypes: ['gc'] });
const memory = label => { const entry = { label, elapsedMs: performance.now() - began, ...process.memoryUsage() }; memorySamples.push(entry); return entry; };
async function collect(label) {
  memory(`${label}:pre`);
  if (global.gc) { const at = performance.now(); global.gc(); forcedGc.push({ label, atMs: at, durationMs: performance.now() - at }); }
  await yieldTurn(); memory(`${label}:post`);
}
let bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
const manifest = JSON.parse(await readFile(new URL('../public/data/fafb-783/manifest.json', import.meta.url), 'utf8'));
const sha256 = createHash('sha256').update(bytes).digest('hex');
if (sha256 !== manifest.sha256) throw new Error('Full graph checksum mismatch');
const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
bytes = null;
if (graph.header.neuronCount !== 139255 || graph.header.edgeCount !== 15091983 || graph.header.synapseSites !== 54492922) throw new Error('Unexpected full graph size');
const backend = new ScientificBackend(graph);
await backend.initialize({ seed, tickMs });
const diagnostics = backend.describeDiagnostics(1024), baseline = backend.auditWeights();
if (diagnostics.receptorIds.length !== 1024) throw new Error('Insufficient sensory role cells');
stage = 'baseline'; await collect(stage);
for (let round = 1; round <= 2; round++) {
  for (const receptorCount of [256, 1024]) {
    stage = `round-${round}:sensory-${receptorCount}`;
    const receptors = diagnostics.receptorIds.slice(0, receptorCount);
    const firstTick = backend.readSpikeCounts().tick;
    await backend.stimulate({ tick: firstTick, currents: receptors.map(receptorId => ({ receptorId, currentNA })) });
    const start = performance.now(), batchMs = [];
    let spikes = 0, ticks = 0, nextSample = start;
    while (performance.now() - start < secondsPerSegment * 1000) {
      const at = performance.now(), result = await backend.step(batchTicks);
      batchMs.push(performance.now() - at); spikes += result.spikes; ticks += batchTicks;
      if (performance.now() >= nextSample) { memory(stage); nextSample = performance.now() + 1000; }
      await yieldTurn();
    }
    const durationMs = performance.now() - start;
    const observed = backend.readSpikeCounts(), counted = observed.counts.reduce((sum, value) => sum + value, 0);
    if (counted !== spikes || observed.tick !== firstTick + ticks) throw new Error('Spike or tick observer mismatch');
    let finiteMembranes = 0, minMV = Infinity, maxMV = -Infinity;
    for (let offset = 0; offset < diagnostics.neuronCount; offset += 10000) {
      const state = await backend.activity({ offset, count: Math.min(10000, diagnostics.neuronCount - offset) });
      for (const value of state.membraneMV) { if (Number.isFinite(value)) finiteMembranes++; minMV = Math.min(minMV, value); maxMV = Math.max(maxMV, value); }
    }
    if (finiteMembranes !== diagnostics.neuronCount) throw new Error('Nonfinite membrane state');
    const sorted = [...batchMs].sort((a, b) => a - b), percentile = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
    const audit = backend.auditWeights();
    if (audit.baselineHash !== baseline.baselineHash || audit.workingHash !== baseline.workingHash || audit.changedSynapses !== 0) throw new Error('Unexpected weight drift');
    segments.push({ stage, round, receptorCount, currentNA, firstTick, lastTick: observed.tick, ticks, simulatedMs: ticks * tickMs, durationMs, ticksPerSecond: ticks * 1000 / durationMs, spikes, spikesPerSimulatedSecond: spikes * 1000 / ticks, batches: batchMs.length, batchTicks, batchLatencyMs: { min: sorted[0], p50: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: sorted.at(-1), mean: batchMs.reduce((a,b) => a+b,0) / batchMs.length }, finiteMembranes, minMV, maxMV, audit });
    stage = `${stage}:reset`;
    const resetStart = performance.now(); await backend.resetToBaseline();
    const resetMs = performance.now() - resetStart, cleared = backend.readSpikeCounts(), clearedTotal = cleared.counts.reduce((sum, value) => sum + value, 0);
    const quiet = await backend.step(10), resetAudit = backend.auditWeights();
    if (clearedTotal !== 0 || cleared.tick !== observed.tick || quiet.spikes !== 0 || resetAudit.baselineHash !== baseline.baselineHash || resetAudit.workingHash !== baseline.workingHash) throw new Error('Baseline reset failed');
    resets.push({ stage, resetMs, preservedTick: cleared.tick, clearedSpikeTotal: clearedTotal, quietTicks: 10, quietSpikes: quiet.spikes, audit: resetAudit });
    await collect(stage);
    console.log(JSON.stringify(segments.at(-1)));
  }
}
stage = 'pre-dispose'; await collect(stage);
await backend.dispose(); stage = 'disposed'; await collect(stage);
observer.disconnect();
const result = { schema: 1, startedUtc, finishedUtc: new Date().toISOString(), wallMs: performance.now() - began, environment: { node: process.version, platform: process.platform, arch: process.arch, gcExposed: typeof global.gc === 'function' }, workload: { execution: 'Headless Node CPU reference; not browser, renderer, UI worker or fps measurement', seed, tickMs, secondsPerSegment, batchTicks, currentNA, plasticity: false, inputSelection: 'First 256 or 1024 annotation role=1 sensory afferents in graph sorted ID order; held current; two rounds separated by reset and 10 quiet ticks', receptorIds1024: diagnostics.receptorIds }, graph: { sha256, neuronCount: diagnostics.neuronCount, edgeCount: diagnostics.edgeCount, synapseSites: diagnostics.synapseSites, scope: diagnostics.scope, release: diagnostics.release, backendTypedArrayBytes: diagnostics.memoryBytes }, segments, resets, memorySamples, forcedGc, sampledGc: { observation: 'Node perf_hooks gc PerformanceObserver; samples delivered at setImmediate boundaries; explicit global.gc durations separately recorded. Stage marks delivery stage, not guaranteed initiation stage.', events: gcEvents }, limitations: ['Short bounded stress sample cannot establish leak freedom or long-run numerical/biological stability.', 'Process memory includes graph decode, backend, observer copies and profiling allocations. Unused inputs may be collected; RSS and external memory cannot be read as backend-only or proof of complete disposal reclamation.', 'GC and memory snapshots are headless process observations; no browser fps, renderer latency or worker memory claim.', 'All graph edges retained, but traversal remains spike driven; stimulating 1024 afferents is not a worst-case all-neuron spike storm.', 'Repeated wall-duration rounds contain different tick counts; no equal-length trajectory replay claim.'] };
await writeFile(destination, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ destination, wallMs: result.wallMs, segments: result.segments.length, memorySamples: memorySamples.length, sampledGcEvents: gcEvents.length }));
