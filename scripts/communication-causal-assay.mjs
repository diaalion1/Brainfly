/** Measured motor-gated communication through real receptors, neurons and actual motors.
 * node --experimental-strip-types scripts/communication-causal-assay.mjs LOGS/communication-causal.json */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { prepareSensorySnapshot } from '../src/runtime/sensory-delivery.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { DynamicCommunicationField } from '../src/communication/channels.ts';
import { CommunicationStudy } from '../src/communication/study.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';

const destination = process.argv[2]; if (!destination) throw new Error('Expected output JSON path.');
const root = fileURLToPath(new URL('../', import.meta.url)), output = resolve(destination), started = performance.now();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const settings = Object.freeze({ seed: 20261024, durationTicks: 400, neuralTickMs: 1, receptorHoldTicks: 1, settleTicks: 600, donorCueMass: .1, scientificDonorLegInjuryForceN: .00005, windMPS: Object.freeze({ x: -.01, y: 0, z: 0 }) });
const conditions = ['active', 'source-motors-silenced', 'recipient-no-input', 'recipient-receptors-silenced', 'recipient-motors-silenced'];
const files = new Map();
async function collect(path) {
  if (files.has(path)) return;
  const source = await readFile(path, 'utf8'); files.set(path, source);
  const pattern = /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) { const target = resolve(dirname(path), match[1]); if (/\.(?:ts|mjs|js)$/.test(target)) await collect(target); }
}
await collect(fileURLToPath(import.meta.url));
const sourceHashes = Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, source]) => [relative(root, path).replaceAll('\\', '/'), sha256(source)]));
const report = { schema: 1, assay: 'Actual independent neural emitter -> dynamic physical channels -> actual recipient receptors -> LIF -> actual motors -> physics', startedUtc: new Date().toISOString(), settings, conditions, sourceHashes,
  interpretation: 'This is a controlled emitter/receiver assay, not spontaneous courtship or biological song validation. A physically deposited female-associated cue and imposed male drive recruit the donor brain. The scientific donor additionally receives a declared 50 microN leg injury; its source mechanosensory injury proxy may recruit actual wing motor cells. This is an aversive emitter fixture, not a claim of scientific courtship. Every emitter motor thereafter is the actual donor readMotor result. A declared physical wind of -0.01m/s along X transports real emitted parcels from donor toward recipient; no male cue is deposited at any receptor and no source/body is steered. The prior 400ms zero-wind transport negative remains separately preserved. Recipient input is experimentally isolated to sampled auditory/visual levels, so the donor preparation odor/injury cannot confound that causal path. Chemical source mass and actual antennal concentrations are measured separately; chemical-study sender identity stays null after transport. All trial conditions preserve actual physics; no body steering, direct motor clamp, learned-state import, or connectivity changes are used.', trials: [], comparisons: [], passed: false };
