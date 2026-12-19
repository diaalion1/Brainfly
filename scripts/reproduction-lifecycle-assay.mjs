/** Real parent neural/physics stream -> logged bout -> motor-gated eggs -> fresh baseline offspring.
 * node --experimental-strip-types scripts/reproduction-lifecycle-assay.mjs REPORT.json [--allow-source-drift]
 * SCIENTIFIC begins with an explicitly operator-placed mounted fixture, never spontaneous evidence.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { runSpontaneousMatingCase } from './spontaneous-mating-assay.mjs';
import { EggLineage, createNaiveOffspringBrain } from '../src/reproduction/offspring.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';

const hash = value => createHash('sha256').update(value).digest('hex');
async function sourceHashes() {
  const root = new URL('../', import.meta.url);
  // Freeze the exact transitive assay dependencies. Unrelated UI editing cannot
  // invalidate measured neural/physics evidence, and all actual imported sources
  // (including type-only imports) remain independently fingerprinted.
  const files = new Map(), queue = [new URL('./reproduction-lifecycle-assay.mjs', import.meta.url)];
  while (queue.length) {
    const file = queue.shift(), relative = decodeURIComponent(file.href.slice(root.href.length));
    if (files.has(relative)) continue;
    const bytes = await readFile(file); files.set(relative, hash(bytes));
    for (const match of bytes.toString('utf8').matchAll(/\b(?:from\s*|import\s*)['"]([^'"]+)['"]/g)) {
      if (match[1].startsWith('.')) queue.push(new URL(match[1], file));
    }
  }
  for (const file of ['package.json', 'package-lock.json']) files.set(file, hash(await readFile(new URL(file, root))));
  return Object.fromEntries([...files].sort(([left], [right]) => left.localeCompare(right)));
}
let scientific;
async function assets() {
  if (!scientific) {
    const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
    assert.equal(hash(bytes), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
    const annotationBytes = await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url));
    assert.equal(hash(annotationBytes), '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37');
    const graph = decodeGraph(Uint8Array.from(bytes).buffer), annotations = JSON.parse(annotationBytes.toString('utf8'));
    scientific = { graph, profile: buildAnnotatedReceptorProfile(annotations, graph), groups: buildScientificMotorProfile(annotations, graph).motorGroups };
  }
  return scientific;
}
async function factory(mode, seed) {
  const source = mode === 'SCIENTIFIC' ? await assets() : null;
  const brain = source ? new ScientificBackend(source.graph, { motorGroups: source.groups }) : new SandboxBackend();
  await brain.initialize({ seed, tickMs: 1 }); brain.installReproductionProfile(source?.profile ?? buildSandboxReceptorProfile()); return brain;
}
const modelSnapshot = model => ({ settings: model.settings(), eggs: model.eggs(), links: model.lineage().links, events: model.events() });
async function lifecycleCase(mode, condition = 'active') {
  const start = mode === 'SANDBOX' ? 'floor-separated' : 'mounted';
  const models = Object.fromEntries(['active', 'female-motor-evidence-removed', 'mating-completion-evidence-removed', 'population-cap', 'cross-mode'].map(name => [name,
    new EggLineage({ seed: 20261023, settings: { maxPopulation: name === 'population-cap' ? 2 : 4 } })]));
  const births = [], failures = [], childBrains = [];
  let firstCompletion = null, firstPositiveFemaleMotorAfterCompletion = null, nonzeroFemaleMotorFramesAfterCompletion = 0;
  const settings = { seed: 20261022, offset: 0, condition, ticks: mode === 'SANDBOX' ? 8000 : 2800, hold: mode === 'SANDBOX' ? 32 : 20,
    prewarm: mode === 'SANDBOX' ? 0 : 10, wind: mode === 'SANDBOX' ? .0005 : 0, ambientLight: mode === 'SANDBOX' ? null : 1, mode, start };
  try {
    const mating = await runSpontaneousMatingCase({ ...settings, onFrame: async ({ tick, world, brains, motors, observer }) => {
      const completed = observer.events().filter(event => event.kind === 'mating-complete');
      if (completed.length) {
        firstCompletion ??= completed[0].tick;
        if (motors.female.reproductive > .02) { firstPositiveFemaleMotorAfterCompletion ??= tick; nonzeroFemaleMotorFramesAfterCompletion++; }
      }
      const snapshot = world.snapshot().flies, outputs = Object.fromEntries(Object.entries(motors).map(([id, values]) => [id, values.reproductive]));
      for (const [name, model] of Object.entries(models)) {
        const activeMode = name === 'cross-mode' ? mode === 'SANDBOX' ? 'SCIENTIFIC' : 'SANDBOX' : mode;
        model.observe(tick, snapshot, name === 'mating-completion-evidence-removed' ? [] : completed, activeMode);
        const delivered = name === 'female-motor-evidence-removed' ? { ...outputs, female: 0 } : outputs;
        const requested = model.evaluate(tick, delivered).offspring;
        if (name !== 'active') { if (requested.length) failures.push(`${name} generated a birth request at ${tick}`); continue; }
        for (const child of requested) {
          const parentBefore = Object.fromEntries([...brains].map(([id, brain]) => [id, brain.auditWeights()]));
          const brain = await createNaiveOffspringBrain(child, mode, factory); childBrains.push(brain);
          await brain.configureReproduction({ sex: child.sex, matingDrive: 0, receptivity: 0 });
          const weights = brain.auditWeights(), modulators = await brain.readModulators(), neural = brain.describeDiagnostics(0), reproductive = await brain.readReproduction();
          assert.equal(weights.changedSynapses, 0); assert.equal(weights.baselineHash, weights.workingHash); assert.equal(neural.tick, 0);
          assert.deepEqual(modulators, { dopamine: 0, octopamine: 0, serotonin: 0 }); assert.equal(reproductive.matingDrive, 0); assert.equal(reproductive.receptivity, 0);
          const parentAfter = Object.fromEntries([...brains].map(([id, parent]) => [id, parent.auditWeights()])); assert.deepEqual(parentAfter, parentBefore);
          world.spawn(child); model.confirmBirth(child.id);
          births.push({ tick, child, initialBody: world.bodySnapshot(child.id), descriptor: brain.descriptor(), neural, weights, modulators, reproductive, parentBefore, parentAfter,
            postBirthScope: 'Endpoint baseline and actual body spawn verified. Child neural simulation is not advanced by this two-parent assay; the application registers it with its normal independent worker.' });
        }
      }
    } });
    failures.push(...mating.failures);
    const snapshots = Object.fromEntries(Object.entries(models).map(([name, model]) => [name, modelSnapshot(model)]));
    if (condition === 'active') {
      if (!mating.completed) failures.push(`${mode} ${start} did not produce a logged sustained mating completion`);
      if (!births.length) failures.push(`${mode} ${start} did not hatch a naive offspring`);
      if (models['female-motor-evidence-removed'].eggs().length) failures.push('Female motor evidence removal laid an egg');
      if (models['mating-completion-evidence-removed'].eggs().length) failures.push('Completion evidence removal laid an egg');
      if (models['cross-mode'].eggs().length) failures.push('Cross-mode provenance incorrectly fertilized/laid an egg');
      if (!models['population-cap'].eggs().length) failures.push('Population-cap control never reached the egg stage');
      if (models['population-cap'].lineage().links.length) failures.push('Population-cap control confirmed a birth');
    } else if (mating.completed || births.length || models.active.eggs().length) failures.push('Female rejection generated a completed bout, egg or offspring');
    return { mode, condition, start, settings, scope: mode === 'SANDBOX' ? 'Initially separated spontaneous engineering courtship and lifecycle' : 'Explicit operator-placed mounted full-scientific female-brain/source-motor proxy fixture; no spontaneous or calibrated biology claim',
      firstCompletion, firstPositiveFemaleMotorAfterCompletion, nonzeroFemaleMotorFramesAfterCompletion, mating, models: snapshots, births, failures,
      controls: { femaleMotor: 'Reproduction-module-only removal of female motor evidence; actual physical motors and parent brains remain untouched.',
        noMating: 'Reproduction-module-only completion evidence removal; same real neural motor frames remain available.',
        populationCap: 'Two parent bodies occupy the population cap. A valid egg is retained, and no offspring factory is called.',
        crossMode: 'Reproduction active mode differs from both parents and event birthMode; no weight/structure translation is attempted.',
        femaleRejection: 'Separate physical trial withdraws female physiological receptivity 100 acknowledged ms after mating begins, before the 1000 ms completion threshold.' } };
  } finally { for (const brain of childBrains) await brain.dispose(); }
}
export async function main(args = process.argv.slice(2)) {
  const allowDrift = args.includes('--allow-source-drift'), destination = resolve(args.find(value => !value.startsWith('--')) ?? 'work/reproduction-lifecycle.json');
  const started = performance.now(), report = { schema: 1, assay: 'Actual neural/physics mating -> female motor-gated egg -> independent naive baseline birth, with lineage/cap/mode controls',
    startedUtc: new Date().toISOString(), completedUtc: null, status: 'running', sourceHashes: await sourceHashes(), sourceHashesAtEnd: null, sourceStable: null,
    interpretation: 'Engineering lifecycle with compressed 25 ms egg motor dwell and 1000 ms incubation, followed by adult spawning. No egg/larval/pupal biology or validated inherited connectomic variation is claimed. Recombined structural seeds generate fresh synthetic SANDBOX circuits; full SCIENTIFIC preserves the pinned baseline graph and records the seed as provenance. Nothing receives parental neural/weight/memory objects. All live state is RAM only; this file is a study export.',
    rows: [], failures: [] };
  await mkdir(dirname(destination), { recursive: true });
  const save = async () => { report.wallSeconds = (performance.now() - started) / 1000; await writeFile(destination, JSON.stringify(report, null, 2) + '\n'); };
  await save();
  try {
    for (const mode of ['SANDBOX', 'SCIENTIFIC']) for (const condition of ['active', 'female-rejects']) {
      report.currentCase = { mode, condition }; await save();
      const row = await lifecycleCase(mode, condition); report.rows.push(row); report.failures.push(...row.failures); await save();
      console.log(JSON.stringify({ mode, condition, start: row.start, completed: row.mating.completed, longestMs: row.mating.longestContinuousMatingMs, eggs: row.models.active.eggs.length, births: row.births.length, failures: row.failures, wallSeconds: row.mating.wallSeconds }));
    }
    report.sourceHashesAtEnd = await sourceHashes(); report.sourceStable = JSON.stringify(report.sourceHashes) === JSON.stringify(report.sourceHashesAtEnd);
    if (!report.sourceStable && !allowDrift) report.failures.push('Source files changed during assay; rerun the frozen checkpoint');
    report.completedUtc = new Date().toISOString(); report.currentCase = null;
    report.status = report.failures.length ? 'failed' : report.sourceStable ? 'complete' : 'functional-only-source-drift'; await save();
    if (report.failures.length) throw new Error(report.failures.join('; '));
    console.log(JSON.stringify({ status: report.status, sourceStable: report.sourceStable, report: destination }));
  } catch (error) { report.status = 'failed'; report.error = String(error); report.completedUtc = new Date().toISOString(); report.sourceHashesAtEnd ??= await sourceHashes(); await save(); throw error; }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
