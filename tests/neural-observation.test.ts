import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { graphFromEdges } from '../src/brain/graph.ts';

for (const mode of ['SANDBOX', 'SCIENTIFIC fixture'] as const) {
  test(`${mode} spike observer copies exact IDs and cumulative counts; reset clears counts while time stays monotonic`, async () => {
    const brain = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graphFromEdges({
      release: 'Three-cell observer fixture, not full FlyWire', scope: 'fixture', neuronCount: 3,
      neuronIds: new BigUint64Array([720575940000000001n, 720575940000000002n, 720575940000000003n]),
      roles: new Uint8Array([1, 0, 3]), edges: [{ from: 0, to: 1, sites: 200 }, { from: 1, to: 2, sites: 200 }],
    }));
    assert.throws(() => brain.readSpikeCounts(), /Initialize/);
    await brain.initialize({ seed: 20261021, tickMs: 1 });
    try {
      const initial = brain.readSpikeCounts(); assert.equal(initial.tick, 0); assert.equal(initial.tickMs, 1);
      assert.equal(initial.counts.length, brain.descriptor().neuronCount); assert.equal(initial.neuronIds.length, initial.counts.length);
      assert.equal(initial.counts.reduce((sum, count) => sum + count, 0), 0);
      const receptors = brain.describeDiagnostics(16).receptorIds;
      await brain.stimulate({ tick: 0, currents: receptors.map(receptorId => ({ receptorId, currentNA: 1 })) });
      const first = await brain.step(100), observed = brain.readSpikeCounts();
      assert.ok(first.spikes > 0); assert.equal(observed.tick, 100); assert.equal(observed.counts.reduce((sum, count) => sum + count, 0), first.spikes);
      for (let index = 0; index < observed.neuronIds.length; index++) assert.equal(observed.neuronIds[index].toString(), brain.neuronIdAt(index));
      const firstCount = observed.counts[0], firstId = observed.neuronIds[0];
      observed.counts[0] = 0xffffffff; observed.neuronIds[0] = 7n;
      assert.equal(brain.readSpikeCounts().counts[0], firstCount); assert.equal(brain.readSpikeCounts().neuronIds[0], firstId);
      const second = await brain.step(50), later = brain.readSpikeCounts();
      assert.equal(later.tick, 150); assert.equal(later.counts.reduce((sum, count) => sum + count, 0), first.spikes + second.spikes);
      await brain.resetToBaseline();
      const reset = brain.readSpikeCounts(); assert.equal(reset.tick, 150); assert.equal(reset.tickMs, 1); assert.deepEqual(reset.neuronIds, initial.neuronIds);
      assert.equal(reset.counts.reduce((sum, count) => sum + count, 0), 0);
      await brain.step(5); assert.equal(brain.readSpikeCounts().tick, 155); assert.equal(brain.readSpikeCounts().counts.reduce((sum, count) => sum + count, 0), 0);
    } finally { await brain.dispose(); }
    assert.throws(() => brain.readSpikeCounts(), /Initialize/);
  });
}
