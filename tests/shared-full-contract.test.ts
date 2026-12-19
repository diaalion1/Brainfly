import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { BrainBackend } from '../src/contracts.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';

test('B0.5 same interface experiment uses real SANDBOX and complete SCIENTIFIC graphs, never a fixture', async t => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const graph = decodeGraph(Uint8Array.from(bytes).buffer);
  for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) {
    const backend = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
    const peer = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
    const brain: BrainBackend = backend;
    await brain.initialize({ seed: 20261021, tickMs: 1 });
    await peer.initialize({ seed: 20261022, tickMs: 1 });
    try {
      assert.equal(brain.descriptor().status, 'ready');
      assert.equal(brain.descriptor().neuronCount, mode === 'SANDBOX' ? 4096 : 139255);
      const baseline = backend.auditWeights(), peerBaseline = peer.auditWeights();
      const receptors = backend.describeDiagnostics(24).receptorIds;
      await brain.stimulate({ tick: 0, currents: receptors.map(receptorId => ({ receptorId, currentNA: 1 })) });
      const result = await brain.step(200), motors = await brain.readMotor();
      assert.ok(result.spikes > 0); assert.equal(result.lastTick, 200);
      assert.deepEqual(motors, result.motors);
      for (const value of Object.values(motors)) assert.ok(Number.isFinite(value) && Math.abs(value) <= 1);
      await brain.setModulators({ dopamine: 1, octopamine: .5, serotonin: .25 });
      assert.deepEqual(await brain.readModulators(), { dopamine: 1, octopamine: .5, serotonin: .25 });
      const learning = await brain.applyPlasticity({ reward: 1, ticks: 200 });
      assert.equal(learning.applied, true); assert.ok(learning.changedSynapses > 0);
      assert.equal(backend.auditWeights().baselineHash, baseline.baselineHash);
      assert.equal(peer.describeDiagnostics().tick, 0);
      assert.deepEqual(await peer.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
      assert.deepEqual(peer.auditWeights(), peerBaseline);
      await brain.resetToBaseline();
      assert.deepEqual(backend.auditWeights(), baseline);
      assert.equal(backend.describeDiagnostics().tick, 200, 'baseline reset retains the monotonic session clock');
      assert.equal((await brain.step(5)).spikes, 0, 'reset clears held currents and neural activity');
      assert.deepEqual(await brain.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
      if (mode === 'SCIENTIFIC') {
        assert.match(backend.describeDiagnostics().motorMapping, /Unmapped/);
        assert.ok(Object.values(motors).every(value => value === 0), 'Phase 3 body mapping is still explicitly unavailable');
      }
      t.diagnostic(JSON.stringify({ mode, neurons: brain.descriptor().neuronCount, spikes: result.spikes, changedSynapses: learning.changedSynapses, motors }));
    } finally { await brain.dispose(); await peer.dispose(); }
  }
});
