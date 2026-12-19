/** Fixed paired Phase 4 assay; never supplies a navigation rule.
 * node --experimental-strip-types scripts/foraging-assay.mjs <output.json>
 * A failed behavioral criterion is a valid recorded result, not a process error.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { decodeGraph } from '../src/brain/graph.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { buildSandboxGraph, sandboxMotorGroups, SANDBOX_RANGES } from '../src/brain/sandbox.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, deliverSensoryFrame } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const destination = process.argv[2];
if (!destination) throw new Error('Expected output JSON path');
const outputPath = resolve(destination), started = performance.now();
const SETTINGS = Object.freeze({ tickMs: 1, heldTicks: 20, worldCommitSeconds: .001, trialSeconds: 2,
  fieldPrewarmSeconds: 30, fieldPrewarmStepSeconds: .02, bodySettleSeconds: .5,
  sourceDistanceM: .0025, sourceHeightM: .0005, emissionArbitraryMassPerSecond: 1,
  sugarRadiusM: .0005, sugarConcentrationArbitrary: 1,
  minimumInitialOlfactoryLevel: .1, requiredPairedDistanceAdvantageM: .00025,
  sandboxSeeds: [20261021, 20261022, 20261023], scientificSeeds: [20261021],
});
const CONDITIONS = ['scent-present', 'no-emission', 'olfactory-silenced', 'all-motor-silenced'];
const BEARINGS = [{ name: '+X', x: 1, z: 0 }, { name: '-X', x: -1, z: 0 }, { name: '+Z', x: 0, z: 1 }, { name: '-Z', x: 0, z: -1 }];
const ZERO_WIND = Object.freeze({ x: 0, y: 0, z: 0 });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const horizontalDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const concentration = sample => Object.fromEntries(['left', 'right'].map(side => [side, Object.values(sample.observations.olfactoryConcentrations[side]).reduce((sum, value) => sum + value, 0)]));
const levelMaximum = level => typeof level === 'number' ? level : Math.max(level.left, level.right);

const report = { schema: 2, assay: 'Brainfly paired physical foraging assay v1 (unchanged geometry, duration and criteria)', status: 'running', exploratory: true,
  startedUtc: new Date().toISOString(), completedUtc: null, nodeVersion: process.version,
  interpretation: 'Engineering closed-loop experiment, not biological validation. An isolated sugar contact is not evidence of directional foraging.',
  settings: SETTINGS, conditions: CONDITIONS, sourceHashes: {}, graphs: [], trials: [], pairedResults: [], summary: null,
  causalPolicy: {
    neural: 'Fixed 1 ms LIF ticks; actual sampled seven-modality frame delivered at the current backend-local tick. Currents are held for exactly 20 neural ticks; unavailable modalities are not reassigned.',
    commit: 'Sample current world/field, stimulate receptors, collect 20 separate step(1)/readMotor acknowledgements, then commit each acknowledged motor frame to exactly 1 ms of WorldPhysics and scent. No motor override or goal access in the loop.',
    physics: 'Default SI arena/gravity/body gains, 1/240 s fixed physical substeps. Only backend readMotor values are passed during trials. Before neural initialization, neutral world settling lasts 0.5 s.',
    preparation: 'Continuous point emission is transported/diffused for 30 s before the neural trial. No manual receptor current, parcel deposit, brain stimulation or weight learning. SANDBOX uses the current disclosed static synthetic graph; SCIENTIFIC retains its pinned biological graph and baseline parameters. Source hashes identify the tested version.',
    pairing: 'Identical seed, start body, source/sugar positions and all other environment definitions across four conditions. No-emission source emits exactly zero. Sensor differences caused by diverging body trajectories are retained as physical feedback.',
    ablations: 'Olfactory or all genuine motor cells are clamped with perturb(kind=silence,value=1) for all 2,000 trial ticks; this is an experimental removal, never an alternative controller.',
  },
  predefinedCriterion: {
    arrival: 'Scent-present initial actual normalized olfactory maximum >=0.1 and at least one actual olfactory receptor spike during the trial; otherwise transport/transduction precondition is open.',
    directionalCandidate: 'For every tested bearing of a seed: scent-present contacts the sugar patch, reduces final 3D target distance by >=0.25 mm relative to both no-emission and olfactory-silenced conditions, and all-motor-silenced has zero motor spikes/output. This stringent exploratory criterion does not establish statistical convergence.',
    limits: 'Three synthetic seeds and one female full-brain source graph do not establish biological generality, motor anatomy, chemical tuning or validated foraging. Motor proxy assignments remain fixed before any outcome is observed.',
  },
};
for (const file of ['scripts/foraging-assay.mjs', 'src/contracts.ts', 'src/brain/backends.ts', 'src/brain/lif.ts', 'src/brain/sandbox.ts', 'src/mapping/sensory.ts', 'src/mapping/motor.ts', 'src/mapping/world-sensors.ts', 'src/world/physics.ts', 'src/world/scent.ts']) {
  report.sourceHashes[file] = sha256(await readFile(new URL(`../${file}`, import.meta.url)));
}
await mkdir(dirname(outputPath), { recursive: true });
async function save() { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n'); }
await save();

let graphBytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
const graphHash = sha256(graphBytes), annotationHash = sha256(annotationBytes);
if (graphHash !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c' || annotationHash !== '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37') throw new Error('Pinned scientific source hash mismatch');
const fullGraph = decodeGraph(graphBytes.buffer.slice(graphBytes.byteOffset, graphBytes.byteOffset + graphBytes.byteLength)); graphBytes = null;
const annotations = JSON.parse(annotationBytes.toString('utf8'));
const scientificSensory = buildAnnotatedReceptorProfile(annotations, fullGraph), scientificMotor = buildScientificMotorProfile(annotations, fullGraph);

function createField(seed, source, enabled) {
  const field = new ParticleScentField({ seed });
  field.emit({ id: 'sugar-odor', chemical: 'food', position: source,
    emissionPerSecond: enabled ? SETTINGS.emissionArbitraryMassPerSecond : 0 });
  const steps = Math.round(SETTINGS.fieldPrewarmSeconds / SETTINGS.fieldPrewarmStepSeconds);
  for (let step = 0; step < steps; step++) field.step(SETTINGS.fieldPrewarmStepSeconds, ZERO_WIND);
  return field;
}
function countSelected(snapshot, indices) { return indices.reduce((sum, index) => sum + snapshot.counts[index], 0); }

async function trial(mode, seed, bearing, condition, backend, sensory, motorIndices) {
  const at = performance.now(), source = { x: bearing.x * SETTINGS.sourceDistanceM, y: SETTINGS.sourceHeightM, z: bearing.z * SETTINGS.sourceDistanceM };
  const sugar = { id: 'sugar', position: { ...source, y: 0 }, radius: SETTINGS.sugarRadiusM, concentration: SETTINGS.sugarConcentrationArbitrary };
  const world = new WorldPhysics(), environment = new WorldSensorEnvironment(); environment.setSugar(sugar);
  const fly = { id: 'forager', sex: 'female', birthMode: mode, position: { x: 0, y: .00061, z: 0 }, structureSeed: seed };
  world.spawn(fly);
  for (let tick = 0; tick < Math.round(SETTINGS.bodySettleSeconds / .02); tick++) world.step(.02, {});
  const scent = createField(seed, source, condition !== 'no-emission');
  await backend.resetToBaseline();
  const firstTick = backend.describeDiagnostics(0).tick;
  const ticks = Math.round(SETTINGS.trialSeconds * 1000 / SETTINGS.tickMs);
  const indexById = new Map(sensory.graphRootIds.map((id, index) => [id, index]));
  const olfactoryIndices = sensory.populations.olfactory.map(receptor => indexById.get(receptor.id));
  const silenced = condition === 'olfactory-silenced' ? olfactoryIndices : condition === 'all-motor-silenced' ? motorIndices : [];
  for (const index of silenced) await backend.perturb({ kind: 'silence', id: backend.neuronIdAt(index), value: 1, ticks });
  const startState = world.bodySnapshot(fly.id), initialSample = environment.sample(world, scent, fly.id), initialConcentration = concentration(initialSample);
  const initialDistanceM = distance(startState.position, sugar.position);
  let minimumDistanceM = initialDistanceM, pathLengthM = 0, horizontalPathLengthM = 0, previous = startState.position;
  let sugarContactSeconds = null, totalSpikes = 0, peakMotorOutput = 0, peakOlfactoryLevel = 0, maximumHeightM = startState.position.y;
  let inFieldSamples = 0;
  const path = [];
  for (let elapsedTicks = 0; elapsedTicks < ticks; elapsedTicks += SETTINGS.heldTicks) {
    const sample = environment.sample(world, scent, fly.id), localTick = firstTick + elapsedTicks;
    if (sample.observations.sugarConcentration > 0 && sugarContactSeconds === null) sugarContactSeconds = elapsedTicks * SETTINGS.tickMs / 1000;
    peakOlfactoryLevel = Math.max(peakOlfactoryLevel, levelMaximum(sample.levels.olfactory));
    if (Object.values(concentration(sample)).some(value => value > 0)) inFieldSamples++;
    await deliverSensoryFrame(backend, sensory, { tick: localTick, levels: sample.levels, features: sample.features });
    const neuralFrames = [];
    for (let microtick = 0; microtick < SETTINGS.heldTicks; microtick++) {
      const result = await backend.step(1), motors = await backend.readMotor();
      if (result.firstTick !== localTick + microtick || result.lastTick !== localTick + microtick + 1) throw new Error('Neural local tick mismatch');
      if (JSON.stringify(motors) !== JSON.stringify(result.motors)) throw new Error('Motor result differs from backend readMotor');
      neuralFrames.push({ localTick: result.lastTick, spikeCount: result.spikes, motors });
      totalSpikes += result.spikes; peakMotorOutput = Math.max(peakMotorOutput, ...Object.values(motors).map(Math.abs));
    }
    for (let microtick = 0; microtick < neuralFrames.length; microtick++) {
      world.step(SETTINGS.worldCommitSeconds, { [fly.id]: neuralFrames[microtick].motors }); scent.step(SETTINGS.worldCommitSeconds, ZERO_WIND);
      const committed = world.bodySnapshot(fly.id);
      pathLengthM += distance(committed.position, previous); horizontalPathLengthM += horizontalDistance(committed.position, previous); previous = committed.position;
      minimumDistanceM = Math.min(minimumDistanceM, distance(committed.position, sugar.position)); maximumHeightM = Math.max(maximumHeightM, committed.position.y);
      // Endpoint observation of actual contact positions; it never enters brain
      // input or body control. Receptors still sample only at the declared hold.
      if (sugarContactSeconds === null && world.contactObservations(fly.id).some(contact => distance(contact.position, sugar.position) < sugar.radius)) sugarContactSeconds = (elapsedTicks + microtick + 1) * SETTINGS.tickMs / 1000;
    }
    const state = world.bodySnapshot(fly.id), targetDistanceM = distance(state.position, sugar.position);
    path.push({ elapsedNeuralMs: elapsedTicks + SETTINGS.heldTicks, receivingLocalTick: localTick, positionM: state.position, quaternion: state.quaternion,
      receptorLevelsHeld: sample.levels, antennaConcentrationArbitraryMassPerM3: concentration(sample), sugarConcentration: sample.observations.sugarConcentration,
      contacts: sample.observations.contacts.map(contact => ({ positionM: contact.position, normalForceN: contact.normalForceN, other: contact.other })),
      neuralFrames, targetDistanceM });
    if (path.length % 10 === 0) await yieldTurn();
  }
  const finalSample = environment.sample(world, scent, fly.id), finalState = world.bodySnapshot(fly.id), snapshot = backend.readSpikeCounts();
  if (finalSample.observations.sugarConcentration > 0 && sugarContactSeconds === null) sugarContactSeconds = SETTINGS.trialSeconds;
  const receptorSpikes = Object.fromEntries(Object.entries(sensory.populations).map(([modality, cells]) => [modality,
    cells.reduce((sum, cell) => sum + snapshot.counts[indexById.get(cell.id)], 0)]));
  const olfactorySpikesBySide = Object.fromEntries(['left', 'right', 'center', 'unknown'].map(side => [side,
    sensory.populations.olfactory.filter(cell => cell.side === side).reduce((sum, cell) => sum + snapshot.counts[indexById.get(cell.id)], 0)]));
  const weightAudit = backend.auditWeights();
  if (weightAudit.changedSynapses !== 0 || weightAudit.baselineHash !== weightAudit.workingHash) throw new Error('Assay changed source/working weights');
  const result = { mode, seed, bearing: bearing.name, condition, source, sugar, neuralFirstTick: firstTick, neuralLastTick: snapshot.tick,
    simulatedSeconds: SETTINGS.trialSeconds, worldPhysicsSecondsAfterSettle: SETTINGS.trialSeconds,
    initialState: startState, finalState, initialLevels: initialSample.levels, finalLevels: finalSample.levels,
    initialAntennaConcentrationArbitraryMassPerM3: initialConcentration,
    initialDistanceM, finalDistanceM: distance(finalState.position, sugar.position), minimumDistanceM,
    distanceReductionM: initialDistanceM - distance(finalState.position, sugar.position), pathLengthM, horizontalPathLengthM,
    horizontalDisplacementM: horizontalDistance(startState.position, finalState.position), maximumHeightM, sugarContactSeconds,
    initialScentArrival: levelMaximum(initialSample.levels.olfactory) >= SETTINGS.minimumInitialOlfactoryLevel,
    peakOlfactoryLevel, samplesWithScent: inFieldSamples, totalSamples: path.length, totalSpikes, receptorSpikes, olfactorySpikesBySide,
    olfactoryReceptorSpikesBySourceId: sensory.populations.olfactory.map(cell => ({ id: cell.id, spikes: snapshot.counts[indexById.get(cell.id)] })),
    motorSpikes: countSelected(snapshot, motorIndices), motorSpikesBySourceId: motorIndices.map(index => ({ id: backend.neuronIdAt(index), spikes: snapshot.counts[index] })),
    silencedCellCount: silenced.length, peakMotorOutput, fieldAfterPrewarmAndTrial: scent.stats(), weightAudit, path, wallSeconds: (performance.now() - at) / 1000 };
  if (condition === 'olfactory-silenced' && receptorSpikes.olfactory !== 0) throw new Error('Olfactory silencing failed');
  if (condition === 'all-motor-silenced' && (result.motorSpikes !== 0 || peakMotorOutput !== 0)) throw new Error('Motor silencing failed');
  if (condition === 'no-emission' && peakOlfactoryLevel !== 0) throw new Error('No-emission condition acquired scent');
  return result;
}

try {
  for (const mode of ['SANDBOX', 'SCIENTIFIC']) {
    for (const seed of mode === 'SANDBOX' ? SETTINGS.sandboxSeeds : SETTINGS.scientificSeeds) {
      const graph = mode === 'SANDBOX' ? buildSandboxGraph(seed) : fullGraph;
      const sensory = mode === 'SANDBOX' ? buildSandboxReceptorProfile() : scientificSensory;
      const motorIndices = mode === 'SANDBOX' ? Array.from({ length: SANDBOX_RANGES.motor[1] - SANDBOX_RANGES.motor[0] }, (_, index) => index + SANDBOX_RANGES.motor[0])
        : scientificMotor.motorGroups.flatMap(group => [...group.positive, ...group.negative]);
      const backend = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph, { motorGroups: scientificMotor.motorGroups });
      const graphAudit = createHash('sha256');
      for (const array of [graph.neuronIds, graph.rowOffsets, graph.targets, graph.synapseCounts, graph.transmitter, graph.roles]) graphAudit.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
      report.graphs.push({ mode, seed, neuronCount: graph.header.neuronCount, directedPairs: graph.header.edgeCount, synapseSites: graph.header.synapseSites,
        graphScope: graph.header.scope, graphArraysSha256: graphAudit.digest('hex'), graphAssetSha256: mode === 'SCIENTIFIC' ? graphHash : null,
        annotationAssetSha256: mode === 'SCIENTIFIC' ? annotationHash : null, motorCellCount: motorIndices.length,
        olfactoryReceptorCount: sensory.populations.olfactory.length, motorPolicy: mode === 'SCIENTIFIC' ? scientificMotor.policy : 'static synthetic motor groups',
        motorDecoding: { emaTauMs: 50, groups: (mode === 'SCIENTIFIC' ? scientificMotor.motorGroups : sandboxMotorGroups()).map(group => ({ channel: group.channel, positive: group.positive, negative: group.negative, normalizationHz: group.normalizationHz ?? 100 })) } });
      await backend.initialize({ seed, tickMs: SETTINGS.tickMs });
      try {
        for (const bearing of mode === 'SANDBOX' ? BEARINGS : BEARINGS.slice(0, 2)) {
          const group = [];
          for (const condition of CONDITIONS) {
            const result = await trial(mode, seed, bearing, condition, backend, sensory, motorIndices);
            report.trials.push(result); group.push(result); await save();
          }
          const [scent, noEmission, olfactorySilenced, motorSilenced] = group;
          const preconditionPassed = scent.initialScentArrival && scent.receptorSpikes.olfactory > 0;
          const paired = { mode, seed, bearing: bearing.name, preconditionPassed,
            preconditionFailure: preconditionPassed ? null : 'Actual transport/transduction did not deliver the predefined initial usable scent input and receptor spikes; behavioral conclusion unavailable for this pair.',
            scentSugarContact: scent.sugarContactSeconds !== null, noEmissionSugarContact: noEmission.sugarContactSeconds !== null, olfactorySilencedSugarContact: olfactorySilenced.sugarContactSeconds !== null,
            finalDistanceAdvantageOverNoEmissionM: noEmission.finalDistanceM - scent.finalDistanceM,
            finalDistanceAdvantageOverOlfactorySilencedM: olfactorySilenced.finalDistanceM - scent.finalDistanceM,
            motorRemovalPassed: motorSilenced.motorSpikes === 0 && motorSilenced.peakMotorOutput === 0,
            directionalCandidate: preconditionPassed && scent.sugarContactSeconds !== null
              && noEmission.finalDistanceM - scent.finalDistanceM >= SETTINGS.requiredPairedDistanceAdvantageM
              && olfactorySilenced.finalDistanceM - scent.finalDistanceM >= SETTINGS.requiredPairedDistanceAdvantageM
              && motorSilenced.motorSpikes === 0 && motorSilenced.peakMotorOutput === 0 };
          report.pairedResults.push(paired); await save();
          console.log(JSON.stringify({ mode, seed, bearing: bearing.name, preconditionPassed, sugarContacts: group.map(row => row.sugarContactSeconds),
            finalDistancesMm: group.map(row => row.finalDistanceM * 1000), directionalCandidate: paired.directionalCandidate }));
        }
      } finally { await backend.dispose(); }
    }
  }
  report.summary = Object.fromEntries(['SANDBOX', 'SCIENTIFIC'].map(mode => {
    const rows = report.pairedResults.filter(row => row.mode === mode), trials = report.trials.filter(row => row.mode === mode);
    return [mode, { pairedBearings: rows.length, trials: trials.length, transportTransductionPreconditionsPassed: rows.filter(row => row.preconditionPassed).length,
      scentSugarContacts: rows.filter(row => row.scentSugarContact).length, noEmissionSugarContacts: rows.filter(row => row.noEmissionSugarContact).length,
      olfactorySilencedSugarContacts: rows.filter(row => row.olfactorySilencedSugarContact).length,
      directionalCandidateBearings: rows.filter(row => row.directionalCandidate).length,
      allMotorRemovalControlsPassed: rows.every(row => row.motorRemovalPassed),
      testedForagingCriterionPassed: rows.length > 0 && rows.every(row => row.directionalCandidate),
      conclusion: rows.every(row => row.directionalCandidate) ? 'Exploratory candidate only; needs held-out and statistical validation.' : rows.some(row => !row.preconditionPassed)
        ? 'Foraging remains open; at least one transport/transduction precondition failed, and no consistent causal directional result is established.'
        : 'Usable scent reached receptors, but the tested circuit/body mapping did not establish consistent causal directional sugar foraging.' }];
  }));
  report.status = 'completed'; report.completedUtc = new Date().toISOString(); await save();
  console.log(JSON.stringify({ outputPath, wallSeconds: report.wallSeconds, summary: report.summary }));
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.message : String(error); await save(); throw error;
}
