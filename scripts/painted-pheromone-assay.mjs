/** Physical painted-neighbor assay. No recipient movement or steering rules.
 * node --experimental-strip-types scripts/painted-pheromone-assay.mjs <report.json> [--sandbox-only] [--first-seed]
 * Behavioral failures are recorded honestly and do not cause a process failure.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { decodeGraph } from '../src/brain/graph.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { buildSandboxGraph, sandboxMotorGroups } from '../src/brain/sandbox.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, deliverSensoryFrame } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

export const PAINTED_ASSAY_SETTINGS = Object.freeze({ tickMs: 1, heldTicks: 20, worldCommitSeconds: .001,
  trialSeconds: 2, fieldPrewarmSeconds: 30, fieldPrewarmStepSeconds: .02, bodySettleSeconds: .5,
  donorDistanceM: .003, donorHeightM: .00061, emissionArbitraryMassPerSecond: 1,
  requiredPairedDistanceAdvantageM: .0001, sandboxSeeds: [20261021, 20261022, 20261023], scientificSeeds: [20261021],
});
export const PAINTED_CONDITIONS = Object.freeze(['painted', 'unpainted', 'recipient-input-silenced', 'recipient-motor-silenced']);
export const PAINTED_BEARINGS = Object.freeze([{ name: 'front-left', angle: -Math.PI / 4 }, { name: 'front-right', angle: Math.PI / 4 }]);
const ZERO_WIND = Object.freeze({ x: 0, y: 0, z: 0 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const maximum = level => typeof level === 'number' ? level : Math.max(level?.left ?? 0, level?.right ?? 0);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function facingDonor(recipient, donor) {
  const q = recipient.quaternion, dx = donor.position.x - recipient.position.x, dz = donor.position.z - recipient.position.z;
  return ((1 - 2 * (q.y * q.y + q.z * q.z)) * dx + 2 * (q.x * q.z - q.w * q.y) * dz) / Math.max(1e-20, Math.hypot(dx, dz));
}

/** Backend and profile are independent for the recipient; donor has zero actuators. */
export async function runPaintedCase({ mode, seed, bearing, chemical, condition, backend, sensory, motorGroups }) {
  if (!['alarm', 'aggregation'].includes(chemical) || !PAINTED_CONDITIONS.includes(condition)) throw new Error('Unknown painted assay condition');
  const settings = PAINTED_ASSAY_SETTINGS, ticks = Math.round(settings.trialSeconds * 1000), at = performance.now();
  const feature = chemical === 'alarm' ? 'alarmOdor' : 'foodOdor';
  const world = new WorldPhysics(), environment = new WorldSensorEnvironment();
  world.spawn({ id: 'recipient', sex: 'female', birthMode: mode, position: { x: 0, y: .00061, z: 0 }, structureSeed: seed });
  world.spawn({ id: 'donor', sex: 'female', birthMode: mode,
    position: { x: Math.cos(bearing.angle) * settings.donorDistanceM, y: settings.donorHeightM, z: Math.sin(bearing.angle) * settings.donorDistanceM }, structureSeed: seed });
  for (let tick = 0; tick < settings.bodySettleSeconds / .02; tick++) world.step(.02, { donor: ZERO_MOTORS, recipient: ZERO_MOTORS });
  const scent = new ParticleScentField({ seed });
  if (condition !== 'unpainted') scent.paint('donor', chemical, settings.emissionArbitraryMassPerSecond);
  for (let tick = 0; tick < settings.fieldPrewarmSeconds / settings.fieldPrewarmStepSeconds; tick++) {
    scent.updateFlyPosition('donor', world.bodySnapshot('donor').position);
    scent.step(settings.fieldPrewarmStepSeconds, ZERO_WIND);
  }
  await backend.resetToBaseline();
  const firstTick = backend.describeDiagnostics(0).tick, indexById = new Map(sensory.graphRootIds.map((id, index) => [id, index]));
  const motorIndices = [...new Set(motorGroups.flatMap(group => [...group.positive, ...group.negative]))];
  const recruitedCells = chemical === 'alarm' && sensory.aversiveRecruitment === 'mechanosensory-max-v1' ? sensory.features.noxious : [];
  const inputCells = [...sensory.features[feature], ...recruitedCells];
  const silenced = condition === 'recipient-input-silenced' ? inputCells.map(cell => indexById.get(cell.id)) : condition === 'recipient-motor-silenced' ? motorIndices : [];
  for (const index of silenced) await backend.perturb({ kind: 'silence', id: backend.neuronIdAt(index), value: 1, ticks });
  const initialRecipient = world.bodySnapshot('recipient'), initialDonor = world.bodySnapshot('donor');
  const initialSample = environment.sample(world, scent, 'recipient');
  const initialDistanceM = distance(initialRecipient.position, initialDonor.position);
  let minimumDistanceM = initialDistanceM, maximumDistanceM = initialDistanceM, donorMaximumDisplacementM = 0;
  let peakMotorOutput = 0, peakRelevantFeature = 0, recipientDonorContacts = 0, totalSpikes = 0;
  const motorIntegralSeconds = Object.fromEntries(Object.keys(ZERO_MOTORS).map(channel => [channel, 0]));
  const motorAbsoluteIntegralSeconds = { ...motorIntegralSeconds }, path = [];
  for (let elapsedTicks = 0; elapsedTicks < ticks; elapsedTicks += settings.heldTicks) {
    const sample = environment.sample(world, scent, 'recipient'), localTick = firstTick + elapsedTicks;
    peakRelevantFeature = Math.max(peakRelevantFeature, maximum(sample.features[feature]));
    await deliverSensoryFrame(backend, sensory, { tick: localTick, levels: sample.levels, features: sample.features });
    const frames = [];
    for (let microtick = 0; microtick < settings.heldTicks; microtick++) {
      const result = await backend.step(1), motors = await backend.readMotor();
      if (result.firstTick !== localTick + microtick || result.lastTick !== localTick + microtick + 1) throw new Error('Neural tick mismatch');
      if (JSON.stringify(motors) !== JSON.stringify(result.motors)) throw new Error('ReadMotor and acknowledgement mismatch');
      frames.push(motors); totalSpikes += result.spikes;
      peakMotorOutput = Math.max(peakMotorOutput, ...Object.values(motors).map(Math.abs));
      for (const [channel, value] of Object.entries(motors)) {
        motorIntegralSeconds[channel] += value * settings.worldCommitSeconds;
        motorAbsoluteIntegralSeconds[channel] += Math.abs(value) * settings.worldCommitSeconds;
      }
    }
    for (const motors of frames) {
      world.step(settings.worldCommitSeconds, { recipient: motors, donor: ZERO_MOTORS });
      const donor = world.bodySnapshot('donor'), recipient = world.bodySnapshot('recipient');
      scent.updateFlyPosition('donor', donor.position); scent.step(settings.worldCommitSeconds, ZERO_WIND);
      const separation = distance(recipient.position, donor.position);
      minimumDistanceM = Math.min(minimumDistanceM, separation); maximumDistanceM = Math.max(maximumDistanceM, separation);
      donorMaximumDisplacementM = Math.max(donorMaximumDisplacementM, distance(donor.position, initialDonor.position));
      if (world.contactObservations('recipient').some(contact => contact.other.id === 'donor')) recipientDonorContacts++;
    }
    path.push({ elapsedMs: elapsedTicks + settings.heldTicks, receivingLocalTick: localTick,
      recipient: world.bodySnapshot('recipient'), donor: world.bodySnapshot('donor'),
      heldRelevantFeature: sample.features[feature], heldOlfactory: sample.levels.olfactory,
      antennaMassConcentrations: sample.observations.olfactoryConcentrations,
      finalReadMotor: frames.at(-1), donorDistanceM: distance(world.bodySnapshot('recipient').position, world.bodySnapshot('donor').position) });
    if (path.length % 10 === 0) await yieldTurn();
  }
  const counts = backend.readSpikeCounts(), sumSpikes = cells => cells.reduce((sum, cell) => sum + counts.counts[indexById.get(cell.id)], 0);
  const finalRecipient = world.bodySnapshot('recipient'), finalDonor = world.bodySnapshot('donor'), weightAudit = backend.auditWeights();
  if (weightAudit.changedSynapses || weightAudit.baselineHash !== weightAudit.workingHash) throw new Error('Painted assay changed neural weights');
  const result = { mode, seed, bearing: bearing.name, chemical, condition, firstTick, lastTick: counts.tick,
    simulatedSeconds: settings.trialSeconds, worldCommitSeconds: settings.worldCommitSeconds, initialRecipient, initialDonor, finalRecipient, finalDonor,
    initialRelevantFeature: initialSample.features[feature], peakRelevantFeature, initialAntennaMassConcentrations: initialSample.observations.olfactoryConcentrations,
    initialDistanceM, finalDistanceM: distance(finalRecipient.position, finalDonor.position), minimumDistanceM, maximumDistanceM,
    initialHeadingDotTowardDonor: facingDonor(initialRecipient, initialDonor), finalHeadingDotTowardDonor: facingDonor(finalRecipient, finalDonor),
    donorMaximumDisplacementM, recipientDonorContactCommits: recipientDonorContacts, totalSpikes,
    relevantReceptorSpikes: sumSpikes(sensory.features[feature]), recruitedReceptorSpikes: sumSpikes(recruitedCells),
    selectedInputReceptorSpikes: sumSpikes(inputCells), olfactoryReceptorSpikes: sumSpikes(sensory.populations.olfactory),
    aversiveRecruitmentPolicy: sensory.aversiveRecruitment,
    motorSpikes: motorIndices.reduce((sum, index) => sum + counts.counts[index], 0),
    motorSpikesByChannel: Object.fromEntries(motorGroups.map(group => [group.channel, { positive: group.positive.reduce((sum, index) => sum + counts.counts[index], 0), negative: group.negative.reduce((sum, index) => sum + counts.counts[index], 0) }])),
    silencedCellCount: silenced.length, silencedSourceIds: silenced.map(index => backend.neuronIdAt(index)),
    motorIntegralSeconds, motorAbsoluteIntegralSeconds, peakMotorOutput,
    paintSnapshot: scent.snapshot().paint, fieldStats: scent.stats(), weightAudit, path, wallSeconds: (performance.now() - at) / 1000 };
  if (condition === 'unpainted' && (peakRelevantFeature !== 0 || result.fieldStats.emittedMass !== 0)) throw new Error('Unpainted control acquired scent');
  if (condition === 'recipient-input-silenced' && result.selectedInputReceptorSpikes !== 0) throw new Error('Recipient receptor silencing failed');
  if (condition === 'recipient-motor-silenced' && (result.motorSpikes !== 0 || peakMotorOutput !== 0)) throw new Error('Recipient motor silencing failed');
  if (path.some(point => Object.values(point.donor.motors).some(value => value !== 0))) throw new Error('Passive donor acquired a motor command');
  return result;
}

