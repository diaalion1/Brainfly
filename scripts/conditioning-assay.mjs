/** Actual sensory -> LIF -> motor -> physical joint conditioning assay.
 * node --experimental-strip-types scripts/conditioning-assay.mjs report.json [--screen]
 * All cue/reward schedules are operator experiments; no schedule enters a body.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { buildTrainingProtocol } from '../src/training/cues.ts';
import { SessionTraining } from '../src/training/session.ts';
import { WorldPhysics } from '../src/world/physics.ts';
import { nearestSpikeEligibility } from '../src/brain/plasticity.ts';

export const CONDITIONING_SETTINGS = Object.freeze({ tickMs: 1, trialTicks: 500, probeTicks: 500, washoutTicks: 1000,
  trainingTrials: 12, intensity: .8, strength: .8, developmentSeeds: [20261023], heldOutSeeds: [7, 42, 20261024], heldOutIntensities: [.65, .9] });
export const CONDITIONING_CONDITIONS = Object.freeze(['paired', 'cue-only', 'sugar-only', 'unpaired', 'reward-zero', 'gate-zero', 'sugar-input-silenced', 'cue-input-silenced', 'feeding-path-silenced', 'motor-silenced']);
const motorIndices = [4084, 4085, 4086, 4087, 4088, 4089];
const range = (start, count) => Array.from({ length: count }, (_, offset) => start + offset);

export async function runConditioningCase({ seed = 20261023, condition = 'paired', trials = CONDITIONING_SETTINGS.trainingTrials,
  intensity = CONDITIONING_SETTINGS.intensity, strength = CONDITIONING_SETTINGS.strength, physical = true, cueType = 'light', retrain = false } = {}) {
  if (!CONDITIONING_CONDITIONS.includes(condition)) throw new Error('Unknown conditioning control');
  const started = performance.now(), brain = new SandboxBackend(), profile = buildSandboxReceptorProfile();
  await brain.initialize({ seed, tickMs: 1 });
  const session = new SessionTraining(brain, { flyId: 'fly', tickMs: 1, readTick: () => brain.describeDiagnostics(0).tick });
  const world = physical ? new WorldPhysics() : null;
  world?.spawn({ id: 'fly', sex: 'female', birthMode: 'SANDBOX', structureSeed: seed, position: { x: 0, y: .00061, z: 0 } });
  const controls = { cueType, intensity, outcome: 'sugar', strength, dopamine: 1, windowTicks: CONDITIONING_SETTINGS.trialTicks };
  const protocol = buildTrainingProtocol(profile, controls), baseline = brain.auditWeights();
  const sums = counts => ({ visual: profile.populations.visual.reduce((sum, cell) => sum + counts[Number(cell.id) - 1], 0),
    gustatory: profile.populations.gustatory.reduce((sum, cell) => sum + counts[Number(cell.id) - 1], 0),
    cueRelay: range(cueType === 'light' ? 3736 : 3756, 8).reduce((sum, index) => sum + counts[index], 0), feedingRelay: range(3744, 4).reduce((sum, index) => sum + counts[index], 0),
    proboscisMotor: motorIndices.reduce((sum, index) => sum + counts[index], 0) });
  const step = async ticks => {
    const samples = [];
    for (let offset = 0; offset < ticks; offset++) {
      const result = await brain.step(1); session.observeMotor(result.motors); world?.step(.001, { fly: result.motors });
      const fired = brain.readCurrentSpikes();
      samples.push({ proboscis: result.motors.proboscis, joint: world?.bodySnapshot('fly').joints[11] ?? null,
        cueTick: fired.includes(cueType === 'light' ? 3736 : 3756) ? result.lastTick : null, feedingTick: fired.includes(3744) ? result.lastTick : null });
    }
    return samples;
  };
  const washout = async () => { await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: [] }); await step(CONDITIONING_SETTINGS.washoutTicks); };
  const run = async spec => {
    const start = brain.describeDiagnostics(0).tick, before = sums(brain.readSpikeCounts().counts);
    await session.startProtocol({ ...spec, tick: start });
    const cue = await step(Math.floor(spec.windowTicks / 2)); await session.advancePhase(brain.describeDiagnostics(0).tick);
    const outcome = await step(spec.windowTicks - cue.length), history = brain.readPlasticityState();
    const sample = await session.finishTrial(brain.describeDiagnostics(0).tick), after = sums(brain.readSpikeCounts().counts);
    const cueTimes = [...cue, ...outcome].flatMap(value => value.cueTick === null ? [] : [value.cueTick]), feedingTimes = [...cue, ...outcome].flatMap(value => value.feedingTick === null ? [] : [value.feedingTick]);
    return { sample, meanProboscis: cue.reduce((sum, value) => sum + value.proboscis, 0) / cue.length,
      peakProboscis: Math.max(...cue.map(value => value.proboscis)), peakPhysicalJoint: world ? Math.max(...cue.map(value => value.joint)) : null,
      meanPhysicalJoint: world ? cue.reduce((sum, value) => sum + value.joint, 0) / cue.length : null,
      secondHalfMeanProboscis: outcome.reduce((sum, value) => sum + value.proboscis, 0) / outcome.length,
      spikes: Object.fromEntries(Object.entries(after).map(([key, value]) => [key, value - before[key]])),
      capturedSpikes: history.retainedSpikes, droppedSpikes: history.droppedSpikes, plasticity: brain.readPlasticityState().lastApplication,
      diagnostic: { representativeCueSpikes: cueTimes.length, representativeFeedingSpikes: feedingTimes.length,
        cueTail: cueTimes.slice(-20), feedingTail: feedingTimes.slice(-20), eligibility: nearestSpikeEligibility(cueTimes, feedingTimes, sample.tick, 1) } };
  };
  try {
    await washout(); const pre = await run(buildTrainingProtocol(profile, controls, true)); await washout();
    const training = [];
    if (condition === 'sugar-input-silenced') for (const receptor of profile.populations.gustatory) await brain.perturb({ kind: 'silence', id: receptor.id, value: 1, ticks: trials * 1600 + 1000 });
    for (let trial = 0; trial < trials; trial++) {
      let spec = protocol;
      if (condition === 'cue-only') spec = buildTrainingProtocol(profile, controls, true);
      if (condition === 'sugar-only') spec = { ...protocol, cueCurrents: protocol.reinforcementCurrents, currents: protocol.reinforcementCurrents };
      if (condition === 'reward-zero') spec = { ...protocol, reward: 0 };
      if (condition === 'gate-zero') spec = { ...protocol, dopamine: 0 };
      if (condition === 'unpaired') {
        const tick = brain.describeDiagnostics(0).tick;
        await session.startCue({ tick, cue: 'Temporally separated light/sugar', currents: protocol.cueCurrents, windowTicks: 1250, reward: strength, dopamine: 1 });
        await step(250); await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: [] }); await step(750);
        await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: protocol.reinforcementCurrents }); await step(250);
        training.push({ sample: await session.finishTrial(brain.describeDiagnostics(0).tick), plasticity: brain.readPlasticityState().lastApplication });
      } else training.push(await run(spec));
      await washout();
    }
    const learned = brain.auditWeights(), quietMotors = await brain.readMotor(), quietPhysicalJoint = world?.bodySnapshot('fly').joints[11] ?? null;
    const silenced = condition === 'cue-input-silenced' ? (cueType === 'light' ? profile.populations.visual : profile.features.foodOdor).map(cell => Number(cell.id) - 1)
      : condition === 'feeding-path-silenced' ? range(3744, 4) : condition === 'motor-silenced' ? motorIndices : [];
    for (const index of silenced) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: CONDITIONING_SETTINGS.probeTicks });
    const post = await run(buildTrainingProtocol(profile, controls, true));
    await washout(); const crossCue = await run(buildTrainingProtocol(profile, { ...controls, cueType: cueType === 'light' ? 'food-odor' : 'light' }, true));
    await session.reset(); await washout(); const reset = await run(buildTrainingProtocol(profile, controls, true));
    const audit = brain.auditWeights();
    if (baseline.baselineHash !== learned.baselineHash || audit.baselineHash !== audit.workingHash || audit.changedSynapses) throw new Error('Source/baseline/reset invariant failed');
    let retrained = null;
    if (retrain && condition === 'paired') {
      const repeatTraining = [];
      await washout();
      for (let trial = 0; trial < trials; trial++) { repeatTraining.push(await run(protocol)); await washout(); }
      retrained = { post: await run(buildTrainingProtocol(profile, controls, true)), audit: brain.auditWeights(), training: repeatTraining.map(row => row.sample) };
      await session.reset();
    }
    const checks = { baselineCueNoFeedingSpikes: pre.spikes.feedingRelay === 0 && pre.spikes.proboscisMotor === 0 && pre.meanProboscis === 0,
      pairedAcquisition: condition !== 'paired' || post.meanProboscis > .02 && post.spikes.proboscisMotor > 0,
      absentPairOrGateNoAcquisition: condition === 'paired' || ['cue-input-silenced', 'feeding-path-silenced', 'motor-silenced'].includes(condition) || post.meanProboscis < 1e-6 && post.spikes.proboscisMotor === 0,
      removalBlocksOutput: !['cue-input-silenced', 'feeding-path-silenced', 'motor-silenced'].includes(condition) || post.meanProboscis < 1e-6 && post.spikes.proboscisMotor === 0,
      untrainedCueNoAcquisition: crossCue.meanProboscis < 1e-6 && crossCue.spikes.proboscisMotor === 0,
      resetExact: audit.baselineHash === audit.workingHash && audit.changedSynapses === 0 && reset.meanProboscis === 0,
      retrainAcquisition: !retrained || retrained.post.meanProboscis > .02 && retrained.post.spikes.proboscisMotor > 0 };
    return { seed, condition, cueType, intensity, strength, trials, pre, post, crossCue, reset, baseline, learned, resetAudit: audit, retrained, quietMotors, quietPhysicalJoint, checks,
      training: training.map((row, index) => ({ index, sample: row.sample, plasticity: row.plasticity, diagnostic: row.diagnostic })), wallMs: performance.now() - started };
  } finally { await brain.dispose(); }
}

async function main() {
  if (!process.argv[2]) throw new Error('Expected report JSON output path');
  const screen = process.argv.includes('--screen'), rows = [];
  const seeds = screen ? [20261023] : [20261023, ...CONDITIONING_SETTINGS.heldOutSeeds];
  const conditions = screen ? ['paired', 'reward-zero', 'gate-zero', 'unpaired'] : CONDITIONING_CONDITIONS;
  const sourceFiles = ['src/brain/sandbox.ts', 'src/brain/backends.ts', 'src/brain/plasticity.ts', 'src/training/session.ts', 'src/training/cues.ts', 'src/world/physics.ts', 'scripts/conditioning-assay.mjs'];
  const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash('sha256').update(await readFile(new URL(`../${file}`, import.meta.url))).digest('hex')])));
  const cases = seeds.flatMap(seed => conditions.map(condition => ({ seed, condition, retrain: condition === 'paired' })));
  if (!screen) for (const cueType of ['light', 'food-odor']) for (const intensity of CONDITIONING_SETTINGS.heldOutIntensities) cases.push({ seed: 20261025, cueType, intensity, condition: 'paired' });
  if (!screen) for (const condition of ['paired', 'reward-zero', 'gate-zero', 'unpaired', 'sugar-input-silenced']) cases.push({ seed: 20261023, cueType: 'food-odor', condition, retrain: condition === 'paired' });
  for (const spec of cases) {
    const row = await runConditioningCase(spec); rows.push(row);
    process.stdout.write(JSON.stringify({ seed: row.seed, condition: row.condition, cueType: row.cueType, intensity: row.intensity, pre: row.pre.meanProboscis, post: row.post.meanProboscis, physical: row.post.peakPhysicalJoint, reset: row.reset.meanProboscis,
      changed: row.learned.changedSynapses, wallMs: row.wallMs }) + '\n');
  }
  const output = resolve(process.argv[2]); await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ schema: 1, assay: 'Synthetic light/sugar conditioning through actual spike plasticity and motor-driven physical proboscis joint',
    interpretation: 'Exact synthetic circuits, current injections, STDP and physical coupling are engineering hypotheses; controlled software conditioning is not reconstruction of Drosophila learning.',
    settings: CONDITIONING_SETTINGS, sourceHashes, rows }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
