/** Actual source/synthetic neural → acknowledged motors → solver damage assay.
 * node --experimental-strip-types scripts/crushing-assay.mjs LOGS/crushing.json
 * Directional chemotaxis and calibrated tissue mechanics are not acceptance claims. */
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
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

if (!process.argv[2]) throw new Error('Expected output JSON path.');
const output = resolve(process.argv[2]), started = performance.now(), hash = value => createHash('sha256').update(value).digest('hex');
const sourceFiles = ['scripts/crushing-assay.mjs', 'src/world/crushing.ts', 'src/world/physics.ts', 'src/world/fly-mesh.ts', 'src/mapping/world-sensors.ts', 'src/mapping/sensory.ts', 'src/mapping/motor.ts', 'src/runtime/sensory-delivery.ts', 'src/brain/backends.ts', 'src/brain/sandbox.ts'];
const report = { schema: 1, assay: 'Named-part crushing with real neural/motor/physics ablations v1', startedUtc: new Date().toISOString(), settings: { seed: 20261024, neuralTickMs: 1, durationTicks: 250, sampleEveryTicks: 20, settleTicks: 600, depositedFoodMass: .1 },
  sourceHashes: Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, hash(await readFile(new URL(`../${file}`, import.meta.url)))]))),
  interpretation: 'Damage is an engineering geometry/health proxy. Source wiring is unchanged. Ordinary tactile/vibration input depends on mean surviving leg health; named injury separately recruits disclosed mechanosensory-max-v1 noxious proxies. Odor-only conditions isolate the actual lost antenna input by experimentally omitting all other modalities. These measurement controls do not run in the app. Motor-ablated conditions must retain neural spikes but cannot move horizontally. Native scientific chemotaxis, tissue fracture calibration and articulated appendage collision are not claimed.', trials: [], passed: false };
await mkdir(dirname(output), { recursive: true });
async function save() { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
await save();
const graphBytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)), graph = decodeGraph(new Uint8Array(graphBytes).buffer);
const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url)), annotations = JSON.parse(annotationBytes.toString('utf8'));
const motorProfile = buildScientificMotorProfile(annotations, graph);
report.dataset = { neurons: graph.header.neuronCount, graphSha256: hash(graphBytes), annotationsSha256: hash(annotationBytes), motorPolicy: motorProfile.policy ?? 'source-side-round-robin-v2-reverse-proxy', aversivePolicy: 'mechanosensory-max-v1' };

