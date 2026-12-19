/** Bounded full-graph sensitivity experiment, not a steering controller.
 * node --experimental-strip-types scripts/scientific-chemotaxis-sweep.mjs <output.json>
 * No scientific parameter or motor-map change is installed by this script.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { SHIU_PARAMETERS } from '../src/brain/lif.ts';
import { PINNED_FULL_GRAPH_HASH, PINNED_ANNOTATION_HASH } from '../src/runtime/local-assets.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { buildAnnotatedReceptorProfile, deliverSensoryFrame } from '../src/mapping/sensory.ts';

const destination = process.argv[2];
if (!destination) throw new Error('Expected output JSON path');
const outputPath = resolve(destination), began = performance.now();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const SETTINGS = Object.freeze({ seed: 20261021, tickMs: 1, stimulusTicks: 250, analysisStartTick: 150,
  maxCurrentNA: 1, globalWeightScales: [.5, .7, 1, 1.3, 1.5, 2], thresholdMV: -45,
  zeroYawTolerance: 1e-6, perStimulusWallLimitSeconds: 30 });
const STIMULI = Object.freeze([
  { name: 'zero', left: 0, right: 0 },
  { name: 'symmetric', left: .5, right: .5 },
  { name: 'left-dominant', left: .8, right: .2 },
  { name: 'right-dominant', left: .2, right: .8 },
  { name: 'left-only', left: .8, right: 0 },
  { name: 'right-only', left: 0, right: .8 },
]);
const report = { schema: 1, experiment: 'Full scientific bilateral olfactory global-weight sensitivity sweep v1',
  status: 'running', exploratory: true, startedUtc: new Date().toISOString(), completedUtc: null,
  nodeVersion: process.version, settings: SETTINGS, stimuli: STIMULI, sourceHashes: {}, graph: null,
  inputInventory: null, motorMap: null, responses: [], comparisons: [], summary: null,
  interpretation: 'Open-loop neural sensitivity only. A proxy yaw contrast is neither a calibrated motor function nor evidence of physical chemotaxis or foraging.',
  experimentalBoundary: {
    parameters: 'Only the global weightMVPerSite parameter changes between fresh backend instances: 0.275 mV times the declared scale. Source root IDs, every synapse count/directed pair, source signs, motor assignments and all other LIF parameters are fixed. There is no per-edge fitting or persistent installation.',
    inputs: 'Only existing annotation-defined olfactory afferents receive direct held receptor currents via the shared encoder. Source left/right labels are preserved; center/unknown sides receive the existing bilateral mean. No mechanosensory, visual, gustatory or background current is supplied.',
    output: 'Every 1 ms actual LIF result/readMotor sample is retained. Actual cumulative motor-cell spikes and fixed yaw-group opponent spike totals are reported. No body, goal, odor-gradient controller, motor override, descending substitution, added edge, learned weight or plasticity is involved.',
    threshold: 'Threshold remains -45 mV: the source model describes changing global weight as broadly equivalent to changing rest-to-threshold distance; no independent empirical threshold calibration is available here.',
  },
  predefinedCriterion: {
    coordinate: 'Existing body local +X is forward and -Z is left. Positive physical yaw rotates forward toward -Z, so a left-dominant attractive-cue hypothesis predicts positive yaw and its mirror negative yaw. This tests the pre-existing engineering proxy; it does not assign anatomical meaning to its cells.',
    opponent: 'Over the last 100 ms, both mirrored dominant stimuli and both unilateral stimuli must have nonzero yaw with the declared attractive signs. A difference between two same-sign outputs is recorded as contrast, not counted as successful opponent steering.',
    limits: 'Uniform activation of all olfactory afferents has no measured food-odor selectivity or valence. The graph is one female brain; source annotations lack body-effector calibration. These prevent interpreting a favorable open-loop point as validated sugar seeking.',
  },
  primarySources: [
    { citation: 'Shiu et al. (2024), A Drosophila computational brain model reveals sensorimotor processing, Nature 634:210-219',
      url: 'https://www.nature.com/articles/s41586-024-07763-9', doi: '10.1038/s41586-024-07763-9',
      supports: 'The global synaptic scale is a free model parameter, selected using a feeding-circuit benchmark. The authors tested plus/minus 30 percent sensitivity. Their feeding/grooming validation does not establish an arbitrary body motor proxy or odor navigation.',
      applicability: 'The .7 and 1.3 scales follow the published sensitivity interval. Wider .5/1.5/2 values are explicitly engineering exploration. This script holds receptor currents fixed, whereas the paper compensated sensory firing in its robustness comparison.' },
    { citation: 'Shiu et al. author repository model.py', url: 'https://raw.githubusercontent.com/philshiu/Drosophila_brain_model/main/model.py',
      supports: 'Author code declares w_syn=.275 mV, threshold -45 mV and per-connection connectivity times the global weight. Its Poisson stimulation differs from Brainfly held current; this sweep is not a direct paper replication.' },
    { citation: 'Gaudry et al. (2013), Asymmetric neurotransmitter release enables rapid odour lateralization in Drosophila, Nature 493:424-428',
      url: 'https://wilson.hms.harvard.edu/sites/g/files/omnuum8421/files/wilson-lab/files/gaudrywilson2013.pdf', doi: '10.1038/nature11747',
      supports: 'Experiments demonstrate bilateral odor discrimination and asymmetric ipsilateral versus contralateral ORN transmission. This motivates mirrored afferent tests but does not justify imposing a steering rule or a universal side-specific weight multiplier.' },
    { citation: 'Tobin, Wilson and Lee (2017), Wiring variations that enable and constrain neural computation in a sensory microcircuit, eLife 6:e24838',
      url: 'https://elifesciences.org/articles/24838', doi: '10.7554/eLife.24838',
      supports: 'EM/physiology-constrained models of DM6 show greater ipsilateral ORN-to-PN synapse counts and connection-strength asymmetry. Synapse number is informative but does not determine every physiological weight or whole-body effector function.' },
  ],
};
for (const file of ['scripts/scientific-chemotaxis-sweep.mjs', 'src/brain/backends.ts', 'src/brain/graph.ts', 'src/brain/lif.ts', 'src/mapping/motor.ts', 'src/mapping/sensory.ts', 'src/runtime/local-assets.ts']) {
  report.sourceHashes[file] = sha256(await readFile(new URL(`../${file}`, import.meta.url)));
}
await mkdir(dirname(outputPath), { recursive: true });
async function save() { report.wallSeconds = (performance.now() - began) / 1000; await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n'); }
await save();

function graphArraysHash(graph) {
  const hash = createHash('sha256');
  for (const array of [graph.neuronIds, graph.rowOffsets, graph.targets, graph.synapseCounts, graph.transmitter, graph.roles]) hash.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  return hash.digest('hex');
}
function sum(counts, indices) { return indices.reduce((total, index) => total + counts[index], 0); }
function sideCounts(cells) { return Object.fromEntries(['left', 'right', 'center', 'unknown'].map(side => [side, cells.filter(cell => cell.side === side).length])); }

try {
  let graphBytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
  if (sha256(graphBytes) !== PINNED_FULL_GRAPH_HASH || sha256(annotationBytes) !== PINNED_ANNOTATION_HASH) throw new Error('Pinned scientific graph/annotation SHA-256 mismatch');
  const graph = decodeGraph(graphBytes.buffer.slice(graphBytes.byteOffset, graphBytes.byteOffset + graphBytes.byteLength)); graphBytes = null;
  if (graph.header.neuronCount !== 139255 || graph.header.edgeCount !== 15091983 || graph.header.synapseSites !== 54492922) throw new Error('Unexpected full scientific graph inventory');
  const annotations = JSON.parse(annotationBytes.toString('utf8'));
  const sensory = buildAnnotatedReceptorProfile(annotations, graph), motors = buildScientificMotorProfile(annotations, graph);
  const sourceArrayHash = graphArraysHash(graph), indexById = new Map(sensory.graphRootIds.map((id, index) => [id, index]));
  const olfactory = sensory.populations.olfactory, motorIndices = motors.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
  const yaw = motors.motorGroups.find(group => group.channel === 'yaw');
  if (!yaw || motorIndices.length !== 106 || olfactory.length !== 2281) throw new Error('Unexpected receptor/motor inventory');
  const roleIndices = Object.fromEntries([0, 1, 2, 3].map(role => [role, []]));
  for (let index = 0; index < graph.header.neuronCount; index++) roleIndices[graph.roles[index]].push(index);
  report.graph = { release: graph.header.release, scope: graph.header.scope, neuronCount: graph.header.neuronCount,
    directedPairs: graph.header.edgeCount, synapseSites: graph.header.synapseSites,
    graphSha256: PINNED_FULL_GRAPH_HASH, annotationSha256: PINNED_ANNOTATION_HASH, sourceArraysSha256: sourceArrayHash,
    signAssumptions: 'ACh positive, GABA/glutamate negative; unknown/DA/OA/serotonin fast action zero. Uniform transmitter-to-sign and efficacy are assumptions. Every source neuron remains simulated; changing the positive global scale preserves every sign.',
    roleCounts: Object.fromEntries(Object.entries(roleIndices).map(([role, indices]) => [role, indices.length])) };
  report.inputInventory = { olfactoryCount: olfactory.length, bySourceSide: sideCounts(olfactory),
    cells: olfactory.map(cell => ({ id: cell.id, side: cell.side, sourceSide: cell.sourceSide, cellType: cell.cellType })) };
  report.motorMap = { policy: motors.policy, label: motors.label, bySourceSide: sideCounts(motors.motors),
    cells: motors.motors, yawSourceIds: motors.channelIds.yaw };
  await save();

  for (const scale of SETTINGS.globalWeightScales) {
    const parameters = { ...SHIU_PARAMETERS, weightMVPerSite: SHIU_PARAMETERS.weightMVPerSite * scale };
    const backend = new ScientificBackend(graph, { parameters, motorGroups: motors.motorGroups });
    await backend.initialize({ seed: SETTINGS.seed, tickMs: SETTINGS.tickMs });
    try {
      const parameterBaseline = backend.auditWeights();
      for (const stimulus of STIMULI) {
        const started = performance.now(); await backend.resetToBaseline();
        const firstTick = backend.describeDiagnostics(0).tick;
        const delivered = await deliverSensoryFrame(backend, sensory, { tick: firstTick,
          levels: { olfactory: { left: stimulus.left, right: stimulus.right } } }, { maxCurrentNA: SETTINGS.maxCurrentNA });
        const frames = []; let totalSpikes = 0, yawIntegralNormalizedSeconds = 0, lastWindowYaw = 0, completedTicks = 0;
        for (let tick = 0; tick < SETTINGS.stimulusTicks; tick++) {
          const result = await backend.step(1), output = await backend.readMotor();
          if (result.firstTick !== firstTick + tick || result.lastTick !== firstTick + tick + 1) throw new Error('Scientific local neural tick mismatch');
          if (JSON.stringify(result.motors) !== JSON.stringify(output)) throw new Error('Actual readMotor differs from LIF frame');
          frames.push({ elapsedMs: tick + 1, spikes: result.spikes, motors: output });
          totalSpikes += result.spikes; completedTicks++;
          yawIntegralNormalizedSeconds += output.yaw * SETTINGS.tickMs / 1000;
          if (tick >= SETTINGS.analysisStartTick) lastWindowYaw += output.yaw;
          if (tick % 25 === 24) { await yieldTurn(); if ((performance.now() - started) / 1000 > SETTINGS.perStimulusWallLimitSeconds) break; }
        }
        const snapshot = backend.readSpikeCounts(), counts = snapshot.counts, audit = backend.auditWeights();
        if (JSON.stringify(audit) !== JSON.stringify(parameterBaseline)) throw new Error('Working/baseline weights changed within a fixed-parameter stimulus');
        if (counts.reduce((total, value) => total + value, 0) !== totalSpikes) throw new Error('Whole-neuron counts differ from exact frame spikes');
        const motorSpikesBySourceId = motors.motors.map(cell => ({ ...cell, spikes: counts[indexById.get(cell.id)] }));
        const analysisTicks = Math.max(0, completedTicks - SETTINGS.analysisStartTick);
        const row = { scale, weightMVPerSite: parameters.weightMVPerSite, thresholdMV: parameters.thresholdMV,
          stimulus, firstTick, lastTick: snapshot.tick, completedTicks, requestedTicks: SETTINGS.stimulusTicks,
          complete: completedTicks === SETTINGS.stimulusTicks, directReceptorCurrentCount: delivered.currents.length,
          directReceptorTotalCurrentNA: delivered.currents.reduce((total, current) => total + current.currentNA, 0),
          totalSpikes, roleSpikes: Object.fromEntries(Object.entries(roleIndices).map(([role, indices]) => [role, sum(counts, indices)])),
          olfactorySpikesBySourceSide: Object.fromEntries(['left', 'right', 'center', 'unknown'].map(side => [side,
            olfactory.filter(cell => cell.side === side).reduce((total, cell) => total + counts[indexById.get(cell.id)], 0)])),
          motorSpikes: sum(counts, motorIndices), motorSpikesBySourceId,
          motorChannelSpikes: Object.fromEntries(motors.motorGroups.map(group => [group.channel,
            { positive: sum(counts, group.positive), negative: sum(counts, group.negative) }])),
          yawOpponentMotorSpikes: { positiveSourceLeft: sum(counts, yaw.positive), negativeSourceRight: sum(counts, yaw.negative) },
          finalMotors: frames.at(-1)?.motors ?? null, meanLast100MsYaw: analysisTicks ? lastWindowYaw / analysisTicks : null,
          yawIntegralNormalizedSeconds, peakAbsYaw: Math.max(0, ...frames.map(frame => Math.abs(frame.motors.yaw))),
          weightAudit: audit, wallSeconds: (performance.now() - started) / 1000, frames };
        if (stimulus.name === 'zero' && (totalSpikes !== 0 || frames.some(frame => Object.values(frame.motors).some(value => value !== 0)))) throw new Error('Zero-input baseline has active neural/motor output');
        report.responses.push(row); await save();
      }
      const rows = report.responses.filter(row => row.scale === scale), named = Object.fromEntries(rows.map(row => [row.stimulus.name, row]));
      const left = named['left-dominant'].meanLast100MsYaw, right = named['right-dominant'].meanLast100MsYaw;
      const leftOnly = named['left-only'].meanLast100MsYaw, rightOnly = named['right-only'].meanLast100MsYaw;
      const comparison = { scale, weightMVPerSite: parameters.weightMVPerSite, complete: rows.every(row => row.complete),
        dominantMeanYaw: { left, right, contrastLeftMinusRight: left - right },
        unilateralMeanYaw: { left: leftOnly, right: rightOnly, contrastLeftMinusRight: leftOnly - rightOnly },
        symmetricMeanYaw: named.symmetric.meanLast100MsYaw,
        attractiveOpponentSigns: rows.every(row => row.complete) && left > SETTINGS.zeroYawTolerance && right < -SETTINGS.zeroYawTolerance
          && leftOnly > SETTINGS.zeroYawTolerance && rightOnly < -SETTINGS.zeroYawTolerance,
        anyYawResponse: rows.some(row => row.peakAbsYaw > SETTINGS.zeroYawTolerance),
        motorSpikesByStimulus: Object.fromEntries(rows.map(row => [row.stimulus.name, row.motorSpikes])) };
      report.comparisons.push(comparison); await save(); console.log(JSON.stringify(comparison));
    } finally { await backend.dispose(); }
  }
  if (graphArraysHash(graph) !== sourceArrayHash) throw new Error('Source graph arrays changed during sweep');
  report.sourceGraphUnchanged = true;
  report.summary = { fullGraphConditions: report.responses.length, completedConditions: report.responses.filter(row => row.complete).length,
    testedScales: SETTINGS.globalWeightScales, scalesWithAnyYawResponse: report.comparisons.filter(row => row.anyYawResponse).map(row => row.scale),
    scalesWithPredefinedAttractiveOpponentSigns: report.comparisons.filter(row => row.attractiveOpponentSigns).map(row => row.scale),
    parameterInstalled: false, scientificChemotaxisEstablished: false,
    conclusion: report.comparisons.some(row => row.attractiveOpponentSigns)
      ? 'An open-loop proxy opponent response is a hypothesis for independent physical-world testing. No global physiological calibration or chemotaxis is established, and no parameter is installed.'
      : 'The bounded global scale sweep did not satisfy the predeclared attractive opponent-yaw test with the unchanged source motor proxy. No scientific tuning is supported for installation; afferent selectivity/valence and effector mapping remain open.' };
  report.status = 'completed'; report.completedUtc = new Date().toISOString(); await save();
  console.log(JSON.stringify({ outputPath, wallSeconds: report.wallSeconds, summary: report.summary }));
} catch (error) { report.status = 'failed'; report.error = error instanceof Error ? error.message : String(error); await save(); throw error; }
