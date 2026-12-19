import type { BrainBackend, Mode, MotorChannels } from '../contracts.ts';
import { ContractError, integer } from '../foundation.ts';
import { SandboxBackend, ScientificBackend } from '../brain/backends.ts';
import type { SpikeCounts } from '../brain/backends.ts';
import { parseRegionMembership, projectRegionMembership, captureRegionRateSnapshot, computeRegionRates } from '../brain/regions.ts';
import type { RegionMembership, RegionRateSnapshot } from '../brain/regions.ts';
import { decodeGraph } from '../brain/graph.ts';
import { buildScientificSubgraph } from '../brain/subgraph.ts';
import { readVerifiedGraph, readVerifiedRegions, readVerifiedAnnotations, PINNED_FULL_GRAPH_HASH } from './local-assets.ts';
import type { BatchResult, RpcRequest, RpcResponse } from './protocol.ts';
import { buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, projectReceptorProfile, SENSORY_MODALITIES } from '../mapping/sensory.ts';
import type { ReceptorProfile } from '../mapping/sensory.ts';
import { buildScientificMotorProfile, projectScientificMotorProfile } from '../mapping/motor.ts';
import type { ScientificMotorProfile } from '../mapping/motor.ts';
import { prepareSensorySnapshot } from './sensory-delivery.ts';
import type { WorldSensoryInputs } from './sensory-delivery.ts';
import type { ReproductiveActivity, ReproductiveConfig, ReproductiveReadout } from '../reproduction/neural.ts';
import { buildTrainingProtocol } from '../training/cues.ts';
import type { TrainingControls } from '../training/cues.ts';
import type { NeuralRecordingOptions, NeuralRecordingStatus } from '../replay/neural-recording.ts';
import type { NeuralReplayCapture, NeuralReplayMetadata, NeuralReplaySnapshot } from '../replay/integrated-neural.ts';
declare const self: { addEventListener(type: 'message', listener: (event: MessageEvent<RpcRequest>) => void): void; postMessage(value: RpcResponse): void };

type ExtendedBrain = BrainBackend & { describeDiagnostics(): { tick: number; [key: string]: unknown }; readSpikeCounts(): SpikeCounts; readParameters?(): unknown; setParameters?(value: unknown): unknown;
  neuralReplayByteEstimate(): number; captureNeuralReplay(maxBytes: number): Readonly<{ metadata: NeuralReplayMetadata; snapshot: NeuralReplaySnapshot }>;
  startNeuralRecording(options: NeuralRecordingOptions & { assetHash?: string | null }): NeuralRecordingStatus;
  installReproductionProfile(profile: ReceptorProfile): void; readCurrentSpikes(): readonly number[]; readReproductiveConfig(): ReproductiveConfig; readReproductiveActivity(): ReproductiveActivity; configureReproduction(config: ReproductiveConfig): Promise<void>; readReproduction(): Promise<ReproductiveReadout> };
const brains = new Map<string, ExtendedBrain>();
let graphLoad: Promise<ReturnType<typeof decodeGraph>> | null = null;
let subgraph: ReturnType<typeof decodeGraph> | null = null;
const FULL_GRAPH_HASH = PINNED_FULL_GRAPH_HASH;
let regionLoad: Promise<RegionMembership> | null = null;
const regionViews = new Map<string, { membership: RegionMembership; baseline: RegionRateSnapshot }>();
const sensorViews = new Map<string, ReceptorProfile>();
const motorViews = new Map<string, ScientificMotorProfile>();
let mappingLoad: Promise<{ sensory: ReceptorProfile; motor: ScientificMotorProfile }> | null = null;
const ALLOWED_METHODS = new Set(['stimulate', 'step', 'readMotor', 'readModulators', 'setModulators', 'activity', 'inspect', 'perturb', 'applyPlasticity', 'beginPlasticityEpisode', 'readPlasticityState', 'auditWeights', 'resetToBaseline', 'dispose', 'describeDiagnostics', 'readParameters', 'setParameters', 'readRaster', 'configureReproduction', 'readReproduction', 'readNeuralRecordingStatus', 'stopNeuralRecording', 'exportNeuralRecording']);

