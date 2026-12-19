import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ScientificBackend, SandboxBackend } from '../src/brain/backends.ts';
import { graphFromEdges, decodeGraph } from '../src/brain/graph.ts';
import { nearestSpikeEligibility, plasticityGate, plasticityWeight, PLASTICITY_RULE, SpikePairHistory } from '../src/brain/plasticity.ts';

const near = (actual: number, expected: number, tolerance = 1e-10): void => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const pairGraph = () => graphFromEdges({ release: 'one-edge timing experiment', scope: 'fixture', neuronCount: 2,
  roles: new Uint8Array([1, 0]), transmitter: new Uint8Array([1, 1]), edges: [{ from: 0, to: 1, sites: 1 }] });
async function freshPair(): Promise<ScientificBackend> {
  const brain = new ScientificBackend(pairGraph()); await brain.initialize({ seed: 1, tickMs: 1 }); await brain.beginPlasticityEpisode(); return brain;
}
async function fire(brain: ScientificBackend, index: number, tick: number): Promise<void> {
  const current = brain.describeDiagnostics().tick;
  if (current < tick - 1) await brain.step(tick - current - 1);
  assert.equal(brain.describeDiagnostics().tick, tick - 1);
  await brain.perturb({ kind: 'stimulate', id: brain.neuronIdAt(index), value: 100, ticks: 1 });
  await brain.step(1); assert.deepEqual(brain.readCurrentSpikes(), [index]);
}

test('ordered nearest-opposite-spike eligibility has true timing signs, equal-time neutrality and reward-delay decay', () => {
  const forward = nearestSpikeEligibility([1], [11], 11, 1), reverse = nearestSpikeEligibility([11], [1], 11, 1);
  near(forward.value, Math.exp(-10 / 20)); near(reverse.value, -1.05 * Math.exp(-10 / 20));
  assert.equal(forward.pairs, 1); assert.equal(reverse.pairs, 1);
  assert.deepEqual(nearestSpikeEligibility([1], [1], 1, 1), { value: 0, pairs: 0 });
  near(nearestSpikeEligibility([1], [11], 1011, 1).value, forward.value * Math.exp(-1));
  assert.deepEqual(nearestSpikeEligibility([1], [102], 102, 1), { value: 0, pairs: 0 });
  assert.deepEqual(nearestSpikeEligibility([], [11], 11, 1), { value: 0, pairs: 0 });
  // The later presynaptic event must not erase/reverse the earlier causal pair.
  const mixed = nearestSpikeEligibility([1, 40], [11], 40, 1);
  near(mixed.value, Math.exp(-10 / 20) * Math.exp(-29 / 1000) - 1.05 * Math.exp(-29 / 20));
  assert.ok(mixed.value > 0); assert.equal(mixed.pairs, 2);
  near(nearestSpikeEligibility([2], [22], 22, .5).value, forward.value);
});

test('reward/punishment and modulator gates preserve edge signs and enforce exact baseline-relative bounds', () => {
  assert.equal(plasticityGate(0, { dopamine: 1, octopamine: 1, serotonin: 0 }), 0);
  assert.equal(plasticityGate(1, { dopamine: 0, octopamine: 0, serotonin: 1 }), 0);
  assert.equal(plasticityGate(-1, { dopamine: 1, octopamine: 0, serotonin: 0 }), -1);
  assert.equal(plasticityGate(1, { dopamine: 0, octopamine: 1, serotonin: 1 }), .125);
  for (const sign of [1, -1]) {
    const baseline = sign * 2;
    assert.ok(Math.abs(plasticityWeight(baseline, baseline, 1, 1)) > 2);
    assert.ok(Math.abs(plasticityWeight(baseline, baseline, -1, 1)) < 2);
    assert.ok(Math.abs(plasticityWeight(baseline, baseline, 1, -1)) < 2);
    assert.ok(Math.abs(plasticityWeight(baseline, baseline, -1, -1)) > 2);
    assert.equal(plasticityWeight(baseline, baseline, 1e9, 1), sign * 8);
    assert.equal(plasticityWeight(baseline, baseline, -1e9, 1), sign * .5);
    assert.equal(plasticityWeight(baseline, baseline, 1, 0), baseline);
  }
  assert.equal(plasticityWeight(0, 0, 1, 1), 0, 'a zero source edge never becomes a fabricated connection');
});

