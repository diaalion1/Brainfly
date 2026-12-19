/** Isolated sensory->published LIF graph->actual source motor probe. No physics controller.
 * node --experimental-strip-types scripts/scientific-avoidance-proxy.mjs output.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { decodeGraph } from '../src/brain/graph.ts';
import { ScientificBackend } from '../src/brain/backends.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { buildAnnotatedReceptorProfile, deliverSensoryFrame, encodeSensoryFrame } from '../src/mapping/sensory.ts';

if (!process.argv[2]) throw new Error('Expected output JSON path');
const path = resolve(process.argv[2]), started = performance.now(), durationTicks = 500;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const graphBytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
const graphHash = hash(graphBytes), annotationHash = hash(annotationBytes);
assert.equal(graphHash, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
assert.equal(annotationHash, '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37');
const graph = decodeGraph(graphBytes.buffer.slice(graphBytes.byteOffset, graphBytes.byteOffset + graphBytes.byteLength));
const annotations = JSON.parse(annotationBytes.toString('utf8'));
const sensory = buildAnnotatedReceptorProfile(annotations, graph), motor = buildScientificMotorProfile(annotations, graph);
const nativeSensory = buildAnnotatedReceptorProfile(annotations, graph, { aversiveRecruitment: false });
const indexById = new Map(sensory.graphRootIds.map((id, index) => [id, index]));
const motorIndices = motor.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
const proxyIndices = sensory.features.noxious.map(cell => indexById.get(cell.id));
const brain = new ScientificBackend(graph, { motorGroups: motor.motorGroups });
const report = { schema: 1, assay: 'Isolated full SCIENTIFIC fixed reverse motor proxy v2',
  startedUtc: new Date().toISOString(), completedUtc: null, status: 'running',
  graphHash, annotationHash, neurons: graph.header.neuronCount, directedPairs: graph.header.edgeCount,
  policy: motor.policy, label: motor.label, motorCells: motor.motors,
  assumptions: motor.assumptions, durationTicks, tickMs: 1,
  interpretation: 'Direct physical-feature input control, not a world navigation or biological escape assay. Experimental mechanosensory-max-v1 sensory recruitment co-stimulates existing source nonauditory mechanosensory afferents from per-side max(noxious,alarm,warmth,cooling), alongside native subtype currents. Native-only and proxy removal controls expose the missing native alarm/heat motor response. Every output is decoded from actual source motor spikes with a fixed global reverse polarity for every stimulus, including food; no stimulus-dependent motor decoder, graph edge, fitted weight, fake motor or spontaneous drive is introduced.',
  aversiveRecruitment: sensory.aversiveRecruitment,
  featureCounts: Object.fromEntries(Object.entries(sensory.features).map(([key, cells]) => [key, cells.length])), trials: [] };
await mkdir(dirname(path), { recursive: true });
const save = async () => { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(path, JSON.stringify(report, null, 2) + '\n'); };
await save();
await brain.initialize({ seed: 20261021, tickMs: 1 });
try {
  for (const feature of ['alarmOdor', 'warmth', 'noxious']) for (const side of ['left', 'right']) {
    const receptors = sensory.features[feature], receptorIndices = receptors.map(cell => indexById.get(cell.id));
    assert.ok(receptorIndices.length > 0, `${feature} input proxy must be mapped`);
    for (const condition of ['active', 'native-only', 'proxy-receptors-silenced', 'absent', 'feature-receptors-silenced', 'all-motor-silenced']) {
      await brain.resetToBaseline();
      const auditBefore = brain.auditWeights(), firstTick = brain.describeDiagnostics(0).tick;
      const trialProfile = condition === 'native-only' ? nativeSensory : sensory;
      const frame = { tick: firstTick, levels: {}, features: condition === 'absent' ? {} : { [feature]: { left: side === 'left' ? .8 : 0, right: side === 'right' ? .8 : 0 } } };
      const stimulus = encodeSensoryFrame(trialProfile, frame);
      const silenced = condition === 'feature-receptors-silenced' ? stimulus.currents.map(current => indexById.get(current.receptorId))
        : condition === 'proxy-receptors-silenced' ? proxyIndices : condition === 'all-motor-silenced' ? motorIndices : [];
      for (const index of silenced) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: durationTicks });
      await deliverSensoryFrame(brain, trialProfile, frame);
      let totalSpikes = 0, meanForward = 0, meanYaw = 0, minForward = 0, peakYaw = 0, firstMotorTick = null;
      for (let tick = 0; tick < durationTicks; tick++) {
        const result = await brain.step(1);
        assert.deepEqual(result.motors, await brain.readMotor());
        totalSpikes += result.spikes; meanForward += result.motors.forward; meanYaw += result.motors.yaw;
        minForward = Math.min(minForward, result.motors.forward); peakYaw = Math.max(peakYaw, Math.abs(result.motors.yaw));
        if (firstMotorTick === null && Object.values(result.motors).some(value => value !== 0)) firstMotorTick = tick + 1;
      }
      const counts = brain.readSpikeCounts().counts, auditAfter = brain.auditWeights();
      assert.deepEqual(auditAfter, auditBefore); assert.equal(auditAfter.changedSynapses, 0);
      const sum = indices => indices.reduce((total, index) => total + counts[index], 0);
      const row = { feature, side, condition, firstTick, lastTick: firstTick + durationTicks,
        receptorCount: receptorIndices.length, recruitedSourceReceptorCount: proxyIndices.length,
        receptorSpikes: sum(receptorIndices), proxyReceptorSpikes: sum(proxyIndices), motorSpikes: sum(motorIndices),
        totalSpikes, minForward, meanForward: meanForward / durationTicks, peakYaw, meanYaw: meanYaw / durationTicks, firstMotorTick,
        motorChannelSpikes: motor.motorGroups.map(group => ({ channel: group.channel,
          positive: group.positive.map(index => ({ id: brain.neuronIdAt(index), spikes: counts[index] })),
          negative: group.negative.map(index => ({ id: brain.neuronIdAt(index), spikes: counts[index] })) })), weightAudit: auditAfter };
      if (condition === 'absent' || condition === 'feature-receptors-silenced') {
        assert.equal(row.receptorSpikes, 0); assert.equal(row.motorSpikes, 0); assert.equal(row.minForward, 0); assert.equal(row.peakYaw, 0);
      }
      if (condition === 'all-motor-silenced') { assert.equal(row.motorSpikes, 0); assert.equal(row.minForward, 0); assert.equal(row.peakYaw, 0); }
      if ((condition === 'native-only' && feature !== 'noxious') || condition === 'proxy-receptors-silenced') {
        assert.equal(row.motorSpikes, 0); assert.equal(row.minForward, 0); assert.equal(row.peakYaw, 0);
      }
      report.trials.push(row); await save();
      console.log(JSON.stringify({ feature, side, condition, receptorSpikes: row.receptorSpikes, motorSpikes: row.motorSpikes, minForward, peakYaw }));
    }
  }
  report.status = 'completed'; report.completedUtc = new Date().toISOString();
} catch (error) { report.status = 'failed'; report.error = { message: error.message }; throw error; }
finally { await brain.dispose(); await save(); }