export function comparePaintedCases(rows) {
  const [painted, absent, receptorRemoved, motorRemoved] = rows;
  const sign = painted.chemical === 'alarm' ? 1 : -1;
  const advantage = control => sign * (painted.finalDistanceM - control.finalDistanceM);
  const motorDifference = control => Object.keys(ZERO_MOTORS).reduce((sum, channel) => sum + Math.abs(painted.motorIntegralSeconds[channel] - control.motorIntegralSeconds[channel]), 0);
  const causalSensorMotor = painted.relevantReceptorSpikes > 0 && painted.motorSpikes > 0
    && motorDifference(absent) > .001 && motorDifference(receptorRemoved) > .001
    && receptorRemoved.selectedInputReceptorSpikes === 0 && motorRemoved.motorSpikes === 0 && motorRemoved.peakMotorOutput === 0;
  return { mode: painted.mode, seed: painted.seed, bearing: painted.bearing, chemical: painted.chemical,
    initialFeatureReached: maximum(painted.initialRelevantFeature) > 0, causalSensorMotor,
    desiredFinalDistanceAdvantageOverUnpaintedM: advantage(absent), desiredFinalDistanceAdvantageOverReceptorRemovedM: advantage(receptorRemoved),
    desiredFinalDistanceAdvantageOverMotorRemovedM: advantage(motorRemoved),
    paintedMinimumDistanceM: painted.minimumDistanceM, unpaintedMinimumDistanceM: absent.minimumDistanceM,
    paintedFinalHeadingDotTowardDonor: painted.finalHeadingDotTowardDonor,
    unpaintedFinalHeadingDotTowardDonor: absent.finalHeadingDotTowardDonor,
    finalFacingAwayFromDonor: causalSensorMotor && painted.finalHeadingDotTowardDonor < 0 && absent.finalHeadingDotTowardDonor > 0
      && receptorRemoved.finalHeadingDotTowardDonor > 0 && motorRemoved.finalHeadingDotTowardDonor > 0,
    motorDifferenceFromUnpaintedSeconds: motorDifference(absent), motorDifferenceFromReceptorRemovedSeconds: motorDifference(receptorRemoved),
    directionalReactionPassed: causalSensorMotor && advantage(absent) >= PAINTED_ASSAY_SETTINGS.requiredPairedDistanceAdvantageM
      && advantage(receptorRemoved) >= PAINTED_ASSAY_SETTINGS.requiredPairedDistanceAdvantageM
      && advantage(motorRemoved) >= PAINTED_ASSAY_SETTINGS.requiredPairedDistanceAdvantageM };
}

