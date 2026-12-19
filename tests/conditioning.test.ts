import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSandboxGraph, SANDBOX_CONDITIONING } from '../src/brain/sandbox.ts';

// Execute the same real-backend protocol used by the exported development
// assay. The module is JavaScript so the executable report remains standalone.
const assay = new URL('../scripts/conditioning-assay.mjs', import.meta.url).href;
const { runConditioningCase } = await import(assay);
const reversalAssay = new URL('../scripts/conditioning-reversal-assay.mjs', import.meta.url).href;
const { runConditioningReversalCase } = await import(reversalAssay);

test('dedicated synthetic feeding relays have no legacy broad motor inputs or cross-cue synapses', () => {
  const graph = buildSandboxGraph(20261023);
  const inside = (index: number, range: readonly number[]): boolean => index >= range[0] && index < range[1];
  let weakCueEdges = 0;
  for (let source = 0; source < graph.header.neuronCount; source++) {
    for (let edge = graph.rowOffsets[source]; edge < graph.rowOffsets[source + 1]; edge++) {
      const target = graph.targets[edge];
      if (inside(target, SANDBOX_CONDITIONING.motor)) assert.ok(inside(source, SANDBOX_CONDITIONING.descending));
      if (inside(target, SANDBOX_CONDITIONING.descending)) assert.ok(inside(source, SANDBOX_CONDITIONING.feeding));
      if (inside(target, SANDBOX_CONDITIONING.feeding)) {
        assert.ok(inside(source, SANDBOX_CONDITIONING.cue) || inside(source, SANDBOX_CONDITIONING.odorCue) || inside(source, SANDBOX_CONDITIONING.inhibitory) || source >= 3752 && source < 3756);
        if (inside(source, SANDBOX_CONDITIONING.inhibitory)) assert.equal(graph.transmitter[source], 2);
        if (inside(source, SANDBOX_CONDITIONING.cue) || inside(source, SANDBOX_CONDITIONING.odorCue)) {
          weakCueEdges++; assert.equal(graph.synapseCounts[edge], SANDBOX_CONDITIONING.cueSites);
        }
      }
    }
  }
  assert.equal(weakCueEdges, 64);
});

for (const cueType of ['light', 'food-odor']) {
  test(`${cueType}: actual spike pairing acquires cue-only proboscis output, remains cue-specific and relearns after exact reset`, async () => {
    const row = await runConditioningCase({ cueType, retrain: true, physical: false });
    assert.ok(Object.values(row.checks).every(Boolean), JSON.stringify(row.checks));
    assert.equal(row.pre.meanProboscis, 0); assert.equal(row.pre.spikes.proboscisMotor, 0);
    assert.ok(row.post.spikes.feedingRelay > 0); assert.ok(row.post.spikes.proboscisMotor > 0);
    assert.ok(row.training.some((trial: { diagnostic: { eligibility: { pairs: number; value: number } } }) => trial.diagnostic.eligibility.pairs > 0 && trial.diagnostic.eligibility.value > 0));
    assert.equal(row.training[0].sample.motors.proboscis, 0);
    assert.ok(row.training.at(-1).sample.motors.proboscis > .02);
    assert.equal(row.baseline.baselineHash, row.learned.baselineHash);
    assert.ok(row.learned.changedSynapses > 0);
    assert.equal(row.reset.meanProboscis, 0);
    assert.equal(row.retrained.post.meanProboscis, row.post.meanProboscis);
  });
}

for (const condition of ['cue-only', 'sugar-only', 'unpaired', 'reward-zero', 'gate-zero', 'sugar-input-silenced', 'cue-input-silenced', 'feeding-path-silenced', 'motor-silenced']) {
  test(`conditioning causal control: ${condition} cannot produce a cue-only acquired proboscis motor response`, async () => {
    const row = await runConditioningCase({ condition, physical: false });
    assert.ok(Object.values(row.checks).every(Boolean), JSON.stringify(row.checks));
    assert.ok(row.post.meanProboscis < 1e-6); assert.equal(row.post.spikes.proboscisMotor, 0);
    if (condition === 'reward-zero' || condition === 'gate-zero' || condition === 'cue-only') assert.equal(row.learned.changedSynapses, 0);
  });
}

for (const cueType of ['light', 'food-odor']) {
  test(`${cueType}: negative-reward actual spike pairing learns inhibitory feeding suppression, reversed by removing those neurons`, async () => {
    const row = await runConditioningReversalCase({ cueType, physical: false });
    assert.ok(Object.values(row.checks).every(Boolean), JSON.stringify(row.checks));
    assert.ok(row.challenged.spikes.inhibitory > 0); assert.equal(row.challenged.spikes.motor, 0);
    assert.ok(row.inhibitoryRemoved.spikes.motor > 0);
    assert.ok(row.aversive.every((trial: { spikes: { noxious: number } }) => trial.spikes.noxious > 0));
  });
}

for (const condition of ['gate-zero', 'reward-zero', 'unpaired', 'noxious-input-silenced', 'inhibitory-path-silenced']) {
  test(`punishment association causal control: ${condition} prevents learned cue inhibition`, async () => {
    const row = await runConditioningReversalCase({ condition, physical: false });
    assert.ok(Object.values(row.checks).every(Boolean), JSON.stringify(row.checks));
    assert.equal(row.challenged.spikes.inhibitory, 0); assert.ok(row.challenged.spikes.motor > 0);
    if (condition === 'noxious-input-silenced') assert.ok(row.aversive.every((trial: { spikes: { noxious: number } }) => trial.spikes.noxious === 0));
  });
}
