/** Bounded, normal-gravity SANDBOX courtship assay. No prescribed movement.
 * node --experimental-strip-types scripts/spontaneous-mating-assay.mjs report.json [options]
 * Use --help for options. Negative behavioral outcomes remain valid study reports.
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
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
import { CourtshipObserver, REPRODUCTIVE_MOTOR_THRESHOLD } from '../src/reproduction/observer.ts';
import { ZERO_REPRODUCTIVE_OBSERVATION } from '../src/reproduction/neural.ts';

export const CONDITIONS = Object.freeze(['active', 'no-male-drive', 'unreceptive-female', 'sensory-removed', 'reproductive-receptors-silenced', 'motors-silenced', 'mounted-receptors-silenced', 'drive-dropped', 'female-rejects', 'motors-dropped', 'sockets-disabled']);
const EVENT_KINDS = ['orienting', 'wing-song', 'copulation-attempt', 'mating-start', 'mating-complete', 'mating-end'];
const DEFAULTS = Object.freeze({ mode: 'SANDBOX', start: 'floor-separated', seeds: [20261022, 20261024, 20261025], femaleSeedOffset: 1, offsets: [0, -.00015, .00015], conditions: CONDITIONS, ticks: 10000, hold: 32, prewarm: 0, wind: .0005, ambientLight: null, requireCompletion: false });
const LAMP = Object.freeze({ id: 'courtship-lamp', position: { x: -.004, y: .005, z: .004 }, radius: .015, intensity: 1 });
const SHA = bytes => createHash('sha256').update(bytes).digest('hex');
const peakMotors = () => Object.fromEntries(Object.keys(ZERO_MOTORS).map(channel => [channel, 0]));
const maximum = level => typeof level === 'number' ? level : Math.max(level?.left ?? 0, level?.right ?? 0);
const sum = values => values.reduce((total, value) => total + value, 0);

const HELP = `Usage: node --experimental-strip-types scripts/spontaneous-mating-assay.mjs REPORT.json [options]
  --mode SANDBOX|SCIENTIFIC          Scientific uses every full source cell and unchanged edges; male anatomy is a disclosed proxy
  --start floor-separated|ground-contact|mounted  Explicit imposed initial pose; only floor-separated is spontaneous evidence
  --seeds 20261022,20261024,20261025   Independent male seeds; female seed = male + 1
  --female-seed-offset 1              Female seed offset; use -1 with male 20261025 for UI female 20261024
  --offsets 0,-0.00015,0.00015         Male Z offsets from UI pair preset (metres; cartesian product with seeds)
  --conditions ${CONDITIONS.join(',')}
  --ticks 10000                      Neural milliseconds per trial (1..60000)
  --hold 32                          Actual sensory sampling interval, in neural ms (1..32; use 8 for comparison)
  --prewarm [10]                     Field-only prewarm in seconds; default 0; flag alone means 10
  --wind 0.0005                      X wind in m/s, matching UI default
  --ambient-light 1                  Override ambient illumination; default uses UI environment + physical pair lamp
  --require-completion               Fail if no active trial emits mating-complete
  --help                            Show this help without running an assay

Defaults run 9 starting cases x ${CONDITIONS.length} conditions at 10 neural seconds each.
For 6 starting cases use --offsets 0,0.00015 with the 3 default seeds.
Every hard negative completion fails after its evidence is saved. Mounted-receptors-silenced is an exploratory
ablation: its outcome is retained without requiring a failure or success. A negative active result is valid
unless --require-completion is specified. Reports are study exports and cannot restore learned state.`;

const finite = (value, name, lower, upper) => {
  const number = Number(value); if (!Number.isFinite(number) || number < lower || number > upper) throw new Error(`${name} must be finite in ${lower}..${upper}`); return number;
};
const integer = (value, name, lower, upper) => { const number = finite(value, name, lower, upper); if (!Number.isSafeInteger(number)) throw new Error(`${name} must be an integer`); return number; };

export function parseArguments(args) {
  const options = { ...DEFAULTS, seeds: [...DEFAULTS.seeds], offsets: [...DEFAULTS.offsets], conditions: [...CONDITIONS] };
  let destination;
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (token === '--help' || token === '-h') return { help: true };
    if (token === '--require-completion') { options.requireCompletion = true; continue; }
    if (!token.startsWith('--')) { if (destination) throw new Error(`Unexpected positional argument: ${token}`); destination = token; continue; }
    const equal = token.indexOf('='), key = equal >= 0 ? token.slice(2, equal) : token.slice(2);
    let value = equal >= 0 ? token.slice(equal + 1) : undefined;
    if (value === undefined && key === 'prewarm' && (args[index + 1] === undefined || args[index + 1].startsWith('--'))) value = '10';
    if (value === undefined) { value = args[++index]; if (value === undefined || value.startsWith('--')) throw new Error(`Missing --${key} value`); }
    const list = () => { const result = value.split(','); if (!result.length || result.some(item => !item.trim())) throw new Error(`Empty --${key} item`); return result; };
    if (key === 'mode') { if (!['SANDBOX', 'SCIENTIFIC'].includes(value)) throw new Error('Unknown --mode'); options.mode = value; }
    else if (key === 'start') { if (!['floor-separated', 'ground-contact', 'mounted'].includes(value)) throw new Error('Unknown --start'); options.start = value; }
    else if (key === 'seeds') options.seeds = [...new Set(list().map(item => integer(item, 'seed', 0, 4294967294)))];
    else if (key === 'offsets') options.offsets = [...new Set(list().map(item => finite(item, 'offset m', -.005, .005)))];
    else if (key === 'conditions') { options.conditions = [...new Set(list())]; if (options.conditions.some(condition => !CONDITIONS.includes(condition))) throw new Error(`Unknown condition; choose ${CONDITIONS.join(', ')}`); }
    else if (key === 'female-seed-offset') options.femaleSeedOffset = integer(value, 'female seed offset', -1000, 1000);
    else if (key === 'ticks') options.ticks = integer(value, 'ticks', 1, 60000);
    else if (key === 'hold') options.hold = integer(value, 'sensory hold', 1, 32);
    else if (key === 'prewarm') options.prewarm = finite(value.replace(/s$/, ''), 'field prewarm seconds', 0, 120);
    else if (key === 'wind') options.wind = finite(value, 'wind X m/s', -.01, .01);
    else if (key === 'ambient-light') options.ambientLight = finite(value, 'ambient illumination', 0, 1);
    else throw new Error(`Unknown option --${key}`);
  }
  if (!destination) throw new Error('Expected report JSON path; use --help for usage');
  for (const seed of options.seeds) integer(seed + options.femaleSeedOffset, 'derived female seed', 0, 4294967295);
  return { options, destination: resolve(destination) };
}

async function sourceHashes() {
  const root = new URL('../', import.meta.url), runtime = (await readdir(new URL('src/', root), { recursive: true })).filter(file => /\.(?:ts|css)$/.test(file)).map(file => `src/${file.replaceAll('\\', '/')}`);
  const files = [...runtime, 'package.json', 'package-lock.json', 'scripts/spontaneous-mating-assay.mjs'].sort();
  return Object.fromEntries(await Promise.all(files.map(async file => [file, SHA(await readFile(new URL(file, root)))])));
}

/** Pin every transitive local import actually loaded by this headless assay.
 * UI/replay files are still inventoried, but unrelated concurrent UI edits do
 * not invalidate an experiment that never imports or executes those modules.
 */
