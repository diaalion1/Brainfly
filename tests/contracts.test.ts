import test from 'node:test';
import assert from 'node:assert/strict';
import type { BrainBackend, Fly, Mode, Recording } from '../src/contracts.ts';
import { ContractBrainStub, MODE_CONFIRMATION, ModeCoordinator, SANDBOX_POPULATIONS, ZERO_MOTORS, stubFactory } from '../src/brain-stubs.ts';
import { AssetProviderStub, BodyStub, CommunicationStub, MotorStub, NeuralViewStub, RecorderStub, RecordingAdapterStub, ReplayPlayerStub, ReplayVerifierStub, ReproductionStub, ScentStub, SensoryStub, TrainingStub, WorldStub } from '../src/module-stubs.ts';

for (const mode of ['SANDBOX', 'SCIENTIFIC'] as Mode[]) {
  test(`${mode}: shared stimulus/motor/plasticity contract fixture (NOT real B0.5)`, async () => {
    const brain: BrainBackend = await stubFactory(1)(mode, 20261021);
    const descriptor = brain.descriptor();
    assert.equal(descriptor.status, 'stub'); assert.match(descriptor.badge, /CONTRACT STUB/); assert.equal(descriptor.neuronCount, 0);
    await brain.stimulate({ tick: 0, currents: [{ receptorId: 'receptor:0', currentNA: 1 }] });
    const step = await brain.step(10); assert.equal(step.lastTick, 10); assert.equal(step.status, 'stub');
    assert.deepEqual(await brain.readMotor(), ZERO_MOTORS);
    await brain.setModulators({ dopamine: 1 }); assert.equal((await brain.readModulators()).dopamine, 1);
    assert.deepEqual(await brain.applyPlasticity({ reward: 1, ticks: 10 }), { applied: false, changedSynapses: 0, status: 'stub' });
    assert.deepEqual((await brain.activity({ offset: 0, count: 10 })).spikes, []);
    await assert.rejects(brain.inspect('neuron:0'), /no neuron/);
    await assert.rejects(brain.perturb({ kind: 'silence', id: 'neuron:0', value: 0, ticks: 1 }), /No neurons/);
    await brain.resetToBaseline(); assert.equal((await brain.readModulators()).dopamine, 0);
    assert.equal((await brain.step(1)).lastTick, 11); // baseline reset does not rewind time
    await brain.dispose(); await assert.rejects(brain.step(1), /Initialize/);
    assert.equal('restore' in brain, false); assert.equal('importWeights' in brain, false);
  });
  test(`${mode}: lifecycle, receptor-only stimuli and extreme input rejection`, async () => {
    const brain = new ContractBrainStub(mode);
    await assert.rejects(brain.step(1)); await brain.initialize({ seed: 0, tickMs: 1 });
    await assert.rejects(brain.initialize({ seed: 0, tickMs: 1 }));
    for (const receptorId of ['motor:0', 'receptor:192', 'receptor:-1']) await assert.rejects(brain.stimulate({ tick: 0, currents: [{ receptorId, currentNA: 1 }] }));
    for (const ticks of [-1, 0, .5, Infinity, 10001]) await assert.rejects(brain.step(ticks));
    await assert.rejects(brain.setModulators({ dopamine: 2, serotonin: .4 }));
    assert.equal((await brain.readModulators()).serotonin, 0); // no partial writes
    await assert.rejects(brain.setModulators({ dopamine: NaN }));
    await assert.rejects(brain.setModulators({ toString: .5 } as unknown as { dopamine: number }), /Unknown modulator/);
    for (let i = 0; i < 100; i++) { await brain.setModulators({ dopamine: 1 }); await brain.resetToBaseline(); }
    assert.equal((await brain.readModulators()).dopamine, 0);
  });
}
test('planned sandbox count is exactly 4096; neither fixture pretends it is loaded', () => {
  assert.equal(Object.values(SANDBOX_POPULATIONS).reduce((a, b) => a + b, 0), 4096);
});
const fly: Fly = { id: 'fly:1', sex: 'female', birthMode: 'SANDBOX', structureSeed: 7, position: { x: 1, y: 0, z: 2 } };
test('confirmed mode switch resets target, disposes old handle and preserves external world/scent/paint/lineage snapshots', async () => {
  const factory = stubFactory(1), old = await factory('SANDBOX', 1);
  await old.setModulators({ dopamine: 1 });
  const world = new WorldStub(), scent = new ScentStub(); world.spawn(fly);
  scent.emit({ id: 's:1', chemical: 'cVA', position: fly.position, emissionPerSecond: 1 }); scent.paint(fly.id, 'cVA', 2);
  const before = { world: world.snapshot(), scent: scent.snapshot() };
  const modes = new ModeCoordinator('SANDBOX', new Map([[fly.id, old]]), factory);
  assert.equal(MODE_CONFIRMATION, 'Switching brain modes resets all learned weights. Continue?');
  assert.equal(await modes.switchTo('SCIENTIFIC', false, 1), 'cancelled'); assert.equal(modes.brains().get(fly.id), old);
  assert.equal((await old.readModulators()).dopamine, 1);
  assert.equal(await modes.switchTo('SCIENTIFIC', true, 1), 'switched');
  assert.equal((await modes.brains().get(fly.id)!.readModulators()).dopamine, 0);
  assert.match(modes.brains().get(fly.id)!.descriptor().badge, /SCIENTIFIC CONTRACT STUB/);
  assert.deepEqual({ world: world.snapshot(), scent: scent.snapshot() }, before);
  await assert.rejects(old.step(1));
});
test('multi-fly switch failure rolls back all brains and disposes staged targets', async () => {
  const factory = stubFactory(1), a = await factory('SANDBOX', 1), b = await factory('SANDBOX', 2);
  let calls = 0; let staged: BrainBackend | null = null;
  const coordinator = new ModeCoordinator('SANDBOX', new Map([['a', a], ['b', b]]), async (mode, seed) => {
    if (++calls === 2) throw new Error('asset missing'); staged = await factory(mode, seed); return staged;
  });
  await assert.rejects(coordinator.switchTo('SCIENTIFIC', true, 1), /asset missing/);
  assert.equal(coordinator.mode, 'SANDBOX'); assert.equal(coordinator.brains().get('a'), a); await a.step(1); await b.step(1);
  await assert.rejects((staged as unknown as BrainBackend).step(1));
});
test('rapid concurrent switches reject while transaction is staging', async () => {
  const factory = stubFactory(1), brain = await factory('SANDBOX', 1);
  let resolveGate: () => void = () => {};
  const gate = new Promise<void>(resolve => { resolveGate = resolve; });
  const coordinator = new ModeCoordinator('SANDBOX', new Map([['a', brain]]), async (m, s) => { await gate; return factory(m, s); });
  const first = coordinator.switchTo('SCIENTIFIC', true, 0);
  await assert.rejects(coordinator.switchTo('SCIENTIFIC', true, 0), /in progress/); resolveGate(); await first;
});
test('50 independent fixture handles repeatedly switch/reset without sharing modulators', async () => {
  const factory = stubFactory(1);
  const entries = await Promise.all(Array.from({ length: 50 }, async (_, index) => [String(index), await factory('SANDBOX', index)] as const));
  const modes = new ModeCoordinator('SANDBOX', new Map(entries), factory);
  await entries[0][1].setModulators({ dopamine: 1 });
  assert.equal((await entries[1][1].readModulators()).dopamine, 0);
  for (let i = 0; i < 8; i++) {
    await modes.switchTo(i % 2 === 0 ? 'SCIENTIFIC' : 'SANDBOX', true, 20261021);
    for (const brain of modes.brains().values()) {
      assert.equal((await brain.readModulators()).dopamine, 0);
      await brain.resetToBaseline();
    }
  }
  assert.equal(new Set(modes.brains().values()).size, 50);
});
test('all non-brain module stubs callable without fabricated simulation results', async () => {
  const world = new WorldStub(), scent = new ScentStub(), body = new BodyStub();
  world.spawn(fly); assert.throws(() => world.spawn(fly)); world.damage(fly.id, 'antenna', 1); world.step(.001, {});
  const detached = world.snapshot(); assert.equal(detached.flies.length, 1);
  scent.emit({ id: 's', chemical: 'custom', position: fly.position, emissionPerSecond: 1 }); scent.paint(fly.id, 'custom', 1);
  scent.step(.01, { x: 0, y: 0, z: 0 }); assert.deepEqual(scent.sampleScent(fly.position).concentration, {});
  scent.removePaint(fly.id, 'custom'); assert.equal(scent.snapshot().paint.length, 0);
  assert.deepEqual(new SensoryStub().sample(world.snapshot(), scent, fly).currents, []);
  new MotorStub().apply(fly.id, ZERO_MOTORS, body, .001); assert.equal(body.snapshot(fly.id).status, 'stub');
  const comms = new CommunicationStub(); comms.observe(1, []); assert.equal(comms.study().label, 'Statistical inference');
  const repro = new ReproductionStub(); assert.deepEqual(repro.evaluate(1, {}).offspring, []); assert.deepEqual(repro.lineage().links, []);
  const training = new TrainingStub(); assert.equal((await training.trial({ tick: 1, fly: fly.id, cue: 'light', reward: 1 })).applied, false);
  await training.reset(); assert.deepEqual(training.curves().samples, []);
  const brain = await stubFactory(1)('SANDBOX', 1); assert.equal((await new NeuralViewStub().read(brain, { offset: 0, count: 1 })).status, 'stub');
  await assert.rejects(new AssetProviderStub().load('/local.bin', { schema: 1, release: '783', source: 'public', license: 'pending', sha256: '', neurons: 0, directedConnections: 0, synapseSites: 0, filters: [] }), /No connectome/);
  assert.equal((await new RecordingAdapterStub().capture(1)).frame, null);
  const recording: Recording = { schema: 1, engineHash: 'fixture', contractVersion: 1, assetHashes: [], seed: 1, tickMs: 1, capturedAt: '2026-10-21T00:00:00Z', captureRenderFPS: 4, inputs: [], frames: [] };
  const recorder = new RecorderStub(); recorder.start(recording); recorder.append({ version: 1, tick: 0, sequence: 0, source: 'test', kind: 'fixture', payload: null }, { tick: 0, mode: 'SANDBOX', state: {}, sha256: '' });
  assert.equal(recorder.stop().recording, null);
  const player = new ReplayPlayerStub(); assert.throws(() => player.load(recording)); assert.throws(() => player.frame(0)); assert.throws(() => player.scrub(0)); assert.throws(() => player.play(60)); player.pause();
  assert.match(player.label(0), /capture fps unavailable/);
  assert.equal((await new ReplayVerifierStub().verify(recording)).status, 'unavailable');
  world.remove(fly.id); assert.equal(world.snapshot().flies.length, 0); assert.equal(detached.flies.length, 1);
});
