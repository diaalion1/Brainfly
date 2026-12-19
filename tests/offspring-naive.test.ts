import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { createNaiveOffspringBrain } from '../src/reproduction/offspring.ts';

test('real reduced and complete scientific offspring instantiate naive baseline buffers despite parental learning', async t => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  const sourceHash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sourceHash, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const graph = decodeGraph(Uint8Array.from(bytes).buffer);
  for (const mode of ['SANDBOX', 'SCIENTIFIC'] as const) {
    const parent = mode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
    await parent.initialize({ seed: 42, tickMs: 1 });
    let child: SandboxBackend | ScientificBackend | undefined;
    try {
      const parentalBaseline = parent.auditWeights(), receptors = parent.describeDiagnostics(24).receptorIds;
      await parent.stimulate({ tick: 0, currents: receptors.map(receptorId => ({ receptorId, currentNA: 1 })) });
      await parent.step(200); await parent.setModulators({ dopamine: 1, octopamine: .5, serotonin: .25 });
      assert.ok((await parent.applyPlasticity({ reward: 1, ticks: 200 })).changedSynapses > 0);
      const learned = parent.auditWeights(); assert.notEqual(learned.workingHash, learned.baselineHash);
      const factoryCalls: { mode: string; seed: number }[] = [];
      child = await createNaiveOffspringBrain({ id: 'naive-child', sex: 'female', birthMode: mode, structureSeed: 999, position: { x: 0, y: .0007, z: 0 } }, mode, async (birthMode, structuralSeed) => {
        factoryCalls.push({ mode: birthMode, seed: structuralSeed });
        const brain = birthMode === 'SANDBOX' ? new SandboxBackend() : new ScientificBackend(graph);
        await brain.initialize({ seed: structuralSeed, tickMs: 1 }); return brain;
      });
      assert.deepEqual(factoryCalls, [{ mode, seed: 999 }]);
      const naive = child.auditWeights(); assert.equal(naive.changedSynapses, 0); assert.equal(naive.workingHash, naive.baselineHash);
      assert.equal(child.describeDiagnostics().tick, 0); assert.equal(child.descriptor().neuronCount, mode === 'SANDBOX' ? 4096 : 139255);
      assert.deepEqual(await child.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
      const reproductive = await child.readReproduction(); assert.equal(reproductive.matingDrive, 0); assert.equal(reproductive.receptivity, 0);
      assert.equal((await child.step(5)).spikes, 0, 'offspring inherits no held currents, activity or reward state');
      assert.deepEqual(parent.auditWeights(), learned, 'birth never resets or copies parent buffers');
      assert.equal(parent.auditWeights().baselineHash, parentalBaseline.baselineHash);
      if (mode === 'SCIENTIFIC') assert.equal(naive.baselineHash, parentalBaseline.baselineHash, 'full source graph baseline is preserved without invented inherited wiring');
      else assert.notEqual(naive.baselineHash, parentalBaseline.baselineHash, 'structural seed generates its own independent synthetic baseline');
      t.diagnostic(JSON.stringify({ mode, parentChangedSynapses: learned.changedSynapses, childChangedSynapses: naive.changedSynapses, parentBaselineHash: learned.baselineHash, childBaselineHash: naive.baselineHash }));
    } finally { await child?.dispose(); await parent.dispose(); }
  }
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sourceHash, 'the immutable installed source bytes are untouched');
});