test('actual one-edge neural timing potentiates pre-before-post and depresses reverse timing; punishment reverses both', async () => {
  for (const order of ['pre-post', 'post-pre'] as const) for (const reward of [1, -1]) {
    const brain = await freshPair(), baseline = brain.auditWeights();
    try {
      await fire(brain, order === 'pre-post' ? 0 : 1, 1); await fire(brain, order === 'pre-post' ? 1 : 0, 11);
      assert.deepEqual(brain.auditWeights(), baseline, 'capturing spikes alone never changes weights');
      await brain.setModulators({ dopamine: 1 }); const result = await brain.applyPlasticity({ reward, ticks: 11 });
      assert.equal(result.changedSynapses, 1); assert.equal(brain.auditWeights().baselineHash, baseline.baselineHash);
      const application = brain.readPlasticityState().lastApplication!;
      const potentiates = (order === 'pre-post') === (reward === 1);
      assert.equal(application.potentiatedSynapses, Number(potentiates)); assert.equal(application.depressedSynapses, Number(!potentiates));
      assert.equal(application.eligiblePairs, 1); assert.equal(application.examinedEdges, 1);
      const learned = brain.auditWeights(); assert.equal((await brain.applyPlasticity({ reward, ticks: 11 })).applied, false);
      assert.deepEqual(brain.auditWeights(), learned, 'identical repeated reinforcement cannot count the same pair twice');
    } finally { await brain.dispose(); }
  }
});

test('zero gate, episode boundaries, quiet intervals and reset prevent stale or borrowed eligibility', async () => {
  const brain = await freshPair(), baseline = brain.auditWeights();
  try {
    for (const gate of ['reward-zero', 'modulator-zero'] as const) {
      await brain.beginPlasticityEpisode(); const start = brain.describeDiagnostics().tick;
      await fire(brain, 0, start + 1); await fire(brain, 1, start + 11);
      await brain.setModulators({ dopamine: gate === 'reward-zero' ? 1 : 0 });
      assert.equal((await brain.applyPlasticity({ reward: gate === 'reward-zero' ? 0 : 1, ticks: 11 })).applied, false);
      assert.equal(brain.readPlasticityState().retainedSpikes, 0);
      await brain.setModulators({ dopamine: 1 }); assert.equal((await brain.applyPlasticity({ reward: 1, ticks: 1000 })).applied, false);
    }
    await brain.beginPlasticityEpisode(); let start = brain.describeDiagnostics().tick;
    await fire(brain, 0, start + 1); await brain.beginPlasticityEpisode(); await fire(brain, 1, start + 11);
    assert.equal((await brain.applyPlasticity({ reward: 1, ticks: 1000 })).applied, false, 'a pre-spike from a previous episode is unavailable');
    await brain.beginPlasticityEpisode(); start = brain.describeDiagnostics().tick;
    await fire(brain, 0, start + 1); await fire(brain, 1, start + 11);
    await brain.resetToBaseline(); await brain.setModulators({ dopamine: 1 });
    assert.equal(brain.readPlasticityState().retainedSpikes, 0); assert.equal(brain.readPlasticityState().lastApplication, null);
    assert.equal((await brain.applyPlasticity({ reward: 1, ticks: 1000 })).applied, false);
    await brain.step(100); assert.equal((await brain.applyPlasticity({ reward: 1, ticks: 100 })).applied, false);
    assert.deepEqual(brain.auditWeights(), baseline);
  } finally { await brain.dispose(); }
});

