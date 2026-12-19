/** Normal-gravity physical pair assay; no controller or authored trajectory.
 * node --experimental-strip-types scripts/courtship-assay.mjs report.json [--sandbox-only]
 * Negative behavior outcomes are evidence, not test-process failures.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { sandboxMotorGroups } from '../src/brain/sandbox.ts';
import { buildSandboxReceptorProfile, buildAnnotatedReceptorProfile } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { WorldSensorEnvironment, courtshipGeometry } from '../src/mapping/world-sensors.ts';
import { WorldPhysics, ZERO_MOTORS } from '../src/world/physics.ts';
import { ParticleScentField } from '../src/world/scent.ts';
import { prepareSensorySnapshot } from '../src/runtime/sensory-delivery.ts';
import { CourtshipObserver } from '../src/reproduction/observer.ts';
import { ZERO_REPRODUCTIVE_OBSERVATION } from '../src/reproduction/neural.ts';

const seed = 20261022, wind = { x: 0, y: 0, z: 0 }, conditions = ['active', 'no-male-drive', 'unreceptive-female', 'sensory-removed', 'motors-silenced'];
const geometries = ['floor-rear-approach', 'operator-placed-mounted', 'operator-aligned-mounted', 'operator-mounted-dark', 'operator-ground-rear-contact'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceFiles = ['src/brain/backends.ts', 'src/brain/sandbox.ts', 'src/reproduction/neural.ts', 'src/reproduction/observer.ts', 'src/mapping/world-sensors.ts', 'src/world/physics.ts', 'src/runtime/sensory-delivery.ts', 'scripts/courtship-assay.mjs'];
const maxLevel = level => typeof level === 'number' ? level : Math.max(level.left, level.right);
const motorPeak = () => Object.fromEntries(Object.keys(ZERO_MOTORS).map(key => [key, 0]));

async function trial(mode, geometry, condition, scientific) {
  const at = performance.now(), ticks = mode === 'SANDBOX' ? 2000 : 250, world = new WorldPhysics();
  const maleStart = geometry === 'operator-aligned-mounted' || geometry === 'operator-mounted-dark' ? { x: 0, y: .00181, z: 0 } : geometry === 'operator-ground-rear-contact' ? { x: -.0023, y: .00061, z: 0 } : geometry === 'operator-placed-mounted' ? { x: -.0003, y: .00165, z: 0 } : { x: -.003, y: .00061, z: .00025 };
  world.spawn({ id: 'male', sex: 'male', birthMode: mode, structureSeed: seed, position: maleStart });
  world.spawn({ id: 'female', sex: 'female', birthMode: mode, structureSeed: seed + 1, position: { x: 0, y: .00061, z: 0 } });
  const environment = new WorldSensorEnvironment({ ambientLight: geometry === 'operator-mounted-dark' ? 0 : 1 }), scent = new ParticleScentField({ seed });
  scent.paint('male', 'male', 1); scent.paint('female', 'female', 1);
  // Transport prewarm does not move either fly or advance neural time.
  for (let i = 0; i < 500; i++) { for (const body of world.bodies()) scent.updateFlyPosition(body.fly.id, body.position); scent.step(.02, wind); }
  const profile = mode === 'SANDBOX' ? buildSandboxReceptorProfile() : scientific.sensory;
  const motorGroups = mode === 'SANDBOX' ? sandboxMotorGroups() : scientific.motor.motorGroups;
  const brains = new Map();
  for (const sex of ['male', 'female']) {
    const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(scientific.graph, { motorGroups });
    await brain.initialize({ seed: seed + (sex === 'female' ? 1 : 0), tickMs: 1 }); brain.installReproductionProfile(profile);
    await brain.configureReproduction({ sex, matingDrive: sex === 'male' && condition !== 'no-male-drive' ? 1 : 0, receptivity: sex === 'female' && condition !== 'unreceptive-female' ? 1 : 0 });
    if (condition === 'motors-silenced') for (const group of motorGroups) for (const index of [...group.positive, ...group.negative]) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks });
    brains.set(sex, brain);
  }
  const initial = world.bodies(), initialGeometry = courtshipGeometry(...initial), observer = new CourtshipObserver({ mode: () => mode });
  const peak = { male: motorPeak(), female: motorPeak() }, cuePeak = { male: {}, female: {} }, samples = new Map(), path = [];
  let mutualContactFrames = 0, genitalCueFrames = 0, geometryFrames = 0;
  for (let tick = 0; tick < ticks; tick++) {
    if (tick % 20 === 0) {
      for (const [id, brain] of brains) {
        const sample = environment.sample(world, scent, id); samples.set(id, sample);
        for (const [name, value] of Object.entries(sample.reproduction)) cuePeak[id][name] = Math.max(cuePeak[id][name] ?? 0, maxLevel(value));
        const packet = condition === 'sensory-removed' ? { levels: {}, reproduction: ZERO_REPRODUCTIVE_OBSERVATION } : { levels: sample.levels, features: sample.features, reproduction: sample.reproduction };
        await brain.stimulate(prepareSensorySnapshot(profile, tick, packet, brain.readReproductiveConfig()));
      }
    }
    const motors = {}, activity = {};
    for (const [id, brain] of brains) { const result = await brain.step(1); if (result.lastTick !== tick + 1) throw new Error('Neural tick mismatch'); motors[id] = result.motors; activity[id] = brain.readReproductiveActivity(); for (const [name, value] of Object.entries(result.motors)) peak[id][name] = Math.max(peak[id][name], Math.abs(value)); }
    world.step(.001, motors);
    for (const body of world.bodies()) scent.updateFlyPosition(body.fly.id, body.position); scent.step(.001, wind);
    const geometryNow = courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female'));
    if (world.contactObservations('male').some(contact => contact.other.id === 'female')) mutualContactFrames++;
    if (samples.get('male').reproduction.genitalContact > 0) genitalCueFrames++;
    if (geometryNow.inContact) geometryFrames++;
    observer.observe(tick + 1, world, samples, activity);
    if (tick % 100 === 99 || tick === ticks - 1) path.push({ tick: tick + 1, bodies: world.bodies(), geometry: geometryNow, activity });
  }
  const neural = {};
  for (const [id, brain] of brains) { const counts = brain.readSpikeCounts(); neural[id] = { state: await brain.readReproduction(), totalSpikes: counts.counts.reduce((sum, count) => sum + count, 0), motorSpikes: motorGroups.reduce((sum, group) => sum + [...group.positive, ...group.negative].reduce((total, index) => total + counts.counts[index], 0), 0), weightAudit: brain.auditWeights() }; if (neural[id].weightAudit.changedSynapses) throw new Error('Assay changed weights'); await brain.dispose(); }
  if (condition === 'motors-silenced' && (neural.male.motorSpikes || neural.female.motorSpikes || Object.values(peak).some(value => Object.values(value).some(Boolean)))) throw new Error('Motor removal failed');
  return { mode, geometry, condition, seed, neuralTicks: ticks, simulatedSeconds: ticks / 1000, initial, final: world.bodies(), initialGeometry, finalGeometry: courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female')), mutualContactFrames, genitalCueFrames, strictMatingGeometryFrames: geometryFrames, cuePeak, motorPeak: peak, neural, events: observer.events(), eventCounts: Object.fromEntries(['orienting', 'wing-song', 'copulation-attempt', 'mating-start', 'mating-end'].map(kind => [kind, observer.events().filter(event => event.kind === kind).length])), path, wallSeconds: (performance.now() - at) / 1000 };
}

const destination = process.argv[2]; if (!destination) throw new Error('Expected report path');
const report = { schema: 1, assay: 'Physical sensory -> fixed1ms LIF -> actual motor spike decoder -> normal-gravity body; independent pair brains', startedUtc: new Date().toISOString(), limitations: 'Bounded engineering assay, not biological reproduction. Mounted initial pose is explicitly operator placed, never spontaneous mounting. Song is neural wing-activity envelope, not pulse/sine acoustics. Scientific sex physiology is a gain/recruitment proxy on the unchanged female brain; matching outputs across sexes do not establish native male or female circuits. Behavioral failures are retained.', sourceHashes: Object.fromEntries(await Promise.all(sourceFiles.map(async path => [path, sha(await readFile(path))]))), graphHash: null, rows: [], status: 'running' };
await mkdir(dirname(resolve(destination)), { recursive: true });
let scientific;
if (!process.argv.includes('--sandbox-only')) { const bytes = await readFile('public/data/fafb-783/graph.bin'); report.graphHash = sha(bytes); if (report.graphHash !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c') throw new Error('Source hash mismatch'); const graph = decodeGraph(Uint8Array.from(bytes).buffer), annotations = JSON.parse(await readFile('public/data/fafb-783/annotations.json', 'utf8')); scientific = { graph, sensory: buildAnnotatedReceptorProfile(annotations, graph), motor: buildScientificMotorProfile(annotations, graph) }; }
for (const mode of scientific ? ['SANDBOX', 'SCIENTIFIC'] : ['SANDBOX']) for (const geometry of geometries) for (const condition of conditions) {
  const row = await trial(mode, geometry, condition, scientific); report.rows.push(row); await writeFile(resolve(destination), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ mode, geometry, condition, events: row.eventCounts, contacts: row.mutualContactFrames, genitalCueFrames: row.genitalCueFrames, strictGeometryFrames: row.strictMatingGeometryFrames, maleWing: row.motorPeak.male.wingLeft, maleReproductive: row.motorPeak.male.reproductive, femaleReproductive: row.motorPeak.female.reproductive }));
}
report.status = 'complete'; report.completedUtc = new Date().toISOString(); await writeFile(resolve(destination), JSON.stringify(report, null, 2));
