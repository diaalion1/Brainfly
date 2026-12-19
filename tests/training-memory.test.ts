import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph, graphFromEdges } from '../src/brain/graph.ts';
import { SessionTraining } from '../src/training/session.ts';

const tinyGraph = () => graphFromEdges({ release: 'training ownership fixture', scope: 'fixture', neuronCount: 3,
  roles: new Uint8Array([1, 0, 3]), transmitter: new Uint8Array([1, 1, 1]), edges: [{ from: 0, to: 1, sites: 100 }, { from: 1, to: 2, sites: 100 }] });

test('session training needs real elapsed neural time, validates receptors, bounds history and fully resets', async () => {
  const brain = new ScientificBackend(tinyGraph(), { motorGroups: [{ channel: 'forward', positive: [2], negative: [] }] });
  await brain.initialize({ seed: 42, tickMs: 1 }); const baseline = brain.auditWeights();
  const training = new SessionTraining(brain, { flyId: 'a', tickMs: 1, capacity: 2, readTick: () => brain.describeDiagnostics().tick });
  training.registerCue({ cue: 'light', currents: [{ receptorId: 'receptor:0', currentNA: 1 }], windowTicks: 100 });
  await assert.rejects(training.trial({ tick: 0, fly: 'b', cue: 'light', reward: 1 }), /another fly/);
  await assert.rejects(training.startCue({ tick: 0, cue: 'false motor cue', currents: [{ receptorId: 'neuron:2', currentNA: 1 }], windowTicks: 100, reward: 1 }), /sensory/);
  assert.equal(training.pending(), null); assert.deepEqual(await brain.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
  await training.trial({ tick: 0, fly: 'a', cue: 'light', reward: 1 });
  await assert.rejects(training.finishTrial(100), /actual current neural tick/);
  await assert.rejects(training.finishTrial(0), /complete cue window/);
  await assert.rejects(training.startCue({ tick: 0, cue: 'overlap', currents: [{ receptorId: 'receptor:0', currentNA: 1 }], windowTicks: 20, reward: 1 }), /active training/);
  for (let trial = 0; trial < 3; trial++) {
    if (trial) await training.trial({ tick: trial * 100, fly: 'a', cue: 'light', reward: trial === 2 ? -1 : 1 });
    await brain.step(100); const sample = await training.finishTrial((trial + 1) * 100);
    assert.ok(sample.applied); assert.ok(sample.changedSynapses > 0); assert.ok(sample.response > 0);
    assert.equal(brain.auditWeights().baselineHash, baseline.baselineHash);
    assert.deepEqual(await brain.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
  }
  assert.equal(training.curves().samples.length, 2);
  assert.equal(training.inspect().completedTrials, 3); assert.equal(training.inspect().droppedTrials, 1);
  assert.ok(Object.isFrozen(training.curves().samples)); assert.ok(Object.isFrozen(training.curves().samples[0].motors));
  assert.equal('weights' in training.inspect(), false);
  await training.reset(); assert.deepEqual(brain.auditWeights(), baseline);
  assert.equal(training.curves().samples.length, 0); assert.equal(training.inspect().completedTrials, 0);
  assert.equal((await brain.step(10)).spikes, 0);
  await brain.dispose();
});

test('training controls do not change weights without both actual spike pairs and neuromodulator/reward gates', async () => {
  const brain = new ScientificBackend(tinyGraph()); await brain.initialize({ seed: 42, tickMs: 1 });
  const baseline = brain.auditWeights(), training = new SessionTraining(brain, { flyId: 'a', tickMs: 1 });
  for (const control of ['zero current', 'zero reward', 'zero dopamine'] as const) {
    const tick = brain.describeDiagnostics().tick;
    await training.startCue({ tick, cue: control, currents: [{ receptorId: 'receptor:0', currentNA: control === 'zero current' ? 0 : 1 }], windowTicks: 100, reward: control === 'zero reward' ? 0 : 1, dopamine: control === 'zero dopamine' ? 0 : 1 });
    await brain.step(100); assert.equal((await training.finishTrial(tick + 100)).applied, false);
    assert.deepEqual(brain.auditWeights(), baseline);
    await training.reset();
  }
  await brain.dispose();
});

test('current-tick spike observations are exact immutable copies and reset clears them', async () => {
  const brain = new ScientificBackend(tinyGraph()); await brain.initialize({ seed: 42, tickMs: 1 });
  await brain.stimulate({ tick: 0, currents: [{ receptorId: 'receptor:0', currentNA: 1 }] });
  for (let tick = 1; tick <= 30; tick++) {
    await brain.step(1);
    const expected = brain.readRaster().events.filter(event => event.tick === tick).map(event => event.index);
    const actual = brain.readCurrentSpikes(); assert.deepEqual(actual, expected); assert.ok(Object.isFrozen(actual));
    assert.notEqual(actual, brain.readCurrentSpikes(), 'no internal observation array is exposed');
  }
  await brain.resetToBaseline(); assert.deepEqual(brain.readCurrentSpikes(), []);
  await brain.dispose(); assert.throws(() => brain.readCurrentSpikes(), /Initialize/);
});

test('real SANDBOX and full SCIENTIFIC training mutates only RAM working weights and fresh brains remain naive', async t => {
  const bytes = Uint8Array.from(await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url)));
  const hash = () => createHash('sha256').update(bytes).digest('hex');
  const installedHash = hash(); assert.equal(installedHash, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const graph = decodeGraph(bytes.buffer);
  for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) {
    const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
    await brain.initialize({ seed: 20261023, tickMs: 1 }); const baseline = brain.auditWeights();
    assert.equal(brain.descriptor().neuronCount, mode === 'SANDBOX' ? 4096 : 139255);
    const training = new SessionTraining(brain, { flyId: mode, tickMs: 1, readTick: () => brain.describeDiagnostics().tick });
    await training.startCue({ tick: 0, cue: 'documented receptor cue', currents: brain.describeDiagnostics(24).receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })), windowTicks: 200, reward: 1 });
    const stepped = await brain.step(200), learned = await training.finishTrial(200);
    assert.ok(stepped.spikes > 0); assert.ok(learned.applied); assert.ok(learned.changedSynapses > 0);
    assert.equal(brain.auditWeights().baselineHash, baseline.baselineHash); assert.notEqual(brain.auditWeights().workingHash, baseline.workingHash);
    await training.reset(); assert.deepEqual(brain.auditWeights(), baseline);
    assert.equal(brain.describeDiagnostics().tick, 200); assert.equal((await brain.step(5)).spikes, 0);
    await brain.dispose();
    const fresh = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
    await fresh.initialize({ seed: 20261023, tickMs: 1 }); assert.deepEqual(fresh.auditWeights(), baseline);
    assert.equal((await fresh.step(10)).spikes, 0); await fresh.dispose();
    t.diagnostic(JSON.stringify({ mode, neurons: mode === 'SANDBOX' ? 4096 : 139255, spikes: stepped.spikes, changedWorkingSynapses: learned.changedSynapses, immutableBaselineHash: baseline.baselineHash, resetExact: true, restartNaive: true }));
  }
  assert.equal(hash(), installedHash, 'the installed graph bytes used by both modes remain unchanged');
});
