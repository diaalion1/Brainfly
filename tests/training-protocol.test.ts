import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { MotorChannels } from '../src/contracts.ts';
import type { PlasticityState } from '../src/brain/plasticity.ts';
import type { RpcRequest, RpcResponse, BatchResult } from '../src/runtime/protocol.ts';
import { BrainWorkerPool } from '../src/runtime/worker-client.ts';
import type { WorkerBrainClient, WorkerEndpoint } from '../src/runtime/worker-client.ts';
import { SessionTraining } from '../src/training/session.ts';
import type { TrainingControls, TrainingProtocol } from '../src/training/cues.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';

const controls: TrainingControls = { cueType: 'food-odor', intensity: .8, outcome: 'sugar', strength: .8, dopamine: 1, windowTicks: 500 };
const strongest = (motors: MotorChannels): number => Math.max(...Object.values(motors).map(Math.abs));

test('staged training runs through the actual worker bridge with exact neural boundaries and private RAM memory', async context => {
  let receive: (event: MessageEvent<RpcRequest>) => void = () => {};
  const listeners: ((event: { data: RpcResponse }) => void)[] = [], messages: RpcRequest[] = [];
  const taskGlobal = globalThis as unknown as { self?: unknown }, previous = taskGlobal.self;
  taskGlobal.self = {
    addEventListener(_type: string, callback: typeof receive) { receive = callback; },
    postMessage(response: RpcResponse) { for (const listener of listeners) listener({ data: structuredClone(response) }); },
  };
  const endpoint: WorkerEndpoint = {
    postMessage(request) { const copied = structuredClone(request); messages.push(copied); receive({ data: copied } as MessageEvent<RpcRequest>); },
    addEventListener(type, listener) { if (type === 'message') listeners.push(listener); }, terminate() {},
  };
  context.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => new Response(await readFile(new URL(`../public${new URL(String(url)).pathname}`, import.meta.url))));
  const pool = new BrainWorkerPool(endpoint, 'http://127.0.0.1/'), brains: WorkerBrainClient[] = [];
  const create = async (mode: 'SANDBOX' | 'SCIENTIFIC' = 'SANDBOX'): Promise<WorkerBrainClient> => { const brain = await pool.create(mode, 20261023, 1); brains.push(brain); return brain; };
  const readState = (brain: WorkerBrainClient): Promise<PlasticityState> => pool.request('call', { method: 'readPlasticityState', payload: null }, brain.id);
  const session = (brain: WorkerBrainClient, flyId: string) => {
    const clock = { tick: 0 };
    return { brain, flyId, clock, training: new SessionTraining(brain, { flyId, tickMs: 1, readTick: () => clock.tick }) };
  };
  type Trial = ReturnType<typeof session>;
  const advance = async (trial: Trial, ticks: number): Promise<BatchResult> => {
    const pending = trial.training.pending(); assert.ok(pending);
    const result = await pool.advance(new Map([[trial.flyId, trial.brain]]), ticks,
      { [trial.flyId]: { levels: {}, trainingCurrents: pending.currents } }, true);
    trial.clock.tick += result.frames.length;
    for (const frame of result.frames) trial.training.observeMotor(frame.motors[trial.flyId]);
    return result;
  };
  const complete = async (trial: Trial, protocol: TrainingProtocol) => {
    const tick = trial.clock.tick; await trial.training.startProtocol({ ...protocol, tick });
    const cue = await advance(trial, Math.floor(protocol.windowTicks / 2)); await trial.training.advancePhase(trial.clock.tick);
    const outcome = await advance(trial, protocol.windowTicks - cue.frames.length);
    return { cue, outcome, history: await readState(trial.brain), sample: await trial.training.finishTrial(trial.clock.tick) };
  };
  try {
    await import('../src/runtime/brain.worker.ts');
    await context.test('250 ms cue-only mean uses every actual frame and excludes all outcome responses', async () => {
      const brain = await create(), trial = session(brain, 'measured'), protocol = await brain.buildTrainingProtocol(controls);
      await trial.training.startProtocol({ ...protocol, tick: 0 });
      assert.equal(trial.training.pending()!.phase, 'cue'); assert.equal(trial.training.pending()!.nextBoundaryTick, 250);
      assert.deepEqual(trial.training.pending()!.currents, protocol.cueCurrents);
      assert.deepEqual(await brain.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
      const first = await advance(trial, 249);
      await assert.rejects(trial.training.advancePhase(249), /exact cue-only/);
      assert.equal(trial.training.pending()!.phase, 'cue');
      const lastCue = await advance(trial, 1), cueFrames = [...first.frames, ...lastCue.frames];
      await trial.training.advancePhase(250);
      assert.equal(trial.training.pending()!.phase, 'outcome'); assert.equal(trial.training.pending()!.nextBoundaryTick, 500);
      assert.deepEqual(trial.training.pending()!.currents, protocol.currents);
      assert.equal((await brain.readModulators()).dopamine, 1);
      const firstOutcome = await advance(trial, 249);
      await assert.rejects(trial.training.finishTrial(499), /complete cue window/);
      const lastOutcome = await advance(trial, 1), outcomeFrames = [...firstOutcome.frames, ...lastOutcome.frames];
      const sample = await trial.training.finishTrial(500);
      assert.equal(sample.startTick, 0); assert.equal(sample.tick, 500); assert.equal(sample.responseWindowTicks, 250); assert.equal(sample.responseSamples, 250);
      assert.equal(sample.response, cueFrames.reduce((sum, frame) => sum + strongest(frame.motors.measured), 0) / 250);
      for (const channel of Object.keys(sample.motors) as (keyof MotorChannels)[]) {
        assert.equal(sample.motors[channel], cueFrames.reduce((sum, frame) => sum + frame.motors.measured[channel], 0) / 250);
      }
      const wholeTrialMean = [...cueFrames, ...outcomeFrames].reduce((sum, frame) => sum + strongest(frame.motors.measured), 0) / 500;
      assert.notEqual(sample.response, wholeTrialMean, 'including reinforcement frames would change this measured response');
      assert.ok(sample.changedSynapses > 0); assert.equal(trial.training.pending(), null);
      assert.deepEqual(await brain.readModulators(), { dopamine: 0, octopamine: 0, serotonin: 0 });
      assert.equal((await brain.refreshDiagnostics()).tick, 500);
    });

    await context.test('both phases inject declared receptors and outcome source cells spike only after its boundary', async () => {
      const brain = await create(), trial = session(brain, 'routing'), protocol = await brain.buildTrainingProtocol({ ...controls, cueType: 'light', outcome: 'punishment' });
      const outcomeIndices = new Set(protocol.reinforcementCurrents.map(current => Number(current.receptorId) - 1));
      const declared = new Set(buildSandboxReceptorProfile().receptors.map(receptor => receptor.id));
      for (const current of protocol.currents) { assert.ok(declared.has(current.receptorId)); assert.match((await brain.inspect(current.receptorId)).role, /visual|mechano/); }
      await trial.training.startProtocol({ ...protocol, tick: 0 });
      const cue = await advance(trial, 250);
      assert.ok(cue.frames.some(frame => (frame.spikes?.routing?.length ?? 0) > 0));
      assert.ok(cue.frames.every(frame => frame.spikes?.routing?.every(index => !outcomeIndices.has(index))), 'noxious afferents do not receive a cue-only current');
      await trial.training.advancePhase(250); const outcome = await advance(trial, 250);
      assert.ok(outcome.frames.some(frame => frame.spikes?.routing?.some(index => outcomeIndices.has(index))), 'second-half noxious currents reach actual declared afferents');
      const sample = await trial.training.finishTrial(500); assert.equal(sample.reward, -.8); assert.equal(sample.outcome, 'punishment');
      const calls = messages.filter(message => message.brainId === brain.id && message.command === 'call').map(message => (message.payload as { method: string }).method);
      assert.ok(calls.includes('beginPlasticityEpisode')); assert.equal(calls.includes('perturb'), false);
      assert.ok(calls.every(method => !/setMotor|applyMotor|move|force/i.test(method)), 'training issues no motor or body command');
    });

    await context.test('late boundaries and missing acknowledged cue frames cannot fabricate a completed measurement', async () => {
      const brain = await create(), trial = session(brain, 'boundaries'), protocol = await brain.buildTrainingProtocol(controls), baseline = await brain.auditWeights();
      await trial.training.startProtocol({ ...protocol, tick: 0 }); await advance(trial, 251);
      await assert.rejects(trial.training.advancePhase(251), /exact cue-only/);
      assert.equal(trial.training.curves().samples.length, 0); assert.deepEqual(await brain.auditWeights(), baseline);
      await trial.training.reset();
      await trial.training.startProtocol({ ...protocol, tick: 251 });
      await brain.step(250); trial.clock.tick = 501;
      await assert.rejects(trial.training.advancePhase(501), /every actual acknowledged/);
      assert.equal(trial.training.curves().samples.length, 0); assert.deepEqual(await brain.auditWeights(), baseline);
      await trial.training.reset();
      await trial.training.startProtocol({ ...protocol, tick: 501 }); await advance(trial, 250); await trial.training.advancePhase(751); await advance(trial, 251);
      await assert.rejects(trial.training.finishTrial(1002), /exact final boundary/);
      assert.equal(trial.training.curves().samples.length, 0); assert.deepEqual(await brain.auditWeights(), baseline);
      await trial.training.reset(); assert.equal(trial.training.pending(), null);
    });

    await context.test('probe and explicit zero gate leave working weights unchanged and restore operator modulators', async () => {
      const brain = await create(), trial = session(brain, 'controls'), baseline = await brain.auditWeights();
      for (const probe of [true, false]) {
        await brain.setModulators({ dopamine: .4, octopamine: .7, serotonin: .2 });
        const protocol = await brain.buildTrainingProtocol({ ...controls, dopamine: 0 }, probe);
        const result = await complete(trial, protocol);
        assert.equal(result.sample.applied, false); assert.equal(result.sample.changedSynapses, 0);
        assert.deepEqual(await brain.auditWeights(), baseline);
        assert.deepEqual(await brain.readModulators(), { dopamine: .4, octopamine: .7, serotonin: .2 });
        assert.equal((await readState(brain)).retainedSpikes, 0, 'zero-gate evidence is consumed, never deferred');
      }
    });

    await context.test('episode bridge excludes earlier spikes; per-fly reset clears only the selected history', async () => {
      const a = session(await create(), 'fly-a'), b = session(await create(), 'fly-b');
      await a.brain.stimulate({ tick: 0, currents: (await a.brain.buildTrainingProtocol(controls)).cueCurrents });
      await a.brain.step(13); a.clock.tick = 13; assert.ok((await readState(a.brain)).retainedSpikes > 0);
      const protocol = await a.brain.buildTrainingProtocol(controls); await a.training.startProtocol({ ...protocol, tick: 13 });
      const freshEpisode = await readState(a.brain); assert.equal(freshEpisode.episodeStartTick, 13); assert.equal(freshEpisode.retainedSpikes, 0);
      await advance(a, 250); await a.training.advancePhase(263); await advance(a, 250); await a.training.finishTrial(513);
      await complete(b, await b.brain.buildTrainingProtocol(controls));
      const bMemory = await b.brain.auditWeights(), bSamples = b.training.curves().samples;
      assert.ok(bMemory.changedSynapses > 0); assert.equal(a.training.curves().samples.length, 1);
      await a.training.reset(); assert.equal(a.training.curves().samples.length, 0); assert.equal(a.training.pending(), null);
      const aMemory = await a.brain.auditWeights(); assert.equal(aMemory.workingHash, aMemory.baselineHash); assert.equal(aMemory.changedSynapses, 0);
      assert.deepEqual(await b.brain.auditWeights(), bMemory); assert.deepEqual(b.training.curves().samples, bSamples);
      assert.equal((await readState(a.brain)).lastApplication, null); assert.equal((await readState(a.brain)).retainedSpikes, 0);
      const replacement = await create(); assert.deepEqual(await replacement.auditWeights(), aMemory);
    });

    await context.test('all advertised SANDBOX durations and cue/outcome combinations fit complete bounded spike history', async subtest => {
      const trial = session(await create(), 'matrix');
      const measurements: object[] = [];
      for (const windowTicks of [250, 500, 1000]) for (const cueType of ['light', 'food-odor'] as const) for (const outcome of ['sugar', 'punishment'] as const) {
        await trial.training.reset();
        const protocol = await trial.brain.buildTrainingProtocol({ ...controls, cueType, outcome, windowTicks });
        const result = await complete(trial, protocol);
        assert.equal(result.history.droppedSpikes, 0, `${windowTicks} ms ${cueType}/${outcome} must retain every actual spike`);
        assert.equal(result.sample.responseSamples, windowTicks / 2); assert.equal(result.sample.responseWindowTicks, windowTicks / 2);
        assert.ok(result.sample.changedSynapses > 0);
        measurements.push({ windowTicks, cueType, outcome, retainedSpikes: result.history.retainedSpikes, changedSynapses: result.sample.changedSynapses });
      }
      subtest.diagnostic(JSON.stringify({ historyBytesPerBrain: (await readState(trial.brain)).storageBytes, measurements }));
    });

    await context.test('weight audit crosses the worker as scalar fingerprints only and forbidden restoration stays inaccessible', async () => {
      const brain = await create(), audit = await brain.auditWeights();
      assert.deepEqual(Object.keys(audit).sort(), ['baselineHash', 'changedSynapses', 'workingHash']);
      assert.match(audit.baselineHash, /^[0-9a-f]{8}$/); assert.equal(audit.baselineHash, audit.workingHash);
      assert.equal((Object.values(audit) as unknown[]).some(value => Array.isArray(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer), false);
      await assert.rejects(pool.request('call', { method: 'restoreWeights', payload: [1, 2, 3] }, brain.id), /forbidden neural command/);
      assert.deepEqual(await brain.auditWeights(), audit);
      const full = await create('SCIENTIFIC'); assert.equal(full.descriptor().neuronCount, 139255);
      for (const outcome of ['sugar', 'punishment'] as const) {
        const protocol = await full.buildTrainingProtocol({ ...controls, outcome });
        assert.ok(protocol.cueCurrents.length > 0); assert.ok(protocol.reinforcementCurrents.length > 0);
        for (const current of [protocol.cueCurrents[0], protocol.reinforcementCurrents[0]]) assert.match((await full.inspect(current.receptorId)).role, /sensory/);
      }
      const before = await full.auditWeights(); await full.beginPlasticityEpisode();
      assert.deepEqual(await full.auditWeights(), before); assert.equal((await readState(full)).retainedSpikes, 0);
      const fullTrial = session(full, 'full-training');
      for (const spec of [{ cueType: 'light' as const, windowTicks: 500 }, { cueType: 'food-odor' as const, windowTicks: 1000 },
        { cueType: 'light' as const, intensity: 1, strength: 1, outcome: 'sugar' as const, windowTicks: 1000 },
        { cueType: 'light' as const, intensity: 1, strength: 1, outcome: 'punishment' as const, windowTicks: 1000 }]) {
        await fullTrial.training.reset();
        const result = await complete(fullTrial, await full.buildTrainingProtocol({ ...controls, ...spec }));
        assert.equal(result.history.droppedSpikes, 0, `full scientific ${spec.cueType}/${spec.windowTicks} ms history must be complete`);
        context.diagnostic(JSON.stringify({ mode: 'SCIENTIFIC', ...spec, retainedSpikes: result.history.retainedSpikes, historyBytes: result.history.storageBytes, changedSynapses: result.sample.changedSynapses }));
      }
    });
  } finally {
    for (const brain of brains) await brain.dispose(); pool.close();
    if (previous === undefined) delete taskGlobal.self; else taskGlobal.self = previous;
  }
});
