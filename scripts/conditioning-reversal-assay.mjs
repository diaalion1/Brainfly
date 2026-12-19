/** Actual sensory/spike/punishment study; never issues a motor command.
 * node --experimental-strip-types scripts/conditioning-reversal-assay.mjs output.json
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { buildTrainingProtocol } from '../src/training/cues.ts';
import { SessionTraining } from '../src/training/session.ts';
import { nearestSpikeEligibility } from '../src/brain/plasticity.ts';
import { WorldPhysics } from '../src/world/physics.ts';

export const REVERSAL_CONDITIONS = Object.freeze(['paired', 'gate-zero', 'reward-zero', 'unpaired', 'noxious-input-silenced', 'inhibitory-path-silenced']);
export async function runConditioningReversalCase({ cueType = 'light', condition = 'paired', physical = true, seed = 20261023 } = {}) {
  if (!REVERSAL_CONDITIONS.includes(condition)) throw new Error('Unknown reversal control');
  const controls = { cueType, intensity: .8, outcome: 'sugar', strength: .8, dopamine: 1, windowTicks: 500 };
  const brain = new SandboxBackend(); await brain.initialize({ seed, tickMs: 1 });
  const profile = buildSandboxReceptorProfile(), session = new SessionTraining(brain, { flyId: 'reversal', tickMs: 1, readTick: () => brain.describeDiagnostics(0).tick });
  const world = physical ? new WorldPhysics() : null;
  world?.spawn({ id: 'reversal', sex: 'female', birthMode: 'SANDBOX', structureSeed: seed, position: { x: 0, y: .00061, z: 0 } });
  const baseline = brain.auditWeights(), cueIndex = cueType === 'light' ? 3736 : 3756;
  const step = async ticks => {
    const samples = [], cue = [], inhibitory = [];
    for (let offset = 0; offset < ticks; offset++) {
      const result = await brain.step(1); session.observeMotor(result.motors); world?.step(.001, { reversal: result.motors });
      const fired = brain.readCurrentSpikes();
      if (fired.includes(cueIndex)) cue.push(result.lastTick);
      if (fired.includes(3764)) inhibitory.push(result.lastTick);
      samples.push({ proboscis: result.motors.proboscis, joint: world?.bodySnapshot('reversal').joints[11] ?? null });
    }
    return { samples, cue, inhibitory };
  };
  const measurement = (before, cue, outcome, sample) => {
    const after = brain.readSpikeCounts().counts;
    const sum = indices => indices.reduce((total, index) => total + after[index] - before[index], 0);
    return { sample, peakProboscis: Math.max(...cue.samples.map(row => row.proboscis)), peakJoint: world ? Math.max(...cue.samples.map(row => row.joint)) : null,
      spikes: { noxious: sum(profile.features.noxious.map(cell => Number(cell.id) - 1)), inhibitory: sum([3764, 3765, 3766, 3767]), feeding: sum([3744, 3745, 3746, 3747]), motor: sum([4084, 4085, 4086, 4087, 4088, 4089]) },
      eligibility: nearestSpikeEligibility([...cue.cue, ...outcome.cue], [...cue.inhibitory, ...outcome.inhibitory], sample.tick, 1),
      cueSpikeTicks: [...cue.cue, ...outcome.cue], inhibitorySpikeTicks: [...cue.inhibitory, ...outcome.inhibitory], plasticity: brain.readPlasticityState().lastApplication };
  };
  const run = async (outcome, dopamine = 1, probe = false, reward) => {
    let protocol = buildTrainingProtocol(profile, { ...controls, outcome, dopamine }, probe);
    if (reward !== undefined) protocol = { ...protocol, reward };
    const before = brain.readSpikeCounts().counts;
    await session.startProtocol({ ...protocol, tick: brain.describeDiagnostics(0).tick });
    const cue = await step(250); await session.advancePhase(brain.describeDiagnostics(0).tick); const second = await step(250);
    return measurement(before, cue, second, await session.finishTrial(brain.describeDiagnostics(0).tick));
  };
  const unpaired = async () => {
    const protocol = buildTrainingProtocol(profile, { ...controls, outcome: 'punishment' }), before = brain.readSpikeCounts().counts;
    await session.startCue({ tick: brain.describeDiagnostics(0).tick, cue: 'Separated cue and noxious input', currents: protocol.cueCurrents, windowTicks: 1250, reward: -.8, dopamine: 1 });
    const cue = await step(250); await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: [] }); const gap = await step(750);
    await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: protocol.reinforcementCurrents }); const outcome = await step(250);
    return measurement(before, cue, { samples: [...gap.samples, ...outcome.samples], cue: [...gap.cue, ...outcome.cue], inhibitory: [...gap.inhibitory, ...outcome.inhibitory] }, await session.finishTrial(brain.describeDiagnostics(0).tick));
  };
  const washout = async () => { await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: [] }); await step(1000); };
  try {
    const pre = await run('sugar', 0, true); await washout(); const acquisition = [];
    for (let trial = 0; trial < 12; trial++) { acquisition.push(await run('sugar')); await washout(); }
    const learned = await run('sugar', 0, true); await washout(); const learnedAudit = brain.auditWeights();
    const silenced = condition === 'noxious-input-silenced' ? profile.features.noxious.map(cell => Number(cell.id) - 1) : condition === 'inhibitory-path-silenced' ? [3764, 3765, 3766, 3767] : [];
    for (const index of silenced) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: 25000 });
    const aversive = [];
    for (let trial = 0; trial < 12; trial++) {
      aversive.push(condition === 'unpaired' ? await unpaired() : await run('punishment', condition === 'gate-zero' ? 0 : 1, false, condition === 'reward-zero' ? 0 : undefined));
      await washout();
    }
    // Release training removals before probing whether an association was acquired.
    for (const index of silenced) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 0, ticks: 1 });
    const challenged = await run('sugar', 0, true), challengedAudit = brain.auditWeights(); await washout();
    for (const index of [3764, 3765, 3766, 3767]) await brain.perturb({ kind: 'silence', id: brain.neuronIdAt(index), value: 1, ticks: 500 });
    const inhibitoryRemoved = await run('sugar', 0, true);
    await session.reset(); const reset = await run('sugar', 0, true), resetAudit = brain.auditWeights();
    const checks = { naiveProboscisZero: pre.sample.motors.proboscis === 0 && pre.spikes.motor === 0,
      acquiredSugarResponse: learned.sample.motors.proboscis > .02 && learned.spikes.motor > 0,
      suppressionRequiresPairAndGate: condition === 'paired' ? challenged.sample.motors.proboscis < 1e-6 && challenged.spikes.motor === 0 : challenged.sample.motors.proboscis > .02 && challenged.spikes.motor > 0,
      learnedInhibitionRequiresActualSpikes: condition !== 'paired' || challenged.spikes.inhibitory > 0 && aversive.some(row => row.eligibility.pairs > 0 && row.eligibility.value < 0),
      removingInhibitoryCellsRestoresResponse: inhibitoryRemoved.sample.motors.proboscis > .02 && inhibitoryRemoved.spikes.motor > 0,
      zeroGateOrRewardNoWeightChanges: !['gate-zero', 'reward-zero'].includes(condition) || challengedAudit.workingHash === learnedAudit.workingHash,
      baselineImmutableResetExact: baseline.baselineHash === challengedAudit.baselineHash && resetAudit.workingHash === baseline.baselineHash && resetAudit.changedSynapses === 0 && reset.sample.motors.proboscis === 0 };
    return { seed, cueType, condition, pre, acquisition, learned, aversive, challenged, inhibitoryRemoved, reset, baseline, learnedAudit, challengedAudit, resetAudit, checks };
  } finally { await brain.dispose(); }
}

async function main() {
  const rows = [];
  for (const cueType of ['light', 'food-odor']) for (const condition of REVERSAL_CONDITIONS) {
    const row = await runConditioningReversalCase({ cueType, condition }); rows.push(row);
    process.stdout.write(JSON.stringify({ cueType, condition, learned: row.learned.sample.motors.proboscis, challenged: row.challenged.sample.motors.proboscis, inhibitorySpikes: row.challenged.spikes.inhibitory,
      inhibitoryRemoved: row.inhibitoryRemoved.sample.motors.proboscis, checks: row.checks }) + '\n');
  }
  const sourceFiles = ['src/brain/sandbox.ts', 'src/brain/backends.ts', 'src/brain/plasticity.ts', 'src/training/session.ts', 'src/training/cues.ts', 'src/world/physics.ts', 'scripts/conditioning-reversal-assay.mjs'];
  const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash('sha256').update(await readFile(new URL(`../${file}`, import.meta.url))).digest('hex')])));
  const output = resolve(process.argv[2]); await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ schema: 2, assay: 'Synthetic light/scent sugar acquisition and noxious associative suppression with actual spiking inhibitory feeding neurons',
    interpretation: 'Static disclosed reduced-circuit timing/valence hypothesis. Negative reward can strengthen inhibitory cue synapses only through actual negative nearest-spike eligibility. No global rule change or source-graph edit. Causal software conditioning is not calibrated Drosophila aversive memory.', sourceHashes, rows }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
