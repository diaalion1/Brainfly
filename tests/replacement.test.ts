import test from 'node:test';
import assert from 'node:assert/strict';
import { ModeCoordinator } from '../src/brain-stubs.ts';
import type { BrainFactory } from '../src/brain-stubs.ts';
import { SandboxBackend, ScientificBackend } from '../src/brain/backends.ts';
import { graphFromEdges } from '../src/brain/graph.ts';
import { WorldPhysics, ParticleScentField } from '../src/world/index.ts';

function factory(release: string): BrainFactory {
  return async (mode, seed) => {
    assert.equal(mode, 'SCIENTIFIC');
    const brain = new ScientificBackend(graphFromEdges({ release, scope: 'fixture', neuronCount: 3, roles: new Uint8Array([1, 0, 3]), edges: [{ from: 0, to: 1, sites: 200 }, { from: 1, to: 2, sites: 200 }] }));
    await brain.initialize({ seed, tickMs: 1 }); return brain;
  };
}

test('same-mode baseline replacement requires confirmation, stages fresh brains and preserves external world/scent', async () => {
  const regular = factory('Regular scientific fixture'), alternate = factory('Alternate scientific fixture');
  const a = await regular('SCIENTIFIC', 1), b = await regular('SCIENTIFIC', 2);
  const coordinator = new ModeCoordinator('SCIENTIFIC', new Map([['a', a], ['b', b]]), regular);
  const world = new WorldPhysics(), scent = new ParticleScentField({ seed: 20261021 });
  for (const id of ['a', 'b']) world.spawn({ id, sex: 'female', birthMode: 'SCIENTIFIC', structureSeed: 20261021, position: { x: id === 'a' ? -.003 : .003, y: .0007, z: 0 } });
  scent.paint('a', 'alarm', .01); scent.updateFlyPosition('a', world.getFly('a').position); scent.step(.02, { x: .001, y: 0, z: 0 });
  const environment = () => ({ world: world.snapshot(), bodies: world.bodies(), scent: scent.snapshot(), parcels: scent.particles() });
  const before = environment();
  await a.stimulate({ tick: 0, currents: [{ receptorId: 'receptor:0', currentNA: 1 }] }); await a.step(100); await a.setModulators({ dopamine: 1 });
  const learned = await a.applyPlasticity({ reward: 1, ticks: 100 }); assert.ok(learned.changedSynapses > 0);
  let staged = 0;
  const override: BrainFactory = async (...args) => { staged++; return alternate(...args); };
  assert.equal(await coordinator.switchTo('SCIENTIFIC', false, 3, { replace: true, factory: override }), 'cancelled');
  assert.equal(staged, 0); assert.equal(coordinator.brains().get('a'), a); assert.deepEqual(await a.readModulators(), { dopamine: 1, octopamine: 0, serotonin: 0 });
  assert.equal(await coordinator.switchTo('SCIENTIFIC', true, 3, { factory: override }), 'unchanged'); assert.equal(staged, 0);
  assert.equal(await coordinator.switchTo('SCIENTIFIC', true, 3, { replace: true, factory: override }), 'switched'); assert.equal(staged, 2);
  for (const replacement of coordinator.brains().values()) {
    assert.equal(replacement.descriptor().mode, 'SCIENTIFIC'); assert.equal(replacement.descriptor().release, 'Alternate scientific fixture');
    assert.deepEqual(await replacement.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 }); assert.equal((await replacement.step(5)).spikes, 0);
  }
  assert.deepEqual(environment(), before); await assert.rejects(a.step(1), /Initialize/); await assert.rejects(b.step(1), /Initialize/);
  // The override is transaction-local; later regular replacement uses the original factory.
  await coordinator.switchTo('SCIENTIFIC', true, 5, { replace: true });
  for (const replacement of coordinator.brains().values()) { assert.equal(replacement.descriptor().release, 'Regular scientific fixture'); await replacement.dispose(); }
});

test('failed same-mode replacement disposes staged brains and retains every original handle/state', async () => {
  const regular = factory('Original scientific fixture'), a = await regular('SCIENTIFIC', 1), b = await regular('SCIENTIFIC', 2);
  const coordinator = new ModeCoordinator('SCIENTIFIC', new Map([['a', a], ['b', b]]), regular);
  await a.setModulators({ dopamine: .5 }); await a.step(7);
  let staged: ScientificBackend | null = null, calls = 0;
  const fail: BrainFactory = async (mode, seed) => {
    if (++calls === 2) throw new Error('Target baseline unavailable');
    staged = await factory('Staged replacement fixture')(mode, seed) as ScientificBackend; return staged;
  };
  await assert.rejects(coordinator.switchTo('SCIENTIFIC', true, 3, { replace: true, factory: fail }), /unavailable/);
  assert.equal(coordinator.mode, 'SCIENTIFIC'); assert.equal(coordinator.brains().get('a'), a); assert.equal(coordinator.brains().get('b'), b);
  assert.deepEqual(await a.readModulators(), { dopamine: .5, octopamine: 0, serotonin: 0 }); assert.equal((await a.step(1)).firstTick, 7);
  assert.ok(staged); await assert.rejects((staged as ScientificBackend).step(1), /Initialize/);
  await Promise.all([a.dispose(), b.dispose()]);
});

test('cleanup failure after commit reports an error while the new mode and fresh descriptor remain authoritative', async () => {
  const old = new SandboxBackend(); await old.initialize({ seed: 20261021, tickMs: 1 });
  const disposeOld = old.dispose.bind(old);
  old.dispose = async () => { throw new Error('Old backend cleanup failed'); };
  const coordinator = new ModeCoordinator('SANDBOX', new Map([['a', old]]), factory('Committed scientific fixture'));
  try {
    await assert.rejects(coordinator.switchTo('SCIENTIFIC', true, 20261021), /Mode changed; old backend cleanup failed/);
    assert.equal(coordinator.mode, 'SCIENTIFIC');
    const replacement = coordinator.brains().get('a')!;
    assert.notEqual(replacement, old); assert.equal(replacement.descriptor().mode, 'SCIENTIFIC');
    assert.equal(replacement.descriptor().status, 'ready'); assert.equal(replacement.descriptor().release, 'Committed scientific fixture');
    assert.equal((await replacement.step(5)).status, 'ready');
    assert.deepEqual(await replacement.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
    assert.equal(await coordinator.switchTo('SCIENTIFIC', true, 20261022, { replace: true }), 'switched', 'transaction unlocks after cleanup error');
  } finally { await disposeOld(); for (const brain of coordinator.brains().values()) await brain.dispose(); }
});