async function main() {
  const destination = process.argv[2]; if (!destination) throw new Error('Expected report JSON path');
  const outputPath = resolve(destination), started = performance.now();
  const report = { schema: 1, assay: 'Painted donor -> actual mass transport -> recipient antenna -> LIF -> motor -> body',
    status: 'running', startedUtc: new Date().toISOString(), completedUtc: null, nodeVersion: process.version,
    interpretation: 'Engineering pheromone proxies, not identified fly chemistry or biological validation. Aggregation currently uses the disclosed broad non-alarm afferents. A SCIENTIFIC chemotaxis failure remains an open research limitation.',
    settings: PAINTED_ASSAY_SETTINGS, conditions: PAINTED_CONDITIONS, sourceHashes: {}, graphs: [], trials: [], pairedResults: [], summary: null,
    causalPolicy: { paint: 'Only scent.paint(donor, chemical, amount); no point sources or manual mass deposit. Positions follow actual donor snapshots every world commit. Donor stays passive with ZERO_MOTORS; recipient has its own backend and sensors.',
      timing: 'Settled bodies before initialization; 30 s field prewarm at the settled donor pose; actual physical recipient input held for 20 neural ticks; separate step(1)/readMotor acknowledgement per 1 ms committed world/field frame. Two seconds per case.',
      controls: 'Identical bodies, field seed, receptor profile and neural baseline: unpainted donor, actual recipient selected-input neuron silencing, and actual recipient motor-neuron silencing. Input removal clamps the native chemical feature cells and, for SCIENTIFIC alarm with mechanosensory-max-v1, every recruited noxious-proxy afferent too (67+2255 cells). Aggregation removal clamps its 2214 broad non-alarm scientific afferents. No source distance, pose or goal enters brain or motor commands.',
      criterion: 'Predetermined two front diagonal bearings and three SANDBOX seeds. Causal receptor/motor activity must differ from unpainted and receptor-removed controls; all-motor removal must give exactly zero. Alarm final separation and aggregation final approach must each beat all three paired controls by 0.1 mm. Failures are retained.',
      weights: 'No plasticity, manual stimulation, learned state, weight edits or steering rules; baseline/working hashes must match in every case.' } };
  for (const file of ['scripts/painted-pheromone-assay.mjs', 'src/brain/backends.ts', 'src/brain/sandbox.ts', 'src/brain/lif.ts', 'src/mapping/sensory.ts', 'src/mapping/motor.ts', 'src/mapping/world-sensors.ts', 'src/world/physics.ts', 'src/world/scent.ts']) report.sourceHashes[file] = sha256(await readFile(new URL(`../${file}`, import.meta.url)));
  await mkdir(dirname(outputPath), { recursive: true });
  const save = async () => { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n'); };
  await save();
  try {
    const modes = process.argv.includes('--sandbox-only') ? ['SANDBOX'] : ['SANDBOX', 'SCIENTIFIC'];
    for (const mode of modes) {
      let scientific = null;
      if (mode === 'SCIENTIFIC') {
        const [bytes, annotationBytes] = await Promise.all([readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)), readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url))]);
        if (sha256(bytes) !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c' || sha256(annotationBytes) !== '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37') throw new Error('Pinned scientific assets changed');
        const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), annotations = JSON.parse(annotationBytes.toString('utf8'));
        scientific = { graph, sensory: buildAnnotatedReceptorProfile(annotations, graph), motor: buildScientificMotorProfile(annotations, graph), graphHash: sha256(bytes), annotationHash: sha256(annotationBytes) };
      }
      const seeds = (mode === 'SANDBOX' ? PAINTED_ASSAY_SETTINGS.sandboxSeeds : PAINTED_ASSAY_SETTINGS.scientificSeeds).slice(0, process.argv.includes('--first-seed') ? 1 : undefined);
      for (const seed of seeds) {
        const graph = scientific?.graph ?? buildSandboxGraph(seed), sensory = scientific?.sensory ?? buildSandboxReceptorProfile(), motorGroups = scientific?.motor.motorGroups ?? sandboxMotorGroups();
        const backend = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph, { motorGroups });
        const graphHash = createHash('sha256'); for (const array of [graph.neuronIds, graph.rowOffsets, graph.targets, graph.synapseCounts, graph.transmitter, graph.roles]) graphHash.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
        report.graphs.push({ mode, seed, neurons: graph.header.neuronCount, edges: graph.header.edgeCount, scope: graph.header.scope,
          graphArraysSha256: graphHash.digest('hex'), graphAssetSha256: scientific?.graphHash ?? null, annotationAssetSha256: scientific?.annotationHash ?? null,
          motorPolicy: scientific?.motor.policy ?? 'Static synthetic engineering pools', aversiveRecruitmentPolicy: sensory.aversiveRecruitment, motorGroups });
        await backend.initialize({ seed, tickMs: 1 });
        try {
          for (const chemical of ['alarm', 'aggregation']) for (const bearing of PAINTED_BEARINGS) {
            const rows = [];
            for (const condition of PAINTED_CONDITIONS) { const result = await runPaintedCase({ mode, seed, bearing, chemical, condition, backend, sensory, motorGroups }); rows.push(result); report.trials.push(result); await save(); }
            const pair = comparePaintedCases(rows); report.pairedResults.push(pair); await save();
            console.log(JSON.stringify({ ...pair, finalDistancesMm: rows.map(row => row.finalDistanceM * 1000) }));
          }
        } finally { await backend.dispose(); }
      }
    }
    report.summary = Object.fromEntries(modes.map(mode => [mode, Object.fromEntries(['alarm', 'aggregation'].map(chemical => {
      const rows = report.pairedResults.filter(row => row.mode === mode && row.chemical === chemical);
      return [chemical, { pairs: rows.length, causalSensorMotorPairs: rows.filter(row => row.causalSensorMotor).length,
        finalFacingAwayPairs: rows.filter(row => row.finalFacingAwayFromDonor).length, directionalReactionPairs: rows.filter(row => row.directionalReactionPassed).length }];
    }))]));
    report.status = 'complete'; report.completedUtc = new Date().toISOString(); await save(); console.log(JSON.stringify({ summary: report.summary, outputPath }));
  } catch (error) { report.status = 'error'; report.error = String(error?.stack ?? error); await save(); throw error; }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