async function assayDependencyFiles() {
  const root = fileURLToPath(new URL('../', import.meta.url)), seen = new Set(['package.json', 'package-lock.json']);
  const visit = async file => {
    if (seen.has(file)) return; seen.add(file);
    const source = await readFile(resolve(root, file), 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s+|\bimport\s*)['"](\.[^'"]+)['"]/g)) {
      const target = relative(root, resolve(root, dirname(file), match[1])).replaceAll('\\', '/');
      if (/\.(?:ts|mjs)$/.test(target)) await visit(target);
    }
  };
  await visit('scripts/spontaneous-mating-assay.mjs'); return [...seen].sort();
}

let scientificAssets;
async function loadScientific() {
  if (!scientificAssets) scientificAssets = (async () => {
    const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
    const graphHash = SHA(bytes); if (graphHash !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c') throw new Error('Full scientific graph hash mismatch');
    const annotationsBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
    if (SHA(annotationsBytes) !== '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37') throw new Error('Scientific annotation hash mismatch');
    const graph = decodeGraph(Uint8Array.from(bytes).buffer), annotations = JSON.parse(annotationsBytes.toString('utf8'));
    return { graph, graphHash, profile: buildAnnotatedReceptorProfile(annotations, graph), groups: buildScientificMotorProfile(annotations, graph).motorGroups };
  })();
  return scientificAssets;
}

/** One fresh two-brain trial; all world actions are acknowledged neural motors or passive physics. */
export async function runSpontaneousMatingCase({ seed, offset, condition, ticks, hold, prewarm, wind, ambientLight = null, femaleSeedOffset = 1, mode = 'SANDBOX', start = 'floor-separated', onFrame }) {
  const started = performance.now(), scientific = mode === 'SCIENTIFIC' ? await loadScientific() : null, world = new WorldPhysics(), scent = new ParticleScentField({ seed });
  const environment = new WorldSensorEnvironment(ambientLight === null ? {} : { ambientLight }); environment.setLight(LAMP);
  const windVector = { x: wind, y: 0, z: 0 };
  const malePosition = start === 'mounted' ? { x: -.0033, y: .00185, z: .004 + offset } : start === 'ground-contact' ? { x: -.0053, y: .0007, z: .004 + offset } : { x: -.0058, y: .0007, z: .004 + offset };
  world.spawn({ id: 'male', sex: 'male', birthMode: mode, structureSeed: seed, position: malePosition });
  world.spawn({ id: 'female', sex: 'female', birthMode: mode, structureSeed: seed + femaleSeedOffset, position: { x: -.003, y: .0007, z: .004 } });
  const initial = world.bodies(), initialGeometry = courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female'));
  if (start === 'floor-separated' && (initialGeometry.inContact || world.contactObservations('male').some(contact => contact.other.id === 'female'))) throw new Error('Initial physical pair must be separated, never placed mounted');
  scent.paint('male', 'male', 1); scent.paint('female', 'female', 1);
  // Field-only prewarm is an explicitly reported initial-condition comparison.
  let remainingPrewarm = prewarm;
  while (remainingPrewarm > 1e-12) { const dt = Math.min(.02, remainingPrewarm); for (const body of world.bodies()) scent.updateFlyPosition(body.fly.id, body.position); scent.step(dt, windVector); remainingPrewarm -= dt; }
  const profile = scientific?.profile ?? buildSandboxReceptorProfile(), groups = scientific?.groups ?? sandboxMotorGroups(), motorIndices = [...new Set(groups.flatMap(group => [...group.positive, ...group.negative]))];
  const brains = new Map(), beforeAudits = {}, silenced = {}, initialNeural = {}, finalNeural = {}, failures = [];
  const observer = new CourtshipObserver({ mode: () => mode, minimumBoutMs: 1000 }), samples = new Map(), path = [];
  const motorPeak = { male: peakMotors(), female: peakMotors() }, cuePeak = { male: {}, female: {} }, eventCounts = Object.fromEntries(EVENT_KINDS.map(kind => [kind, 0])), completeEvents = [];
  let sampledAtTick = null, samplingBoundaries = 0, mutualContactFrames = 0, strictGeometryFrames = 0, genitalCueFrames = 0, mountedCueFrames = 0, currentGateDurationMs = 0, longestContinuousMatingMs = 0, previousGate = false;
  let mountFrames = 0, firstMatingTick = null, interventionTick = null, firstDetachedAfterInterventionTick = null;
  try {
    for (const sex of ['male', 'female']) {
      const brain = scientific ? new ScientificBackend(scientific.graph, { motorGroups: groups }) : new SandboxBackend(); brains.set(sex, brain);
      await brain.initialize({ seed: seed + (sex === 'female' ? femaleSeedOffset : 0), tickMs: 1 }); brain.installReproductionProfile(profile);
      await brain.configureReproduction({ sex, matingDrive: sex === 'male' && condition !== 'no-male-drive' ? .8 : 0, receptivity: sex === 'female' && condition !== 'unreceptive-female' ? 1 : 0 });
      const readout = await brain.readReproduction(), descriptor = brain.describeDiagnostics(0);
      initialNeural[sex] = { state: readout, descriptor: { neurons: descriptor.neuronCount, edges: descriptor.edgeCount, scope: descriptor.scope, engine: descriptor.engine } };
      beforeAudits[sex] = brain.auditWeights();
      const neuronIds = condition === 'motors-silenced' ? motorIndices.map(index => brain.neuronIdAt(index)) : condition === 'reproductive-receptors-silenced' ? [...new Set(Object.values(readout.pools).flat())] : condition === 'mounted-receptors-silenced' ? readout.pools.mountedContact : [];
      if (['reproductive-receptors-silenced', 'mounted-receptors-silenced', 'motors-silenced'].includes(condition) && !neuronIds.length) throw new Error(`Empty silencing target population for ${condition}`);
      silenced[sex] = [...neuronIds];
      for (const id of neuronIds) await brain.perturb({ kind: 'silence', id, value: 1, ticks });
    }
    if (brains.get('male') === brains.get('female')) throw new Error('Independent brains required');
    for (let tick = 0; tick < ticks; tick++) {
      if (firstMatingTick !== null && interventionTick === null && tick >= firstMatingTick + 100 && ['drive-dropped', 'female-rejects', 'motors-dropped'].includes(condition)) {
        interventionTick = tick;
        if (condition === 'drive-dropped') await brains.get('male').configureReproduction({ sex: 'male', matingDrive: 0, receptivity: 0 });
        if (condition === 'female-rejects') await brains.get('female').configureReproduction({ sex: 'female', matingDrive: 0, receptivity: 0 });
        if (condition === 'motors-dropped') for (const [id, brain] of brains) for (const index of motorIndices) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: ticks - tick });
      }
      if (tick % hold === 0) {
        samplingBoundaries++; sampledAtTick = tick;
        for (const [id, brain] of brains) {
          const sample = environment.sample(world, scent, id); samples.set(id, sample);
          for (const [name, value] of Object.entries(sample.reproduction)) cuePeak[id][name] = Math.max(cuePeak[id][name] ?? 0, maximum(value));
          const packet = condition === 'sensory-removed' ? { levels: {}, features: {}, reproduction: ZERO_REPRODUCTIVE_OBSERVATION } : { levels: sample.levels, features: sample.features, reproduction: sample.reproduction };
          await brain.stimulate(prepareSensorySnapshot(profile, tick, packet, brain.readReproductiveConfig()));
        }
      }
      const motors = {}, activity = {};
      for (const [id, brain] of brains) {
        const frame = await brain.step(1); if (frame.firstTick !== tick || frame.lastTick !== tick + 1) throw new Error('Exact acknowledged neural tick mismatch');
        motors[id] = frame.motors; activity[id] = brain.readReproductiveActivity();
        for (const [channel, value] of Object.entries(frame.motors)) motorPeak[id][channel] = Math.max(motorPeak[id][channel], Math.abs(value));
      }
      if (condition !== 'sockets-disabled') world.setReproductiveActivity(activity); world.step(.001, motors);
      if (world.mounts().length) mountFrames++;
      if (interventionTick !== null && firstDetachedAfterInterventionTick === null && !world.mounts().length) firstDetachedAfterInterventionTick = tick;
      for (const body of world.bodies()) scent.updateFlyPosition(body.fly.id, body.position); scent.step(.001, windVector);
      observer.observe(tick + 1, world, condition === 'sensory-removed' ? undefined : samples, activity);
      if (onFrame) await onFrame({ tick: tick + 1, world, brains, motors, activity, observer, samples });
      const male = world.bodySnapshot('male'), female = world.bodySnapshot('female'), geometry = courtshipGeometry(male, female);
      const mutualContact = world.contactObservations('male').some(contact => contact.other.kind === 'fly' && contact.other.id === 'female') && world.contactObservations('female').some(contact => contact.other.kind === 'fly' && contact.other.id === 'male');
      if (mutualContact) mutualContactFrames++; if (geometry.inContact) strictGeometryFrames++;
      if (samples.get('male').reproduction.genitalContact > 0) genitalCueFrames++;
      if (samples.get('male').reproduction.mountedContact > 0) mountedCueFrames++;
      const activeGate = observer.stats().activeMatings > 0; currentGateDurationMs = activeGate ? previousGate ? currentGateDurationMs + 1 : 0 : 0; previousGate = activeGate;
      if (activeGate && firstMatingTick === null) firstMatingTick = tick + 1;
      longestContinuousMatingMs = Math.max(longestContinuousMatingMs, currentGateDurationMs);
      for (const event of observer.events()) if (event.tick === tick + 1 && Object.hasOwn(eventCounts, event.kind)) { eventCounts[event.kind]++; if (event.kind === 'mating-complete') completeEvents.push(event); }
      if (tick === 0 || (tick + 1) % 100 === 0 || tick === ticks - 1) path.push({ tick: tick + 1, sensorySampleTick: sampledAtTick, sensoryDeliveryEnabled: condition !== 'sensory-removed', bodies: [male, female], geometry, mutualContact, activeMatingGate: activeGate, currentGateDurationMs,
        acknowledgedReproductiveActivity: activity, physicalMounts: world.mounts(), heldSensory: Object.fromEntries([...samples].map(([id, sample]) => [id, { levels: sample.levels, features: sample.features, reproduction: sample.reproduction, acousticWingActivity: sample.observations.acousticWingActivity }])) });
    }
    for (const [id, brain] of brains) {
      const counts = brain.readSpikeCounts(), readout = await brain.readReproduction(), byId = new Map([...counts.neuronIds].map((value, index) => [String(value), index]));
      const countIds = ids => sum(ids.map(neuronId => counts.counts[byId.get(neuronId)]));
      const afterAudit = brain.auditWeights(), beforeAudit = beforeAudits[id];
      const weightAuditPassed = beforeAudit.changedSynapses === 0 && beforeAudit.baselineHash === beforeAudit.workingHash && afterAudit.changedSynapses === 0 && afterAudit.baselineHash === beforeAudit.baselineHash && afterAudit.workingHash === beforeAudit.workingHash;
      finalNeural[id] = { state: readout, exactTick: counts.tick, totalSpikes: sum([...counts.counts]), motorSpikes: sum(motorIndices.map(index => counts.counts[index])),
        reproductivePoolSpikes: Object.fromEntries(Object.entries(readout.pools).map(([name, ids]) => [name, countIds(ids)])), reproductiveStateSpikes: Object.fromEntries(Object.entries(readout.statePools).map(([name, ids]) => [name, countIds(ids)])),
        silencedNeuronIds: silenced[id], silencedNeuronSpikes: countIds(silenced[id]), beforeWeightAudit: beforeAudit, afterWeightAudit: afterAudit, weightAuditPassed };
      if (!weightAuditPassed) failures.push(`${id}: baseline or working neural weights changed`);
      if (finalNeural[id].silencedNeuronSpikes !== 0) failures.push(`${id}: silenced target neurons spiked`);
    }
    if (condition === 'motors-silenced' && (finalNeural.male.motorSpikes || finalNeural.female.motorSpikes || Object.values(motorPeak).some(peaks => Object.values(peaks).some(value => value !== 0)))) failures.push('Motor-removal condition produced motor spikes or output');
    if (!['active', 'mounted-receptors-silenced'].includes(condition) && eventCounts['mating-complete'] > 0) failures.push(`Hard negative ${condition} completed the mating observer gate`);
    if (interventionTick !== null && firstDetachedAfterInterventionTick === null) failures.push('Motor socket failed to release after imposed withdrawal/rejection');
    return { mode, start, sourceGraphHash: scientific?.graphHash ?? null, seed, femaleSeed: seed + femaleSeedOffset, offsetM: offset, condition, neuralTicks: ticks, simulatedSeconds: ticks / 1000, wallSeconds: (performance.now() - started) / 1000,
      initial, final: world.bodies(), initialGeometry, finalGeometry: courtshipGeometry(world.bodySnapshot('male'), world.bodySnapshot('female')), gravityMPS2: -world.engine.gravity.y / 1000,
      samplingBoundaries, sensorySamplingHoldMs: hold, fieldPrewarmSeconds: prewarm, windMPS: windVector, physicalLamp: LAMP, ambientLightOverride: ambientLight,
      mutualContactFrames, strictMatingGeometryFrames: strictGeometryFrames, heldGenitalCueFrames: genitalCueFrames, heldMountedCueFrames: mountedCueFrames, longestContinuousMatingMs, mountFrames, firstMatingTick, interventionTick, firstDetachedAfterInterventionTick,
      completed: eventCounts['mating-complete'] > 0, eventCounts, completionEvents: completeEvents, retainedEvents: observer.events(), observerDroppedEvents: observer.stats().dropped,
      cuePeak, motorPeak, initialNeural, neural: finalNeural, failures, path };
  } finally { for (const brain of brains.values()) await brain.dispose(); }
}

