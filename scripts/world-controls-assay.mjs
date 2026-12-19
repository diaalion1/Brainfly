/** Physical world/state causal assay. Negative behavioral outcomes are retained.
 * node --experimental-strip-types scripts/world-controls-assay.mjs path.json
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { prepareSensorySnapshot } from '../src/runtime/sensory-delivery.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { InternalStateInputs } from '../src/mapping/internal-state.ts';
import { WorldExtras } from '../src/world/controls.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

if (!process.argv[2]) throw new Error('Expected output JSON path.');
const output = resolve(process.argv[2]), started = performance.now();
const sha256 = value => createHash('sha256').update(value).digest('hex');
const sourceFiles = ['scripts/world-controls-assay.mjs', 'src/world/controls.ts', 'src/world/physics.ts', 'src/world/scent.ts', 'src/mapping/internal-state.ts', 'src/mapping/world-sensors.ts', 'src/mapping/sensory.ts', 'src/mapping/motor.ts', 'src/runtime/sensory-delivery.ts', 'src/brain/backends.ts', 'src/brain/sandbox.ts'];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, sha256(await readFile(new URL(`../${file}`, import.meta.url)))])));
const report = { schema: 1, assay: 'Physical water, predator and imposed internal-state causal controls v1', startedUtc: new Date().toISOString(), settings: { seed: 20261023, neuralTickMs: 1, durationTicks: 200, bodySettleMs: 500, sampleEveryTicks: 20 }, sourceHashes,
  interpretation: 'Engineering proxy observations only. Water contact is not ingestion or hydration. Predator threat uses prescribed contrast and crossmodal aversive afferents, not native looming neurons. Hunger is food/sugar sensory gain, stress imposed aversive current. Scientific movement uses the existing source-motor proxy; outcomes do not establish native biology or coordinated escape.', trials: [], passed: false };
await mkdir(dirname(output), { recursive: true });
async function save() { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
await save();

const graphBytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
const graph = decodeGraph(new Uint8Array(graphBytes).buffer);
const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
const annotations = JSON.parse(annotationBytes.toString('utf8'));
report.dataset = { graphSha256: sha256(graphBytes), annotationsSha256: sha256(annotationBytes), neurons: graph.header.neuronCount, motorPolicy: 'source-side-round-robin-v2-reverse-proxy', aversivePolicy: 'mechanosensory-max-v1' };
const motorProfile = buildScientificMotorProfile(annotations, graph);

for (const mode of ['SANDBOX', 'SCIENTIFIC']) {
  const profile = mode === 'SANDBOX' ? buildSandboxReceptorProfile() : buildAnnotatedReceptorProfile(annotations, graph);
  const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph, { motorGroups: motorProfile.motorGroups });
  await brain.initialize({ seed: report.settings.seed, tickMs: 1 });
  try {
    const diagnostics = brain.describeDiagnostics(10000), motorIds = diagnostics.motorIds, receptorIds = profile.receptors.map(receptor => receptor.id);
    for (const stimulus of ['water', 'predator', 'stress', 'hunger']) for (const condition of ['intact', 'no-input', 'receptors-silenced', 'motors-silenced', ...(['stress', 'hunger'].includes(stimulus) ? ['zero-state'] : [])]) {
      await brain.resetToBaseline();
      const startTick = brain.describeDiagnostics().tick, before = brain.auditWeights();
      const world = new WorldPhysics(), scent = new ParticleScentField({ turbulenceMPS: 0 }), environment = new WorldSensorEnvironment(), states = new InternalStateInputs(), extras = new WorldExtras(world, environment);
      world.spawn({ id: 'fly', sex: 'female', birthMode: mode, structureSeed: report.settings.seed, position: { x: 0, y: .00061, z: 0 } });
      if (stimulus === 'water') extras.add('water', 'water', { x: 0, y: 0, z: 0 });
      if (stimulus === 'predator') extras.add('predator', 'predator', { x: .005, y: 0, z: -.001 });
      if (stimulus === 'stress') states.set('fly', { hunger: 0, stress: .5 });
      if (stimulus === 'hunger') { states.set('fly', { hunger: 1, stress: 0 }); environment.setSugar({ id: 'food', position: { x: 0, y: 0, z: 0 }, radius: .002, concentration: .25 }); }
      if (condition === 'zero-state') states.reset('fly');
      for (let tick = 0; tick < report.settings.bodySettleMs; tick++) world.step(.001, {});
      const origin = world.bodySnapshot('fly').position;
      const silenceIds = condition === 'receptors-silenced' ? receptorIds : condition === 'motors-silenced' ? motorIds : [];
      for (const id of silenceIds) await brain.perturb({ kind: 'silence', id, value: 1, ticks: report.settings.durationTicks + 1 });
      let spikes = 0, maxMotor = 0, stimulusSample = null, firstInput = null;
      for (let offset = 0; offset < report.settings.durationTicks; offset++) {
        if (offset % report.settings.sampleEveryTicks === 0) {
          const sample = environment.sample(world, scent, 'fly'), internal = states.apply('fly', sample, 1 - world.bodySnapshot('fly').damage.head);
          stimulusSample ??= { waterContact: sample.observations.waterContact, humidity: sample.observations.humidity, predatorThreat: sample.observations.predatorThreat, internal: states.read('fly'), gustatory: sample.levels.gustatory, effectiveGustatory: internal.levels.gustatory };
          const input = prepareSensorySnapshot(profile, startTick + offset, condition === 'no-input' ? { levels: {} } : internal); firstInput ??= input;
          await brain.stimulate(input);
        }
        const result = await brain.step(1); spikes += result.spikes;
        const actual = await brain.readMotor();
        if (JSON.stringify(actual) !== JSON.stringify(result.motors)) throw new Error('Motor acknowledgement mismatch.');
        maxMotor = Math.max(maxMotor, ...Object.values(actual).map(Math.abs)); world.step(.001, { fly: actual });
      }
      const counts = brain.readSpikeCounts(), byId = new Map(Array.from(counts.neuronIds, (id, index) => [id.toString(), index]));
      const sum = ids => ids.reduce((total, id) => total + counts.counts[byId.get(id)], 0);
      const final = world.bodySnapshot('fly').position, after = brain.auditWeights();
      const trial = { mode, stimulus, condition, neurons: diagnostics.neuronCount, descriptor: brain.descriptor().badge, stimulusSample, deliveredReceptors: firstInput.currents.length, sourceReceptorSpikes: sum(receptorIds), actualMotorSpikes: sum(motorIds), totalSpikes: spikes, maxMotor, displacementM: Math.hypot(final.x - origin.x, final.z - origin.z), baselineUnchanged: before.baselineHash === after.baselineHash, workingUnchanged: before.workingHash === after.workingHash, changedSynapses: after.changedSynapses };
      report.trials.push(trial); await save();
      if (!trial.baselineUnchanged || !trial.workingUnchanged || trial.changedSynapses !== 0) throw new Error('World/internal-state controls changed weights.');
      if (condition === 'motors-silenced' && (trial.actualMotorSpikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Motion survived actual motor-cell ablation.');
      if (condition === 'receptors-silenced' && (trial.sourceReceptorSpikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Motion survived all input-receptor ablation.');
      if (condition === 'no-input' && (spikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Motion survived omitted sensory input.');
      if (condition === 'intact' && trial.sourceReceptorSpikes === 0) throw new Error(`${mode}/${stimulus}: no actual sensory spikes.`);
    }
  } finally { await brain.dispose(); }
}
report.hungerComparison = ['SANDBOX', 'SCIENTIFIC'].map(mode => {
  const intact = report.trials.find(trial => trial.mode === mode && trial.stimulus === 'hunger' && trial.condition === 'intact');
  const zero = report.trials.find(trial => trial.mode === mode && trial.stimulus === 'hunger' && trial.condition === 'zero-state');
  if (intact.sourceReceptorSpikes <= zero.sourceReceptorSpikes) throw new Error(`${mode}: imposed hunger did not increase actual receptor spikes under matched sugar exposure.`);
  return { mode, zeroHungerReceptorSpikes: zero.sourceReceptorSpikes, fullHungerReceptorSpikes: intact.sourceReceptorSpikes, zeroHungerGustatory: zero.stimulusSample.effectiveGustatory, fullHungerGustatory: intact.stimulusSample.effectiveGustatory };
});
report.passed = true; report.completedUtc = new Date().toISOString(); await save();
console.log(JSON.stringify({ passed: report.passed, trials: report.trials.length, wallSeconds: report.wallSeconds, intact: report.trials.filter(trial => trial.condition === 'intact').map(trial => ({ mode: trial.mode, stimulus: trial.stimulus, receptorSpikes: trial.sourceReceptorSpikes, motorSpikes: trial.actualMotorSpikes, displacementM: trial.displacementM })) }, null, 2));