test('bounded spike history rejects incomplete windows and discloses dropped evidence; new episodes clear it', () => {
  const history = new SpikePairHistory(2, 1, 2);
  history.record(1, [0]); history.record(2, [1]); history.record(3, [0]);
  assert.equal(history.describe(null).retainedSpikes, 2); assert.equal(history.describe(null).droppedSpikes, 1);
  assert.equal(history.describe(null).truncated, true); assert.equal(history.describe(null).storageBytes, 24);
  assert.throws(() => history.collect(3, 3), /exceeds complete retained/);
  assert.deepEqual([...history.collect(3, 2).spikes], [[1, [2]], [0, [3]]]);
  history.consume(3); assert.equal(history.collect(3, 100).spikes.size, 0);
  history.clear(3); assert.equal(history.describe(null).truncated, false);
  const timeBound = new SpikePairHistory(2, 10, 2); timeBound.record(1, [0]); timeBound.record(501, []);
  assert.equal(timeBound.describe(null).retainedSpikes, 0); assert.throws(() => timeBound.collect(501, 501), /exceeds complete retained/);
});

test('malformed spike observations fail atomically and cannot hang or contaminate eligibility', () => {
  for (const pre of [[NaN], [Infinity], [-1], [1.5], [12], [2, 1], [1, 1]]) {
    assert.throws(() => nearestSpikeEligibility(pre, [3], 11, 1));
    assert.throws(() => nearestSpikeEligibility([3], pre, 11, 1));
  }
  const history = new SpikePairHistory(2, 1, 2); history.record(1, [0]);
  const before = history.describe(null), events = [...history.collect(1, 1).spikes];
  for (const capture of [{ tick: 1, indices: [1] }, { tick: 0, indices: [1] }, { tick: NaN, indices: [] },
    { tick: 2, indices: [1, 2] }, { tick: 2, indices: [-1] }, { tick: 2, indices: [0, 0] }]) {
    assert.throws(() => history.record(capture.tick, capture.indices));
    assert.deepEqual(history.describe(null), before); assert.deepEqual([...history.collect(1, 1).spikes], events);
  }
  assert.throws(() => history.collect(2, 1)); assert.throws(() => history.collect(1, 0));
  assert.throws(() => history.consume(0)); assert.deepEqual(history.describe(null), before);
  history.record(2, [1]); assert.equal(history.collect(2, 2).spikes.size, 2);
});

test('learned working weights affect actual synaptic propagation and reset removes that effect', async () => {
  const trained = await freshPair(), control = await freshPair();
  try {
    for (const brain of [trained, control]) {
      await fire(brain, 0, 1); await fire(brain, 1, 11); await brain.setModulators({ dopamine: 1 });
      await brain.applyPlasticity({ reward: brain === trained ? 1 : 0, ticks: 11 });
      await brain.step(1000); await fire(brain, 0, 1012); await brain.step(3);
    }
    assert.ok((await trained.inspect(trained.neuronIdAt(1))).membraneMV > (await control.inspect(control.neuronIdAt(1))).membraneMV,
      'the next actual presynaptic spike uses the learned working weight');
    for (const brain of [trained, control]) {
      await brain.resetToBaseline(); await fire(brain, 0, 1016); await brain.step(3);
    }
    assert.deepEqual(await trained.activity({ offset: 0, count: 2 }), await control.activity({ offset: 0, count: 2 }));
    assert.deepEqual(trained.auditWeights(), control.auditWeights());
  } finally { await trained.dispose(); await control.dispose(); }
});