export async function main(args = process.argv.slice(2)) {
  const parsed = parseArguments(args); if (parsed.help) { console.log(HELP); return; }
  const { options, destination } = parsed, started = performance.now();
  const report = { schema: 1, assay: `${options.start} ${options.mode} pair: physical sensors -> independent LIF brains -> actual motor spikes -> normal-gravity sockets/bodies -> strict mating observer`, status: 'running', startedUtc: new Date().toISOString(), completedUtc: null, nodeVersion: process.version,
    settings: { ...options, tickMs: 1, worldCommitSeconds: .001, pathSampleIntervalMs: 100, maleStart: { x: -.0058, y: .0007, z: '0.004 + offsetM' }, femaleStart: { x: -.003, y: .0007, z: .004 }, seedPolicy: 'Each --seeds entry is the male seed; the independent female uses male seed + femaleSeedOffset (default +1; -1 available for UI spawn-order comparison). Both seeds are reported per trial.', maleDrive: .8, femaleReceptivity: 1, sexCueEmissionArbitraryMassPerSecond: 1, minimumBoutMs: 1000, reproductiveMotorThreshold: REPRODUCTIVE_MOTOR_THRESHOLD },
    interpretation: 'Bounded engineering observation, not biological copulation. No body steering, pose placement after spawning, artificial attraction, direct motor overrides, learning, or runtime behavior scripts. Fixed tarsal physics sockets engage only with actual reproductive motor outputs, measured drive/receptivity activity and mutual rear-proximity contact; release on lost neural activity/drive/rejection. Initial poses and physiological settings plus named withdrawal/silencing controls are imposed and explicitly recorded. Mounted and ground-contact starts are operator-placed proxy tests, never spontaneous evidence. Full SCIENTIFIC preserves the source female brain, lacks male/VNC reconstruction and uses explicitly assumed afferent and actual-source-motor mappings. Song is a motor-wing envelope, not pulse/sine acoustics.',
    timing: 'Each actual sensory boundary supplies a held input packet. Each subsequent 1 ms brain acknowledgement supplies that exact frame\'s motor outputs and ReproductiveActivity. World then field then observer commit once per frame. Held sensor snapshots are never relabeled as fresh mid-batch observations.',
    sourceHashes: await sourceHashes(), sourceHashesAtEnd: null, assayDependencyFiles: await assayDependencyFiles(), unrelatedSourceChanges: [], rows: [], summary: null, error: null };
  await mkdir(dirname(destination), { recursive: true });
  const save = async () => { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(destination, JSON.stringify(report, null, 2) + '\n'); };
  const summarize = () => {
    const active = report.rows.filter(row => row.condition === 'active');
    return { plannedTrials: options.seeds.length * options.offsets.length * options.conditions.length, trials: report.rows.length, activeTrials: active.length, activeCompletions: active.filter(row => row.completed).length,
      totalMatingCompleteEvents: sum(report.rows.map(row => row.eventCounts['mating-complete'])), hardNegativeCompletions: report.rows.filter(row => !['active', 'mounted-receptors-silenced'].includes(row.condition) && row.completed).length,
      mountedAblationCompletions: report.rows.filter(row => row.condition === 'mounted-receptors-silenced' && row.completed).length, allWeightAuditsPassed: report.rows.every(row => Object.values(row.neural).every(neural => neural.weightAuditPassed)),
      maximumContinuousMatingMs: Math.max(0, ...report.rows.map(row => row.longestContinuousMatingMs)) };
  };
  await save();
  try {
    for (const seed of options.seeds) for (const offset of options.offsets) for (const condition of options.conditions) {
      report.currentCase = { seed, offsetM: offset, condition }; await save();
      const row = await runSpontaneousMatingCase({ ...options, seed, offset, condition }); report.rows.push(row); report.summary = summarize(); await save();
      console.log(JSON.stringify({ trial: report.rows.length, seed, offsetM: offset, condition, completed: row.completed, events: row.eventCounts, longestMs: row.longestContinuousMatingMs, mutualContactFrames: row.mutualContactFrames, strictGeometryFrames: row.strictMatingGeometryFrames, weightAuditsPassed: Object.values(row.neural).every(neural => neural.weightAuditPassed), wallSeconds: Number(row.wallSeconds.toFixed(2)) }));
      if (row.failures.length) throw new Error(row.failures.join('; '));
    }
    report.sourceHashesAtEnd = await sourceHashes();
    const changed = [...new Set([...Object.keys(report.sourceHashes), ...Object.keys(report.sourceHashesAtEnd)])].filter(file => report.sourceHashes[file] !== report.sourceHashesAtEnd[file]);
    report.unrelatedSourceChanges = changed.filter(file => !report.assayDependencyFiles.includes(file));
    const changedDependencies = changed.filter(file => report.assayDependencyFiles.includes(file));
    if (changedDependencies.length) throw new Error(`Assay dependency files changed during the experiment; rerun against a frozen dependency checkpoint: ${changedDependencies.join(', ')}`);
    report.summary = summarize();
    if (options.requireCompletion && !report.summary.activeCompletions) throw new Error('No active trial completed the spontaneous modeled mating gate');
    report.status = 'complete'; report.completedUtc = new Date().toISOString(); report.currentCase = null; await save();
    console.log(JSON.stringify({ status: report.status, ...report.summary, report: destination }));
  } catch (error) {
    report.status = 'failed'; report.completedUtc = new Date().toISOString(); report.error = error instanceof Error ? error.message : String(error); report.summary = summarize(); report.sourceHashesAtEnd ??= await sourceHashes(); await save(); throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
