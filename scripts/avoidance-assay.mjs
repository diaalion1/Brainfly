/** Bounded, paired physical Phase 4.2 screen; never an avoidance controller.
 * node --experimental-strip-types scripts/avoidance-assay.mjs output.json [--scientific]
 * Negative behavioral results are recorded successfully. Causal-integrity failures throw.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { decodeGraph } from '../src/brain/graph.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { buildSandboxGraph, sandboxMotorGroups } from '../src/brain/sandbox.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, deliverSensoryFrame, encodeSensoryFrame } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { WorldSensorEnvironment, bodyLocalToWorld } from '../src/mapping/world-sensors.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

if (!process.argv[2]) throw new Error('Expected output JSON path');
const outputPath = resolve(process.argv[2]), scientificEnabled = process.argv.includes('--scientific'), started = performance.now();
const SETTINGS = Object.freeze({ seed: 20261021, tickMs: 1, heldTicks: 20, sandboxTicks: 1000, scientificTicks: 500,
  worldCommitSeconds: .001, bodySettleSeconds: .5, fieldPrewarmSeconds: 10, fieldPrewarmStepSeconds: .02,
  alarmEmissionPerSecond: 1, temperatureDeltaC: 35, temperatureRadiusM: .002,
  sourceForwardM: .0011, sourceLateralM: .001, sourceHeightM: .0007, damageForceN: 8e-5 });
const CONDITIONS = ['hazard-present', 'hazard-absent', 'feature-receptors-silenced', 'all-motor-silenced'];
const HAZARDS = Object.freeze({ alarm: 'alarmOdor', heat: 'warmth', crush: 'noxious' });
const WIND = Object.freeze({ x: 0, y: 0, z: 0 });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const bilateral = value => typeof value === 'number' ? { left: value, right: value } : value ?? { left: 0, right: 0 };
const selectedSpikes = (counts, indices) => indices.reduce((sum, index) => sum + counts[index], 0);
const report = { schema: 1, assay: 'Brainfly bounded physical avoidance/escape screen v1', status: 'running',
  startedUtc: new Date().toISOString(), completedUtc: null, nodeVersion: process.version,
  settings: SETTINGS, conditions: CONDITIONS, scientificPhysicalTrialsEnabled: scientificEnabled, sourceHashes: {},
  scientificPreflight: null, graphs: [], trials: [], pairedResults: [], summary: null,
  interpretation: 'Engineering causal screen. No predator, crowd cascade, calibrated chemical tuning, full Phase 4.2 completion or biological validation is established.',
  causalPolicy: {
    preparation: 'An actual point alarm source is transported/diffused for 10 s; heat uses a compact local physical temperature field. Crush is an actual named-wing damage event. No deposited test parcel, manufactured receptor current, motor stimulation, reward, plasticity or goal-dependent force is supplied.',
    neural: 'Current physical levels AND selective features are sampled every 20 ms at the receiving backend-local tick. Each neural step(1) is followed by readMotor equality verification, then exactly 1 ms world and scent commitment using only that returned motor frame.',
    pairing: 'Each hazard/side uses identical source, body, seed and physical parameters across four conditions. Hazard-absent omits source/damage. Silencing controls retain the same external hazard; real body damage affects passive health in every crush-present control.',
    controls: 'Feature receptor and all actual motor-cell silencing are perturb(kind=silence,value=1) experimental removals. Motor removal must retain zero genuine motor spikes and zero output. Working/baseline hashes must match before and after each trial.',
    scientific: 'Pinned source graph/weights remain unchanged. Explicit mechanosensory-max-v1 input recruitment and fixed global reverse motor proxy are engineering assumptions, not identified nociceptor anatomy or biological avoidance. Optional scientific trials test causal wiring, not tuned behavior.',
  },
  predefinedCriterion: {
    exposure: 'At least one hazard feature is positive at a physical sample and actual matching receptor spikes occur.',
    chemicalThermalCandidate: 'Hazard-present ends farther from the fixed hazard source than both hazard-absent and feature-receptor-silenced, and increases source distance by at least 0.1 mm. This is an exploratory distance criterion, not calibrated physiology or statistical inference.',
    crush: 'Damage is attached to the fly and persists; the damage API resolves a named part but no world-space injury point, so crush source distances are unavailable. An escape effector response plus receptor/motor removals is a causal wiring check, not proof of escaping a crushing object.',
  },
};
for (const file of ['scripts/avoidance-assay.mjs', 'src/brain/backends.ts', 'src/brain/sandbox.ts', 'src/mapping/sensory.ts', 'src/mapping/motor.ts', 'src/mapping/world-sensors.ts', 'src/world/physics.ts', 'src/world/scent.ts']) report.sourceHashes[file] = sha256(await readFile(new URL(`../${file}`, import.meta.url)));
await mkdir(dirname(outputPath), { recursive: true });
async function save() { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n'); }
await save();

function physicalSetup(mode, hazard, side, condition) {
  const world = new WorldPhysics(), environment = new WorldSensorEnvironment(), field = new ParticleScentField({ seed: SETTINGS.seed });
  world.spawn({ id: 'fly', sex: 'female', birthMode: mode, structureSeed: SETTINGS.seed, position: { x: 0, y: .00061, z: 0 } });
  for (let tick = 0; tick < SETTINGS.bodySettleSeconds * 1000; tick++) world.step(.001, {});
  const source = { x: SETTINGS.sourceForwardM, y: SETTINGS.sourceHeightM, z: (side === 'left' ? -1 : 1) * SETTINGS.sourceLateralM };
  const enabled = condition !== 'hazard-absent';
  if (hazard === 'alarm') {
    field.emit({ id: 'alarm-source', chemical: 'alarm', position: source, emissionPerSecond: enabled ? SETTINGS.alarmEmissionPerSecond : 0 });
    for (let tick = 0; tick < SETTINGS.fieldPrewarmSeconds / SETTINGS.fieldPrewarmStepSeconds; tick++) field.step(SETTINGS.fieldPrewarmStepSeconds, WIND);
  }
  if (hazard === 'heat') environment.setTemperature({ id: 'heat-source', position: source, radius: SETTINGS.temperatureRadiusM, delta: enabled ? SETTINGS.temperatureDeltaC : 0 });
  if (hazard === 'crush' && enabled) world.damage('fly', side === 'left' ? 'wingLeft' : 'wingRight', SETTINGS.damageForceN);
  return { world, environment, field, source };
}

async function trial(mode, hazard, side, condition, brain, sensory, motorIndices) {
  const at = performance.now(), ticks = mode === 'SANDBOX' ? SETTINGS.sandboxTicks : SETTINGS.scientificTicks;
  await brain.resetToBaseline();
  const feature = HAZARDS[hazard], indexById = new Map(sensory.graphRootIds.map((id, index) => [id, index]));
  const featureIndices = sensory.features[feature].map(cell => indexById.get(cell.id));
  const recruitedIndices = sensory.aversiveRecruitment === 'mechanosensory-max-v1' ? sensory.features.noxious.map(cell => indexById.get(cell.id)) : [];
  const afferentIndices = [...new Set([...featureIndices, ...recruitedIndices])];
  const silence = condition === 'feature-receptors-silenced' ? afferentIndices : condition === 'all-motor-silenced' ? motorIndices : [];
  for (const index of silence) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks });
  const { world, environment, field, source } = physicalSetup(mode, hazard, side, condition), initial = world.bodySnapshot('fly');
  const firstTick = brain.describeDiagnostics(0).tick, initialDistanceM = distance(initial.position, source), auditBefore = brain.auditWeights();
  const peakFeature = { left: 0, right: 0 }, exposureIntegralSeconds = { left: 0, right: 0 };
  let totalSpikes = 0, peakMotorOutput = 0, meanYaw = 0, meanForward = 0, pathLengthM = 0, previous = initial.position;
  const path = [];
  for (let elapsed = 0; elapsed < ticks; elapsed += SETTINGS.heldTicks) {
    const sample = environment.sample(world, field, 'fly'), levels = bilateral(sample.features[feature]), block = Math.min(SETTINGS.heldTicks, ticks - elapsed);
    for (const sensorSide of ['left', 'right']) {
      peakFeature[sensorSide] = Math.max(peakFeature[sensorSide], levels[sensorSide]);
      exposureIntegralSeconds[sensorSide] += levels[sensorSide] * block / 1000;
    }
    await deliverSensoryFrame(brain, sensory, { tick: firstTick + elapsed, levels: sample.levels, features: sample.features });
    let blockYaw = 0, blockForward = 0;
    for (let tick = 0; tick < block; tick++) {
      const result = await brain.step(1), motors = await brain.readMotor();
      if (result.firstTick !== firstTick + elapsed + tick || result.lastTick !== result.firstTick + 1) throw new Error('Destination-local neural tick mismatch');
      if (JSON.stringify(result.motors) !== JSON.stringify(motors)) throw new Error('Acknowledged motor frame differs from readMotor');
      totalSpikes += result.spikes; peakMotorOutput = Math.max(peakMotorOutput, ...Object.values(motors).map(Math.abs));
      blockYaw += motors.yaw; blockForward += motors.forward; meanYaw += motors.yaw; meanForward += motors.forward;
      world.step(SETTINGS.worldCommitSeconds, { fly: motors }); field.step(SETTINGS.worldCommitSeconds, WIND);
      const current = world.bodySnapshot('fly').position; pathLengthM += distance(current, previous); previous = current;
    }
    const state = world.bodySnapshot('fly');
    path.push({ elapsedMs: elapsed + block, localTick: firstTick + elapsed, positionM: state.position,
      quaternion: state.quaternion, featureLevelsHeld: levels, allFeaturesHeld: sample.features,
      temperatureC: sample.observations.temperatureC, noxiousForceN: sample.observations.noxiousForceN,
      noxiousDamage: sample.observations.noxiousDamage, antennaConcentrations: sample.observations.olfactoryConcentrations,
      meanYaw: blockYaw / block, meanForward: blockForward / block, sourceDistanceM: hazard === 'crush' ? null : distance(state.position, source) });
    if (path.length % 10 === 0) await yieldTurn();
  }
  const counts = brain.readSpikeCounts(), final = world.bodySnapshot('fly'), finalSample = environment.sample(world, field, 'fly'), auditAfter = brain.auditWeights();
  if (JSON.stringify(auditBefore) !== JSON.stringify(auditAfter) || auditAfter.changedSynapses !== 0 || auditAfter.baselineHash !== auditAfter.workingHash) throw new Error('Assay mutated baseline or learned weights');
  const direction = bodyLocalToWorld(final, { x: 1, y: 0, z: 0 }), finalDistanceM = distance(final.position, source);
  const row = { mode, hazard, feature, side, condition, seed: SETTINGS.seed, source: hazard === 'crush' ? null : source, injuryAttachedToFly: hazard === 'crush',
    simulatedSeconds: ticks / 1000, firstTick, lastTick: counts.tick, initial, final,
    initialDistanceM: hazard === 'crush' ? null : initialDistanceM, finalDistanceM: hazard === 'crush' ? null : finalDistanceM,
    sourceDistanceChangeM: hazard === 'crush' ? null : finalDistanceM - initialDistanceM, pathLengthM,
    horizontalDisplacementM: Math.hypot(final.position.x - initial.position.x, final.position.z - initial.position.z),
    finalHeadingRad: Math.atan2(-(direction.z - final.position.z), direction.x - final.position.x),
    peakFeature, exposureIntegralSeconds, finalFeature: finalSample.features[feature], totalSpikes,
    featureReceptorSpikes: selectedSpikes(counts.counts, featureIndices),
    recruitedReceptorSpikes: selectedSpikes(counts.counts, recruitedIndices), aversiveRecruitment: sensory.aversiveRecruitment,
    featureSpikesBySourceId: sensory.features[feature].map(cell => ({ id: cell.id, side: cell.side, spikes: counts.counts[indexById.get(cell.id)] })),
    motorSpikes: selectedSpikes(counts.counts, motorIndices), motorSpikesBySourceId: motorIndices.map(index => ({ id: brain.neuronIdAt(index), spikes: counts.counts[index] })),
    silencedCellCount: silence.length, peakMotorOutput, meanYaw: meanYaw / ticks, meanForward: meanForward / ticks,
    exposureReachedReceptors: Math.max(peakFeature.left, peakFeature.right) > 0 && selectedSpikes(counts.counts, featureIndices) > 0,
    weightAudit: auditAfter, fieldStats: field.stats(), path, wallSeconds: (performance.now() - at) / 1000 };
  if (condition === 'feature-receptors-silenced' && row.featureReceptorSpikes !== 0) throw new Error('Feature receptor silencing failed');
  if (condition === 'all-motor-silenced' && (row.motorSpikes !== 0 || peakMotorOutput !== 0)) throw new Error('Actual motor-cell silencing failed');
  return row;
}

try {
  let bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
  const graphHash = sha256(bytes), annotationHash = sha256(annotationBytes);
  if (graphHash !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c' || annotationHash !== '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37') throw new Error('Pinned full scientific source hash mismatch');
  const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); bytes = null;
  const annotations = JSON.parse(annotationBytes.toString('utf8')), scientificSensory = buildAnnotatedReceptorProfile(annotations, graph), scientificMotor = buildScientificMotorProfile(annotations, graph);
  const injured = physicalSetup('SCIENTIFIC', 'crush', 'left', 'hazard-present'), injuredSample = injured.environment.sample(injured.world, injured.field, 'fly');
  const crushInput = encodeSensoryFrame(scientificSensory, { tick: 0, levels: injuredSample.levels, features: injuredSample.features });
  if (crushInput.currents.length === 0) throw new Error('Physical injury failed to reach the scientific sensory proxy');
  report.scientificPreflight = { graphAssetSha256: graphHash, annotationAssetSha256: annotationHash,
    neuronCount: graph.header.neuronCount, directedPairs: graph.header.edgeCount,
    featureCounts: Object.fromEntries(Object.entries(scientificSensory.features).map(([feature, cells]) => [feature, cells.length])),
    physicalCrushFeature: injuredSample.features.noxious, crushProxyCurrents: crushInput.currents.length, aversiveRecruitment: scientificSensory.aversiveRecruitment,
    scope: scientificEnabled ? 'Full graph physical alarm/heat/crush proxy wiring trials below.' : 'Pinned full graph/profile validation only. No scientific dynamics or behavior is claimed by this preflight.' };
  await save();
  for (const mode of scientificEnabled ? ['SANDBOX', 'SCIENTIFIC'] : ['SANDBOX']) {
    const sensory = mode === 'SANDBOX' ? buildSandboxReceptorProfile() : scientificSensory;
    const motorGroups = mode === 'SANDBOX' ? sandboxMotorGroups() : scientificMotor.motorGroups;
    const motorIndices = motorGroups.flatMap(group => [...group.positive, ...group.negative]);
    const sourceGraph = mode === 'SANDBOX' ? buildSandboxGraph(SETTINGS.seed) : graph;
    report.graphs.push({ mode, scope: sourceGraph.header.scope, neurons: sourceGraph.header.neuronCount,
      directedPairs: sourceGraph.header.edgeCount, synapseSites: sourceGraph.header.synapseSites,
      motorCellCount: motorIndices.length, motorGroups, scientificGraphUnmodified: mode === 'SCIENTIFIC' ? graphHash : null });
    const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph, { motorGroups });
    await brain.initialize({ seed: SETTINGS.seed, tickMs: 1 });
    try {
      for (const hazard of ['alarm', 'heat', 'crush']) for (const side of ['left', 'right']) {
        const rows = [];
        for (const condition of CONDITIONS) {
          const row = await trial(mode, hazard, side, condition, brain, sensory, motorIndices); rows.push(row); report.trials.push(row); await save();
        }
        const [active, absent, receptorRemoval, motorRemoval] = rows;
        const paired = { mode, hazard, side, exposureReachedReceptors: active.exposureReachedReceptors,
          actualMotorRemovalPassed: motorRemoval.motorSpikes === 0 && motorRemoval.peakMotorOutput === 0,
          receptorRemovalSpikes: receptorRemoval.featureReceptorSpikes,
          activeDistanceIncreaseMm: hazard === 'crush' ? null : active.sourceDistanceChangeM * 1000,
          distanceAdvantageOverAbsentMm: hazard === 'crush' ? null : (active.finalDistanceM - absent.finalDistanceM) * 1000,
          distanceAdvantageOverReceptorRemovalMm: hazard === 'crush' ? null : (active.finalDistanceM - receptorRemoval.finalDistanceM) * 1000,
          activeMotorSpikes: active.motorSpikes, activeMeanYaw: active.meanYaw, activeMeanForward: active.meanForward,
          exploratoryDistanceCandidate: hazard === 'crush' ? null : active.exposureReachedReceptors && active.sourceDistanceChangeM >= .0001 && active.finalDistanceM > absent.finalDistanceM && active.finalDistanceM > receptorRemoval.finalDistanceM };
        report.pairedResults.push(paired); await save(); console.log(JSON.stringify(paired));
      }
    } finally { await brain.dispose(); }
  }
  report.summary = Object.fromEntries(['SANDBOX', 'SCIENTIFIC'].map(mode => {
    const rows = report.pairedResults.filter(row => row.mode === mode);
    return [mode, { pairedHazardSides: rows.length, trials: report.trials.filter(row => row.mode === mode).length,
      exposuresReachedReceptors: rows.filter(row => row.exposureReachedReceptors).length,
      exploratoryChemicalThermalDistanceCandidates: rows.filter(row => row.exploratoryDistanceCandidate === true).length,
      allMotorRemovalControlsPassed: rows.length ? rows.every(row => row.actualMotorRemovalPassed) : null,
      conclusion: rows.length ? 'Bounded causal wiring and exploratory distance screen; user-authorized proxies are disclosed. Inspect controls before closing revised Phase 4.2. Predator/crowd and broader calibration remain separately tracked.' : 'Not run; pinned profile preflight alone does not establish scientific avoidance.' }];
  }));
  report.status = 'completed'; report.completedUtc = new Date().toISOString(); await save();
  console.log(JSON.stringify({ outputPath, wallSeconds: report.wallSeconds, summary: report.summary }));
} catch (error) { report.status = 'failed'; report.error = { code: error.code ?? null, message: error.message }; await save(); throw error; }