test('new backends share no learned memory, source mutations, eligibility or modulator gates', async () => {
  const graph = pairGraph(), sourceSites = graph.synapseCounts.slice(), sourceTargets = graph.targets.slice();
  const parent = new ScientificBackend(graph), peer = new ScientificBackend(graph); await parent.initialize({ seed: 1, tickMs: 1 }); await peer.initialize({ seed: 1, tickMs: 1 });
  const baseline = peer.auditWeights();
  try {
    await fire(parent, 0, 1); await fire(parent, 1, 11); await parent.setModulators({ dopamine: 1 });
    assert.equal((await parent.applyPlasticity({ reward: 1, ticks: 11 })).changedSynapses, 1);
    assert.equal(parent.auditWeights().baselineHash, baseline.baselineHash); assert.deepEqual(peer.auditWeights(), baseline);
    const child = new ScientificBackend(graph); await child.initialize({ seed: 7, tickMs: 1 });
    try {
      assert.deepEqual(child.auditWeights(), baseline); assert.equal(child.readPlasticityState().retainedSpikes, 0);
      assert.equal(child.readPlasticityState().lastApplication, null); assert.deepEqual(await child.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
      await child.setModulators({ dopamine: 1 }); assert.equal((await child.applyPlasticity({ reward: 1, ticks: 1000 })).applied, false);
      assert.deepEqual(child.auditWeights(), baseline);
    } finally { await child.dispose(); }
    const observed = parent.readPlasticityState(); assert.ok(Object.isFrozen(observed)); assert.ok(Object.isFrozen(observed.lastApplication));
    assert.throws(() => Object.assign(observed, { retainedSpikes: 999 }));
    assert.throws(() => Object.assign(observed.lastApplication!, { gate: 0 }));
    assert.equal(parent.readPlasticityState().lastApplication!.gate, 1);
    await parent.resetToBaseline(); assert.deepEqual(parent.auditWeights(), baseline);
    assert.deepEqual(await parent.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
    assert.deepEqual(parent.readPlasticityState().lastApplication, null);
    assert.deepEqual(graph.synapseCounts, sourceSites); assert.deepEqual(graph.targets, sourceTargets);
  } finally { await parent.dispose(); await peer.dispose(); }
});

test('episode recording and boundaries leave no-training neural trajectories identical', async () => {
  const a = new SandboxBackend(), b = new SandboxBackend();
  await a.initialize({ seed: 42, tickMs: 1 }); await b.initialize({ seed: 42, tickMs: 1 });
  try {
    const stimulus = { tick: 0, currents: a.describeDiagnostics(16).receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })) };
    await a.stimulate(stimulus); await b.stimulate(stimulus); const baseline = a.auditWeights();
    for (let segment = 0; segment < 4; segment++) {
      await b.beginPlasticityEpisode(); assert.deepEqual(await a.step(25), await b.step(25));
      assert.deepEqual(await a.activity({ offset: 0, count: 4096 }), await b.activity({ offset: 0, count: 4096 }));
    }
    assert.deepEqual(a.readRaster(), b.readRaster()); assert.deepEqual(a.auditWeights(), baseline); assert.deepEqual(b.auditWeights(), baseline);
  } finally { await a.dispose(); await b.dispose(); }
});

test('complete scientific graph uses bounded RAM history, sparse explicit reward and exact eligibility reset', async t => {
  const bytes = Uint8Array.from(await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url))), digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const graph = decodeGraph(bytes.buffer), brain = new ScientificBackend(graph); await brain.initialize({ seed: 42, tickMs: 1 });
  try {
    const baseline = brain.auditWeights(); await brain.beginPlasticityEpisode();
    await brain.stimulate({ tick: 0, currents: brain.describeDiagnostics(24).receptorIds.map(receptorId => ({ receptorId, currentNA: 1 })) });
    await brain.step(200); assert.deepEqual(brain.auditWeights(), baseline);
    const state = brain.readPlasticityState(); assert.equal(state.droppedSpikes, 0); assert.equal(state.storageBytes, PLASTICITY_RULE.maximumSpikes * 12);
    await brain.setModulators({ dopamine: 1 }); const start = performance.now(), result = await brain.applyPlasticity({ reward: 1, ticks: 200 }), elapsed = performance.now() - start;
    assert.ok(result.changedSynapses > 0); const application = brain.readPlasticityState().lastApplication!;
    assert.ok(application.eligiblePairs > 0); assert.ok(application.examinedEdges < graph.header.edgeCount);
    assert.equal(brain.auditWeights().baselineHash, baseline.baselineHash);
    assert.equal((await brain.applyPlasticity({ reward: 1, ticks: 200 })).applied, false);
    await brain.resetToBaseline(); assert.deepEqual(brain.auditWeights(), baseline); assert.equal(brain.readPlasticityState().retainedSpikes, 0);
    await brain.setModulators({ dopamine: 1 }); assert.equal((await brain.applyPlasticity({ reward: 1, ticks: 200 })).applied, false);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
    t.diagnostic(JSON.stringify({ neurons: graph.header.neuronCount, edges: graph.header.edgeCount, historyBytes: state.storageBytes, retainedSpikes: state.retainedSpikes, rewardApplyMs: elapsed, ...application }));
  } finally { await brain.dispose(); }
});
