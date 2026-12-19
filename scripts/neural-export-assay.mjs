/** Actual full-source capture/export resource screen; not browser/rendered-fps evidence. */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { neuralRecordingJSON, neuralRecordingCSV } from '../src/replay/neural-recording.ts';

const outputIndex = process.argv.indexOf('--output');
const output = outputIndex < 0 ? null : process.argv[outputIndex + 1];
if (outputIndex >= 0 && !output) throw new Error('--output needs an explicit study report path');
const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
const sha256 = createHash('sha256').update(bytes).digest('hex');
if (sha256 !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c') throw new Error('Pinned full-source graph SHA-256 mismatch');
const graph = decodeGraph(Uint8Array.from(bytes).buffer), rows = [];
for (const cadence of [1, 100]) {
  const brain = new ScientificBackend(graph);
  await brain.initialize({ seed: 20261023, tickMs: 1 });
  try {
    const baseline = brain.auditWeights();
    brain.startNeuralRecording({ snapshotEveryTicks: cadence, maxBytes: 64 * 1024 * 1024, assetHash: sha256 });
    const began = performance.now();
    while (brain.readNeuralRecordingStatus().active) await brain.step(1);
    const captureWallMs = performance.now() - began, status = brain.readNeuralRecordingStatus(), record = brain.exportNeuralRecording();
    const json = neuralRecordingJSON(record), parsed = JSON.parse(json), csvParts = neuralRecordingCSV(record), csvBlob = new Blob(csvParts);
    if (parsed.metadata.neuronIds.length !== 139255 || parsed.events.some(event => event.state && event.state.synapticMV.length !== 139255)) throw new Error('Incomplete full-neuron JSON export');
    if (parsed.status.exactSpikeTicks !== parsed.status.lastCompleteTick || !parsed.status.truncated || parsed.status.active) throw new Error('Incorrect truncation/exact tick declaration');
    const after = brain.auditWeights();
    if (after.baselineHash !== baseline.baselineHash || after.workingHash !== baseline.workingHash) throw new Error('Observation changed actual weights');
    rows.push({ mode: 'SCIENTIFIC full', neurons: 139255, edgeCount: 15091983, cadenceTicks: cadence, captureWallMs, status,
      jsonUTF8Bytes: new TextEncoder().encode(json).length, csvUTF8Bytes: csvBlob.size, csvChunks: csvParts.length, baselineUnchanged: true, workingUnchanged: true });
  } finally { await brain.dispose(); }
}
const report = { schema: 1, observedUtc: new Date().toISOString(), graphSha256: sha256,
  interpretation: 'Headless exact-neural capture/export resource observation; no browser or rendered-fps measurement. Quiet actual neurons, not worst-case spike load. Payload accounting excludes export/worker temporary copies.', rows };
const text = JSON.stringify(report, null, 2);
if (output) await writeFile(output, text + '\n', { flag: 'w' });
console.log(text);