await mkdir(dirname(output), { recursive: true });
const save = async () => { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(output, JSON.stringify(report, null, 2) + '\n'); };
await save();
try {
  const graphBytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)), annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
  report.assets = { graphSha256: sha256(graphBytes), annotationsSha256: sha256(annotationBytes) };
  if (report.assets.graphSha256 !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c' || report.assets.annotationsSha256 !== '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37') throw new Error('Pinned scientific assets differ.');
  const graph = decodeGraph(new Uint8Array(graphBytes).buffer), annotations = JSON.parse(annotationBytes.toString('utf8')), motor = buildScientificMotorProfile(annotations, graph);
  for (const mode of ['SANDBOX', 'SCIENTIFIC']) {
    const profile = mode === 'SANDBOX' ? buildSandboxReceptorProfile() : buildAnnotatedReceptorProfile(annotations, graph);
    const make = () => mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph, { motorGroups: motor.motorGroups });
    const donor = make(), recipient = make(); await donor.initialize({ seed: settings.seed, tickMs: 1 }); await recipient.initialize({ seed: settings.seed + 1, tickMs: 1 });
    const sourceMotorIds = donor.describeDiagnostics(10000).motorIds, recipientMotorIds = recipient.describeDiagnostics(10000).motorIds;
    try {
      for (const condition of conditions) {
        await donor.resetToBaseline(); await recipient.resetToBaseline(); await donor.configureReproduction({ sex: 'male', matingDrive: 1, receptivity: 0 }); await recipient.configureReproduction({ sex: 'female', matingDrive: 0, receptivity: 0 });
        const donorBefore = donor.auditWeights(), recipientBefore = recipient.auditWeights();
        const world = new WorldPhysics(), scent = new ParticleScentField({ turbulenceMPS: 0 }), environment = new WorldSensorEnvironment({ ambientLight: 0 }), field = new DynamicCommunicationField(), study = new CommunicationStudy();
        world.spawn({ id: 'recipient', sex: 'female', birthMode: mode, structureSeed: settings.seed + 1, position: { x: 0, y: .00061, z: 0 } });
        world.spawn({ id: 'donor', sex: 'male', birthMode: mode, structureSeed: settings.seed, position: { x: .003, y: .00061, z: 0 } });
        for (let tick = 0; tick < settings.settleTicks; tick++) world.step(.001, {});
        const initial = world.bodySnapshot('recipient'), donorInitial = world.bodySnapshot('donor');
        if (mode === 'SCIENTIFIC') world.damage('donor', 'leg0', settings.scientificDonorLegInjuryForceN);
        const sourceAntenna = environment.sample(world, scent, 'donor').observations.antennae.left; scent.deposit('female', sourceAntenna, settings.donorCueMass);
        const silenced = condition === 'source-motors-silenced' ? sourceMotorIds : condition === 'recipient-receptors-silenced' ? profile.receptors.map(value => value.id) : condition === 'recipient-motors-silenced' ? recipientMotorIds : [];
        const silencedBrain = condition === 'source-motors-silenced' ? donor : recipient;
        for (const id of silenced) await silencedBrain.perturb({ kind: 'silence', id, value: 1, ticks: settings.durationTicks + 1 });
        let donorSpikes = 0, recipientSpikes = 0, peakDonorWing = 0, peakRecipientMotor = 0, deliveredCurrents = 0;
        const peaks = { acoustic: 0, visual: 0, airflow: 0, chemicalRate: 0, donorChemicalRate: 0, sampledMaleMass: 0 }, checkpoints = [];
        const donorTickStart = donor.describeDiagnostics().tick, recipientTickStart = recipient.describeDiagnostics().tick;
        for (let tick = 0; tick < settings.durationTicks; tick++) {
          field.advance(tick / 1000, 0, world, scent);
          const donorSample = field.sample(world, 'donor', environment.sample(world, scent, 'donor'));
          await donor.stimulate(prepareSensorySnapshot(profile, donorTickStart + tick, { levels: donorSample.levels, features: donorSample.features, reproduction: donorSample.reproduction }, { sex: 'male', matingDrive: 1, receptivity: 0 }));
          const received = field.sample(world, 'recipient', environment.sample(world, scent, 'recipient'));
          peaks.sampledMaleMass = Math.max(peaks.sampledMaleMass, received.observations.olfactoryConcentrations.left.male ?? 0, received.observations.olfactoryConcentrations.right.male ?? 0);
          const packet = prepareSensorySnapshot(profile, recipientTickStart + tick, { levels: condition === 'recipient-no-input' ? {} : { auditory: received.levels.auditory, visual: received.levels.visual } });
          deliveredCurrents += packet.currents.length; await recipient.stimulate(packet);
          const donorResult = await donor.step(1), recipientResult = await recipient.step(1); donorSpikes += donorResult.spikes; recipientSpikes += recipientResult.spikes;
          const donorMotors = await donor.readMotor(), recipientMotors = await recipient.readMotor(); peakDonorWing = Math.max(peakDonorWing, Math.abs(donorMotors.wingLeft), Math.abs(donorMotors.wingRight)); peakRecipientMotor = Math.max(peakRecipientMotor, ...Object.values(recipientMotors).map(Math.abs));
          study.capture(tick, world, scent, new Map([['recipient', received]]), mode);
          for (const delivery of received.observations.communication.deliveries) peaks[delivery.channel] = Math.max(peaks[delivery.channel], delivery.value);
          peaks.chemicalRate = Math.max(peaks.chemicalRate, ...field.emissions().map(value => value.chemicalRate));
          peaks.donorChemicalRate = Math.max(peaks.donorChemicalRate, field.emissions().find(value => value.sender === 'donor')?.chemicalRate ?? 0);
          if (tick % 40 === 0) checkpoints.push({ tick, sample: received.observations.communication, donorMotors, recipientMotors, receptorCount: packet.currents.length });
          world.step(.001, { donor: donorMotors, recipient: recipientMotors }); field.advance((tick + 1) / 1000, .001, world, scent); scent.step(.001, settings.windMPS);
        }
        const counts = recipient.readSpikeCounts(), byId = new Map(Array.from(counts.neuronIds, (id, index) => [id.toString(), index])), sum = ids => ids.reduce((total, id) => total + counts.counts[byId.get(id)], 0);
        const donorAfter = donor.auditWeights(), recipientAfter = recipient.auditWeights(), final = world.bodySnapshot('recipient');
        const row = { mode, condition, neurons: recipient.descriptor().neuronCount, donorSpikes, recipientSpikes, auditoryReceptorSpikes: sum(profile.populations.auditory.map(value => value.id)), visualReceptorSpikes: sum(profile.populations.visual.map(value => value.id)), recipientMotorSpikes: sum(recipientMotorIds), peakDonorWing, peakRecipientMotor, deliveredCurrents, peaks,
          displacementM: Math.hypot(final.position.x - initial.position.x, final.position.z - initial.position.z), initial, donorInitial, final, donorFinal: world.bodySnapshot('donor'), field: scent.stats(), maleParcelMass: scent.particles().filter(value => value.chemical === 'male').reduce((total, value) => total + value.mass, 0), retainedSignals: study.records().length, chemicalRecords: study.records().filter(value => value.channel === 'chemical').slice(-8), maleChemicalRecords: study.records().filter(value => value.channel === 'chemical' && value.detail.startsWith('male:')).slice(-8), transmissions: study.transmissionStats(), donorBefore, donorAfter, recipientBefore, recipientAfter, checkpoints };
        report.trials.push(row); await save();
        if (JSON.stringify(donorBefore) !== JSON.stringify(donorAfter) || JSON.stringify(recipientBefore) !== JSON.stringify(recipientAfter)) throw new Error(`${mode}/${condition}: weights changed.`);
        if (condition === 'source-motors-silenced' && (peakDonorWing !== 0 || peaks.acoustic !== 0 || peaks.visual !== 0 || peaks.airflow !== 0 || peaks.donorChemicalRate !== 0 || row.maleParcelMass !== 0 || peaks.sampledMaleMass !== 0)) throw new Error(`${mode}: communication survived emitter motor ablation.`);
        if (row.maleChemicalRecords.some(value => value.sender !== null)) throw new Error(`${mode}: transported chemical acquired invented sender identity.`);
        if (condition === 'recipient-no-input' && (deliveredCurrents !== 0 || recipientSpikes !== 0 || peakRecipientMotor !== 0)) throw new Error(`${mode}: neural activity survived omitted recipient inputs.`);
        if (condition === 'recipient-receptors-silenced' && (row.auditoryReceptorSpikes !== 0 || row.visualReceptorSpikes !== 0 || peakRecipientMotor !== 0)) throw new Error(`${mode}: activity survived actual receptor ablation.`);
        if (condition === 'recipient-motors-silenced' && (row.recipientMotorSpikes !== 0 || peakRecipientMotor !== 0 || row.displacementM > 1e-8)) throw new Error(`${mode}: active motion survived actual motor ablation.`);
      }
    } finally { await donor.dispose(); await recipient.dispose(); }
    const active = report.trials.find(row => row.mode === mode && row.condition === 'active');
    report.comparisons.push({ mode, actualEmitterWings: active.peakDonorWing > 0, auditoryInputAndSpikes: active.peaks.acoustic > 0 && active.auditoryReceptorSpikes > 0, flashInputAndSpikes: active.peaks.visual > 0 && active.visualReceptorSpikes > 0, airflowDelivered: active.peaks.airflow > 0, chemicalMassDelivered: active.peaks.donorChemicalRate > 0 && active.maleParcelMass > 0 && active.peaks.sampledMaleMass > 0 && active.maleChemicalRecords.length > 0 && active.maleChemicalRecords.every(value => value.sender === null), actualRecipientMotorResponse: active.recipientMotorSpikes > 0 && active.peakRecipientMotor > 0, activeMotionM: active.displacementM });
  }
  report.sourceUnchanged = true;
  for (const [file, expected] of Object.entries(sourceHashes)) if (sha256(await readFile(resolve(root, file))) !== expected) { report.sourceUnchanged = false; throw new Error(`Source changed during assay: ${file}`); }
  report.passed = report.comparisons.every(value => value.actualEmitterWings && value.auditoryInputAndSpikes && value.flashInputAndSpikes && value.airflowDelivered && value.chemicalMassDelivered);
  report.completedUtc = new Date().toISOString(); await save();
  console.log(JSON.stringify({ passed: report.passed, sourceUnchanged: report.sourceUnchanged, sourceFiles: files.size, comparisons: report.comparisons, trials: report.trials.map(row => ({ mode: row.mode, condition: row.condition, wing: row.peakDonorWing, acoustic: row.peaks.acoustic, flash: row.peaks.visual, airflow: row.peaks.airflow, auditorySpikes: row.auditoryReceptorSpikes, visualSpikes: row.visualReceptorSpikes, motorSpikes: row.recipientMotorSpikes, maxMotor: row.peakRecipientMotor, displacementM: row.displacementM })) }, null, 2));
  if (!report.passed) process.exitCode = 1;
} catch (error) { report.error = String(error); report.completedUtc = new Date().toISOString(); await save(); throw error; }