async function dispatch(request: RpcRequest): Promise<unknown> {
  if (request.command === 'create') {
    if (!request.brainId || brains.has(request.brainId)) throw new ContractError('BRAIN_ID', 'Brain handle must be new');
    const payload = request.payload as { mode: Mode; seed: number; tickMs: number; assetBase: string; fidelity?: 'full' | 'subgraph' };
    if (payload.fidelity !== undefined && !['full', 'subgraph'].includes(payload.fidelity)) throw new ContractError('FIDELITY', 'Unknown scientific fidelity');
    if (payload.mode !== 'SCIENTIFIC' && payload.fidelity === 'subgraph') throw new ContractError('FIDELITY', 'A scientific subgraph cannot be labeled SANDBOX');
    let brain: ExtendedBrain, sensory: ReceptorProfile, motor: ScientificMotorProfile | null = null;
    if (payload.mode === 'SANDBOX') { brain = new SandboxBackend(); sensory = buildSandboxReceptorProfile(); }
    else if (payload.mode === 'SCIENTIFIC') {
      if (!graphLoad) graphLoad = readVerifiedGraph(payload.assetBase).then(decodeGraph).catch(error => { graphLoad = null; throw error; });
      const full = await graphLoad;
      mappingLoad ??= readVerifiedAnnotations(payload.assetBase).then(annotations => ({ sensory: buildAnnotatedReceptorProfile(annotations, full), motor: buildScientificMotorProfile(annotations, full) })).catch(error => { mappingLoad = null; throw error; });
      const mapping = await mappingLoad;
      if (payload.fidelity === 'subgraph') {
        subgraph ??= buildScientificSubgraph(full);
        sensory = projectReceptorProfile(mapping.sensory, subgraph.neuronIds);
        motor = projectScientificMotorProfile(mapping.motor, subgraph.neuronIds);
        brain = new ScientificBackend(subgraph, { motorGroups: motor.motorGroups });
      } else { sensory = mapping.sensory; motor = mapping.motor; brain = new ScientificBackend(full, { motorGroups: motor.motorGroups }); }
    } else throw new ContractError('MODE', 'Unknown backend mode');
    await brain.initialize({ seed: payload.seed, tickMs: payload.tickMs });
    brain.installReproductionProfile(sensory);
    if (payload.mode === 'SCIENTIFIC') {
      regionLoad ??= Promise.all([readVerifiedRegions(payload.assetBase, FULL_GRAPH_HASH), graphLoad!]).then(([data, full]) => parseRegionMembership(data, full.neuronIds, FULL_GRAPH_HASH)).catch(error => { regionLoad = null; throw error; });
      try {
        const fullMembership = await regionLoad, counts = brain.readSpikeCounts();
        const membership = payload.fidelity === 'subgraph' ? projectRegionMembership(fullMembership, counts.neuronIds) : fullMembership;
        regionViews.set(request.brainId, { membership, baseline: captureRegionRateSnapshot(membership, counts.counts, counts.tick) });
      } catch (error) { await brain.dispose(); throw error; }
    }
    brains.set(request.brainId, brain);
    sensorViews.set(request.brainId, sensory);
    if (motor) motorViews.set(request.brainId, motor);
    return { descriptor: brain.descriptor(), diagnostics: brain.describeDiagnostics() };
  }
  if (request.command === 'call') {
    const brain = brains.get(request.brainId ?? '');
    if (!brain) throw new ContractError('BRAIN_ID', 'Brain handle unavailable');
    const payload = request.payload as { method: string; payload: unknown };
    if (payload.method === 'startNeuralRecording') return brain.startNeuralRecording({ ...(payload.payload as NeuralRecordingOptions ?? {}), assetHash: brain.descriptor().mode === 'SCIENTIFIC' ? FULL_GRAPH_HASH : null });
    if (payload.method === 'buildTrainingProtocol') {
      const input = payload.payload as { controls: TrainingControls; probe: boolean };
      if (!input || typeof input.probe !== 'boolean') throw new ContractError('TRAINING_PROTOCOL', 'A training protocol needs explicit controls and probe selection');
      return buildTrainingProtocol(sensorViews.get(request.brainId!)!, input.controls, input.probe);
    }
    if (payload.method === 'readMapping') {
      const sensory = sensorViews.get(request.brainId!)!, motor = motorViews.get(request.brainId!);
      return { sensoryCount: sensory.receptors.length, unknownCount: sensory.unknownIds.length,
        populations: Object.fromEntries(SENSORY_MODALITIES.map(name => [name, sensory.populations[name].length])),
        unavailableModalities: sensory.unavailableModalities, assumptions: sensory.assumptions,
        features: Object.fromEntries(Object.entries(sensory.features).map(([name, cells]) => [name, cells.length])), unavailableFeatures: sensory.unavailableFeatures,
        aversiveRecruitment: sensory.aversiveRecruitment,
        motor: motor ? { label: motor.label, motors: motor.motors, motorGroups: motor.motorGroups, unavailableChannels: motor.unavailableChannels, assumptions: motor.assumptions } : { label: 'Synthetic engineering motor groups', motors: [], motorGroups: [] } };
    }
    if (payload.method === 'readRegionRates') {
      const view = regionViews.get(request.brainId!); if (!view) return null;
      const counts = brain.readSpikeCounts(); return computeRegionRates(view.membership, counts.counts, counts.tick, counts.tickMs, view.baseline);
    }
    if (!ALLOWED_METHODS.has(payload.method)) throw new ContractError('METHOD', 'Unknown or forbidden neural command');
    const method = (brain as unknown as Record<string, unknown>)[payload.method];
    if (typeof method !== 'function') throw new ContractError('METHOD', 'This backend does not support the requested capability');
    const result = await (payload.payload === null ? method.call(brain) : method.call(brain, payload.payload));
    if (payload.method === 'resetToBaseline') {
      const view = regionViews.get(request.brainId!);
      if (view) { const counts = brain.readSpikeCounts(); view.baseline = captureRegionRateSnapshot(view.membership, counts.counts, counts.tick); }
    }
    if (payload.method === 'dispose') { brains.delete(request.brainId!); regionViews.delete(request.brainId!); sensorViews.delete(request.brainId!); motorViews.delete(request.brainId!); }
    return result;
  }
  if (request.command === 'captureAllNeuralReplay') {
    const payload = request.payload as { ids: { flyId: string; brainId: string }[]; maxBytes: number };
    integer(payload.maxBytes, 'integrated neural capture budget', 0, 256 * 1024 * 1024);
    if (!Array.isArray(payload.ids) || !payload.ids.length || payload.ids.length > 64) throw new ContractError('REPLAY_NEURAL', 'An integrated capture requires 1–64 live brains');
    const seenFlies = new Set<string>(), seenBrains = new Set<string>();
    const selected = payload.ids.map(entry => {
      if (typeof entry.flyId !== 'string' || !entry.flyId.length || ['__proto__', 'prototype', 'constructor'].includes(entry.flyId) || seenFlies.has(entry.flyId) || seenBrains.has(entry.brainId)) throw new ContractError('REPLAY_NEURAL', 'Integrated capture requires unique fly and independent brain identities');
      seenFlies.add(entry.flyId); seenBrains.add(entry.brainId);
      const brain = brains.get(entry.brainId); if (!brain) throw new ContractError('BRAIN_ID', `No backend for ${entry.flyId}`);
      return { ...entry, brain };
    });
    const estimatedBytes = selected.reduce((sum, entry) => sum + entry.brain.neuralReplayByteEstimate(), 4096);
    if (estimatedBytes > payload.maxBytes) return { captured: false, reason: `Integrated all-brain frame needs about ${(estimatedBytes / 1048576).toFixed(1)} MiB; the remaining recording budget is ${(payload.maxBytes / 1048576).toFixed(1)} MiB. Capture stopped before copying the frame.` } satisfies NeuralReplayCapture;
    const metadata: Record<string, NeuralReplayMetadata> = {}, snapshots: Record<string, NeuralReplaySnapshot> = {};
    for (const entry of selected) {
      const capture = entry.brain.captureNeuralReplay(payload.maxBytes);
      metadata[entry.flyId] = { ...capture.metadata, brainId: entry.brainId, assetHash: capture.metadata.mode === 'SCIENTIFIC' ? FULL_GRAPH_HASH : null };
      snapshots[entry.flyId] = capture.snapshot;
    }
    return { captured: true, packet: { schema: 'brainfly-integrated-neural-v1', metadata, brains: snapshots }, estimatedBytes } satisfies NeuralReplayCapture;
  }
  if (request.command === 'advance') {
    const payload = request.payload as { ids: { flyId: string; brainId: string }[]; ticks: number; sensoryInputs?: WorldSensoryInputs; captureSpikes?: boolean };
    integer(payload.ticks, 'ticks', 1, 1000);
    const selected = payload.ids.map(entry => {
      const brain = brains.get(entry.brainId);
      if (!brain) throw new ContractError('BRAIN_ID', `No backend for ${entry.flyId}`);
      return { ...entry, brain };
    });
    if (new Set(selected.map(item => item.brainId)).size !== selected.length) throw new ContractError('BRAIN_DUPLICATE', 'A live fly must have an independent brain handle');
    const start = performance.now();
    if (payload.sensoryInputs) {
      const snapshots = selected.map(entry => {
        const input = payload.sensoryInputs![entry.flyId];
        if (!input) throw new ContractError('SENSORY_PACKET', `Missing world observation for ${entry.flyId}`);
        return { brain: entry.brain, stimulus: prepareSensorySnapshot(sensorViews.get(entry.brainId)!, entry.brain.describeDiagnostics().tick, input, entry.brain.readReproductiveConfig()) };
      });
      // Each brain uses its own current neural tick, including newly switched
      // baselines. Observation is held for this exact acknowledged batch.
      for (const snapshot of snapshots) await snapshot.brain.stimulate(snapshot.stimulus);
    }
    const frames: BatchResult['frames'] = [];
    for (let i = 0; i < payload.ticks; i++) {
      const motors: Record<string, MotorChannels> = {}, reproduction: Record<string, ReproductiveActivity> = {}, spikes: Record<string, readonly number[]> = {}, localTicks: Record<string, number> = {}; let spikeCount = 0;
      for (const entry of selected) {
        const result = await entry.brain.step(1);
        motors[entry.flyId] = result.motors; spikeCount += result.spikes;
        reproduction[entry.flyId] = entry.brain.readReproductiveActivity();
        if (payload.captureSpikes) { spikes[entry.flyId] = entry.brain.readCurrentSpikes(); localTicks[entry.flyId] = result.lastTick; }
      }
      frames.push({ motors, spikeCount, reproduction, ...(payload.captureSpikes ? { spikes, localTicks } : {}) });
    }
    return { frames, elapsedMs: performance.now() - start, brainCount: selected.length };
  }
  throw new ContractError('COMMAND', 'Unknown worker command');
}
let queue = Promise.resolve();
self.addEventListener('message', (event: MessageEvent<RpcRequest>) => {
  const request = event.data;
  queue = queue.then(async () => {
    let response: RpcResponse;
    try { response = { requestId: request.requestId, ok: true, result: await dispatch(request) }; }
    catch (error) { response = { requestId: request.requestId, ok: false, error: { code: error instanceof ContractError ? error.code : 'ENGINE', message: error instanceof Error ? error.message : String(error) } }; }
    self.postMessage(response);
  });
});