for (const mode of ['SANDBOX', 'SCIENTIFIC']) {
  const profile = mode === 'SANDBOX' ? buildSandboxReceptorProfile() : buildAnnotatedReceptorProfile(annotations, graph);
  const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph, { motorGroups: motorProfile.motorGroups });
  await brain.initialize({ seed: report.settings.seed, tickMs: 1 });
  try {
    const diagnostics = brain.describeDiagnostics(10000), receptorIds = profile.receptors.map(receptor => receptor.id), motorIds = diagnostics.motorIds;
    const odorIds = profile.populations.olfactory.map(receptor => receptor.id);
    for (const scenario of ['intact', 'left-antenna', 'both-antennae', 'six-legs', 'both-wings', 'intact-odor-only', 'antennae-odor-only']) {
      const conditions = scenario.endsWith('odor-only') ? ['active'] : ['active', 'no-input', 'receptors-silenced', 'motors-silenced'];
      for (const condition of conditions) {
        await brain.resetToBaseline();
        const before = brain.auditWeights(), startTick = brain.describeDiagnostics().tick, world = new WorldPhysics(), scent = new ParticleScentField({ turbulenceMPS: 0 }), environment = new WorldSensorEnvironment();
        world.spawn({ id: 'fly', sex: 'female', birthMode: mode, structureSeed: report.settings.seed, position: { x: 0, y: .00061, z: 0 } });
        for (let tick = 0; tick < report.settings.settleTicks; tick++) world.step(.001, {});
        scent.deposit('food', { x: .00109, y: .00074, z: -.00015 }, report.settings.depositedFoodMass);
        if (['left-antenna', 'both-antennae', 'antennae-odor-only'].includes(scenario)) world.damage('fly', 'antennaLeft', 1e-4);
        if (['both-antennae', 'antennae-odor-only'].includes(scenario)) world.damage('fly', 'antennaRight', 1e-4);
        if (scenario === 'six-legs') for (let index = 0; index < 6; index++) world.damage('fly', `leg${index}`, 1e-4);
        if (scenario === 'both-wings') { world.damage('fly', 'wingLeft', 1e-4); world.damage('fly', 'wingRight', 1e-4); }
        const origin = world.bodySnapshot('fly').position;
        const silenced = condition === 'receptors-silenced' ? receptorIds : condition === 'motors-silenced' ? motorIds : [];
        for (const id of silenced) await brain.perturb({ kind: 'silence', id, value: 1, ticks: report.settings.durationTicks + 1 });
        let firstObservation, firstDelivered, spikes = 0, maxMotor = 0, meanForward = 0, meanYaw = 0;
        for (let offset = 0; offset < report.settings.durationTicks; offset++) {
          if (offset % report.settings.sampleEveryTicks === 0) {
            const sample = environment.sample(world, scent, 'fly');
            firstObservation ??= { foodOdor: sample.features.foodOdor, tactile: sample.levels.mechano, noxious: sample.features.noxious, damage: world.bodySnapshot('fly').damage };
            const frame = condition === 'no-input' ? { levels: {} } : scenario.endsWith('odor-only') ? { levels: {}, features: { foodOdor: sample.features.foodOdor } } : { levels: sample.levels, features: sample.features };
            const input = prepareSensorySnapshot(profile, startTick + offset, frame); firstDelivered ??= input.currents.map(current => ({ ...current })); await brain.stimulate(input);
          }
          const result = await brain.step(1), actual = await brain.readMotor(); spikes += result.spikes;
          if (JSON.stringify(actual) !== JSON.stringify(result.motors)) throw new Error('Actual motor acknowledgement mismatch.');
          maxMotor = Math.max(maxMotor, ...Object.values(actual).map(Math.abs)); meanForward += actual.forward / report.settings.durationTicks; meanYaw += actual.yaw / report.settings.durationTicks;
          world.step(.001, { fly: actual });
        }
        const counts = brain.readSpikeCounts(), byId = new Map(Array.from(counts.neuronIds, (id, index) => [id.toString(), index]));
        const sum = ids => ids.reduce((total, id) => total + counts.counts[byId.get(id)], 0), final = world.bodySnapshot('fly'), after = brain.auditWeights();
        const trial = { mode, scenario, condition, descriptor: brain.descriptor().badge, neurons: diagnostics.neuronCount, firstObservation, deliveredReceptors: firstDelivered.length, olfactorySpikes: sum(odorIds), receptorSpikes: sum(receptorIds), actualMotorSpikes: sum(motorIds), totalSpikes: spikes, maxMotor, meanForward, meanYaw, origin, finalPosition: final.position, displacementM: Math.hypot(final.position.x - origin.x, final.position.z - origin.z), baselineUnchanged: before.baselineHash === after.baselineHash, workingUnchanged: before.workingHash === after.workingHash, changedSynapses: after.changedSynapses };
        report.trials.push(trial); await save();
        if (!trial.baselineUnchanged || !trial.workingUnchanged || trial.changedSynapses !== 0) throw new Error('Damage assay changed weights.');
        if (['left-antenna', 'both-antennae', 'antennae-odor-only'].includes(scenario) && trial.firstObservation.foodOdor.left !== 0) throw new Error('Destroyed left antenna retained odor input.');
        if (['both-antennae', 'antennae-odor-only'].includes(scenario) && trial.firstObservation.foodOdor.right !== 0) throw new Error('Destroyed right antenna retained odor input.');
        if (scenario === 'six-legs' && trial.firstObservation.tactile !== 0) throw new Error('Destroyed legs retained tactile input.');
        if (condition === 'motors-silenced' && (trial.actualMotorSpikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Motion survived genuine motor ablation.');
        if (condition === 'receptors-silenced' && (trial.receptorSpikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Motion survived complete receptor ablation.');
        if (condition === 'no-input' && (spikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Motion survived omitted input.');
        if (scenario === 'antennae-odor-only' && (trial.deliveredReceptors !== 0 || spikes !== 0 || maxMotor !== 0 || trial.displacementM > 1e-8)) throw new Error('Odor pathway survived complete antenna loss.');
      }
    }
  } finally { await brain.dispose(); }
}
report.comparisons = ['SANDBOX', 'SCIENTIFIC'].map(mode => {
  const intact = report.trials.find(trial => trial.mode === mode && trial.scenario === 'intact-odor-only'), damaged = report.trials.find(trial => trial.mode === mode && trial.scenario === 'antennae-odor-only');
  if (intact.olfactorySpikes <= damaged.olfactorySpikes) throw new Error(`${mode}: measured antenna loss did not reduce source olfactory spiking.`);
  return { mode, intactOdorSpikes: intact.olfactorySpikes, crushedAntennaeOdorSpikes: damaged.olfactorySpikes, intactOdorMotorSpikes: intact.actualMotorSpikes, crushedAntennaeOdorMotorSpikes: damaged.actualMotorSpikes, intactOdorDisplacementM: intact.displacementM, crushedAntennaeOdorDisplacementM: damaged.displacementM };
});
report.passed = true; report.completedUtc = new Date().toISOString(); await save();
console.log(JSON.stringify({ passed: report.passed, trials: report.trials.length, wallSeconds: report.wallSeconds, comparisons: report.comparisons, active: report.trials.filter(trial => trial.condition === 'active').map(trial => ({ mode: trial.mode, scenario: trial.scenario, olfactorySpikes: trial.olfactorySpikes, actualMotorSpikes: trial.actualMotorSpikes, displacementM: trial.displacementM, meanForward: trial.meanForward, meanYaw: trial.meanYaw })) }, null, 2));
