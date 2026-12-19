/** Bounded full-source conditioning observation, never synthetic learning proof.
 * node --experimental-strip-types scripts/scientific-conditioning-assay.mjs output.json
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { decodeGraph } from '../src/brain/graph.ts';
import { ScientificBackend } from '../src/brain/backends.ts';
import { buildAnnotatedReceptorProfile } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { buildTrainingProtocol } from '../src/training/cues.ts';
import { SessionTraining } from '../src/training/session.ts';

const output = resolve(process.argv[2]), at = performance.now();
const graphBytes = Uint8Array.from(await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)));
const installedHash = createHash('sha256').update(graphBytes).digest('hex');
if (installedHash !== 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c') throw new Error('Pinned installed graph hash mismatch');
const graph = decodeGraph(graphBytes.buffer);
const annotations = JSON.parse(await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url), 'utf8'));
const profile = buildAnnotatedReceptorProfile(annotations, graph), motors = buildScientificMotorProfile(annotations, graph);
const rows = [];
for (const condition of ['paired', 'gate-zero']) {
  const brain = new ScientificBackend(graph, { motorGroups: motors.motorGroups });
  await brain.initialize({ seed: 20261023, tickMs: 1 });
  const session = new SessionTraining(brain, { flyId: condition, tickMs: 1, readTick: () => brain.describeDiagnostics(0).tick });
  const baseline = brain.auditWeights();
  const controls = { cueType: 'light', intensity: .8, outcome: 'sugar', strength: .8, dopamine: condition === 'paired' ? 1 : 0, windowTicks: 500 };
  const run = async probe => {
    const protocol = buildTrainingProtocol(profile, controls, probe), tick = brain.describeDiagnostics(0).tick;
    await session.startProtocol({ ...protocol, tick });
    let cueSpikes = 0, outcomeSpikes = 0;
    for (let k = 0; k < 500; k++) {
      const result = await brain.step(1); session.observeMotor(result.motors);
      if (k < 250) cueSpikes += result.spikes; else outcomeSpikes += result.spikes;
      if (k === 249) await session.advancePhase(brain.describeDiagnostics(0).tick);
    }
    const history = brain.readPlasticityState(), sample = await session.finishTrial(brain.describeDiagnostics(0).tick);
    return { sample, cueSpikes, outcomeSpikes, retainedSpikes: history.retainedSpikes, droppedSpikes: history.droppedSpikes, plasticity: brain.readPlasticityState().lastApplication };
  };
  const washout = async () => { await brain.stimulate({ tick: brain.describeDiagnostics(0).tick, currents: [] }); await brain.step(1000); };
  try {
    const pre = await run(true); await washout();
    const training = [];
    for (let trial = 0; trial < 2; trial++) { training.push(await run(false)); await washout(); }
    const post = await run(true), learned = brain.auditWeights();
    await session.reset(); const reset = await run(true), resetAudit = brain.auditWeights();
    if (baseline.baselineHash !== learned.baselineHash || resetAudit.workingHash !== baseline.baselineHash || resetAudit.changedSynapses) throw new Error('Full scientific baseline/reset invariant failed');
    if (condition === 'gate-zero' && learned.changedSynapses) throw new Error('Zero-gate scientific condition changed weights');
    rows.push({ condition, pre, training, post, reset, baseline, learned, resetAudit, graph: brain.describeDiagnostics(0), motorAssumptions: motors.assumptions });
    process.stdout.write(JSON.stringify({ condition, pre: pre.sample.motors.proboscis, post: post.sample.motors.proboscis, reset: reset.sample.motors.proboscis, changed: learned.changedSynapses }) + '\n');
  } finally { await brain.dispose(); }
}
if (createHash('sha256').update(graphBytes).digest('hex') !== installedHash) throw new Error('Source graph mutated');
const sourceFiles = ['src/brain/backends.ts', 'src/brain/plasticity.ts', 'src/training/session.ts', 'src/training/cues.ts', 'src/mapping/motor.ts', 'src/mapping/sensory.ts', 'scripts/scientific-conditioning-assay.mjs'];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash('sha256').update(await readFile(new URL(`../${file}`, import.meta.url))).digest('hex')])));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ schema: 1, assay: 'Full installed FAFB source graph bounded light/sugar plasticity/reset observation',
  interpretation: 'Two training trials test actual both-mode software mechanics, not successful associative behavior. The fixed source-ID motor/body partition is an explicit engineering proxy. Broad light can have a naive motor response; no dedicated synthetic feeding circuit is inserted into the measured FlyWire graph. Scientific useful associative behavior remains unresolved.',
  installedHash, sourceHashes, rows, wallMs: performance.now() - at }, null, 2));
