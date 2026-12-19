import type { Activity, BrainBackend, Descriptor, Modulators, Mode, MotorChannels, Neuron, PlasticityResult, StepResult, Stimulus } from '../contracts.ts';
import { ContractError } from '../foundation.ts';
import type { BatchResult, BrainCreated, BrainDiagnostics, RpcRequest, RpcResponse } from './protocol.ts';
import type { WorldSensoryInputs } from './sensory-delivery.ts';
import type { ReproductiveConfig, ReproductiveReadout } from '../reproduction/neural.ts';
import type { TrainingControls, TrainingProtocol } from '../training/cues.ts';
import type { WeightAudit } from '../brain/backends.ts';
import type { NeuralRecording, NeuralRecordingOptions, NeuralRecordingStatus } from '../replay/neural-recording.ts';
import type { NeuralReplayCapture } from '../replay/integrated-neural.ts';

export interface WorkerEndpoint {
  postMessage(message: RpcRequest): void;
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: any) => void): void;
  terminate(): void;
}
export class BrainWorkerPool {
  #worker: WorkerEndpoint;
  #nextRequest = 1; #nextBrain = 1;
  #pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  #closed = false;
  readonly assetBase: string;
  constructor(worker: WorkerEndpoint, assetBase: string) {
    this.#worker = worker; this.assetBase = assetBase;
    worker.addEventListener('message', event => {
      const response = event.data as RpcResponse;
      const pending = this.#pending.get(response.requestId); if (!pending) return;
      clearTimeout(pending.timer); this.#pending.delete(response.requestId);
      if (response.ok) pending.resolve(response.result);
      else pending.reject(new ContractError(response.error.code, response.error.message));
    });
    const fail = () => this.close('Neural worker failed. Live session halted; restart to create naive backends.');
    worker.addEventListener('error', fail); worker.addEventListener('messageerror', fail);
  }
  request<T>(command: string, payload: unknown, brainId?: string): Promise<T> {
    if (this.#closed) return Promise.reject(new ContractError('WORKER_CLOSED', 'Neural worker is unavailable'));
    const requestId = this.#nextRequest++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(new ContractError('WORKER_TIMEOUT', 'Neural command exceeded 120 seconds; session must halt rather than skip ticks'));
        this.close('Timed-out neural work may have partially advanced; worker terminated, restart required.');
      }, 120000);
      this.#pending.set(requestId, { resolve: result => resolve(result as T), reject, timer });
      try { this.#worker.postMessage({ requestId, command, payload, ...(brainId ? { brainId } : {}) }); }
      catch (error) { clearTimeout(timer); this.#pending.delete(requestId); reject(error as Error); }
    });
  }
  async create(mode: Mode, seed: number, tickMs: number, fidelity: 'full' | 'subgraph' = 'full'): Promise<WorkerBrainClient> {
    const brain = new WorkerBrainClient(this, `brain:${this.#nextBrain++}`, mode, fidelity);
    await brain.initialize({ seed, tickMs }); return brain;
  }
  advance(brains: ReadonlyMap<string, WorkerBrainClient>, ticks: number, sensoryInputs?: WorldSensoryInputs, captureSpikes = false): Promise<BatchResult> {
    const ids = [...brains].map(([flyId, brain]) => ({ flyId, brainId: brain.id }));
    return this.request('advance', { ids, ticks, ...(captureSpikes ? { captureSpikes: true } : {}), ...(sensoryInputs ? { sensoryInputs } : {}) });
  }
  /** Atomic observation command in the same worker queue as acknowledged batches. */
  captureAllNeuralReplay(brains: ReadonlyMap<string, WorkerBrainClient>, maxBytes: number): Promise<NeuralReplayCapture> {
    const ids = [...brains].map(([flyId, brain]) => ({ flyId, brainId: brain.id }));
    return this.request('captureAllNeuralReplay', { ids, maxBytes });
  }
  close(reason = 'Neural worker disposed'): void {
    if (this.#closed) return; this.#closed = true;
    this.#worker.terminate();
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(new ContractError('WORKER_CLOSED', reason)); }
    this.#pending.clear();
  }
}
export class WorkerBrainClient implements BrainBackend {
  readonly id: string;
  #pool: BrainWorkerPool; #mode: Mode; #fidelity: 'full' | 'subgraph'; #description: Descriptor | null = null; #disposed = false;
  diagnostics: BrainDiagnostics | null = null;
  constructor(pool: BrainWorkerPool, id: string, mode: Mode, fidelity: 'full' | 'subgraph' = 'full') { this.#pool = pool; this.id = id; this.#mode = mode; this.#fidelity = fidelity; }
  descriptor(): Descriptor { if (!this.#description) throw new ContractError('NOT_READY', 'Brain is not initialized'); return structuredClone(this.#description); }
  async initialize(config: { seed: number; tickMs: number }): Promise<void> {
    if (this.#description || this.#disposed) throw new ContractError('LIFECYCLE', 'Cannot initialize this handle again');
    const result = await this.#pool.request<BrainCreated>('create', { mode: this.#mode, fidelity: this.#fidelity, ...config, assetBase: this.#pool.assetBase }, this.id);
    this.#description = result.descriptor; this.diagnostics = result.diagnostics;
  }
  #call<T>(method: string, payload: unknown = null): Promise<T> {
    if (this.#disposed) return Promise.reject(new ContractError('DISPOSED', 'Brain handle is disposed'));
    return this.#pool.request('call', { method, payload }, this.id);
  }
  stimulate(value: Stimulus): Promise<void> { return this.#call('stimulate', value); }
  step(ticks: number): Promise<StepResult> { return this.#call('step', ticks); }
  readMotor(): Promise<MotorChannels> { return this.#call('readMotor'); }
  readModulators(): Promise<Modulators> { return this.#call('readModulators'); }
  setModulators(value: Partial<Modulators>): Promise<void> { return this.#call('setModulators', value); }
  configureReproduction(value: ReproductiveConfig): Promise<void> { return this.#call('configureReproduction', value); }
  readReproduction(): Promise<ReproductiveReadout> { return this.#call('readReproduction'); }
  activity(value: { offset: number; count: number }): Promise<Activity> { return this.#call('activity', value); }
  inspect(id: string): Promise<Neuron> { return this.#call('inspect', id); }
  perturb(value: { kind: 'stimulate' | 'silence'; id: string; value: number; ticks: number }): Promise<void> { return this.#call('perturb', value); }
  applyPlasticity(value: { reward: number; ticks: number }): Promise<PlasticityResult> { return this.#call('applyPlasticity', value); }
  beginPlasticityEpisode(): Promise<void> { return this.#call('beginPlasticityEpisode'); }
  buildTrainingProtocol(controls: TrainingControls, probe = false): Promise<TrainingProtocol> { return this.#call('buildTrainingProtocol', { controls, probe }); }
  auditWeights(): Promise<WeightAudit> { return this.#call('auditWeights'); }
  startNeuralRecording(options: NeuralRecordingOptions = {}): Promise<NeuralRecordingStatus> { return this.#call('startNeuralRecording', options); }
  readNeuralRecordingStatus(): Promise<NeuralRecordingStatus | null> { return this.#call('readNeuralRecordingStatus'); }
  stopNeuralRecording(): Promise<NeuralRecordingStatus | null> { return this.#call('stopNeuralRecording'); }
  exportNeuralRecording(): Promise<NeuralRecording> { return this.#call('exportNeuralRecording'); }
  resetToBaseline(): Promise<void> { return this.#call('resetToBaseline'); }
  async refreshDiagnostics(): Promise<BrainDiagnostics> { const result = await this.#call<BrainDiagnostics>('describeDiagnostics'); this.diagnostics = result; return result; }
  async dispose(): Promise<void> { if (this.#disposed) return; await this.#call('dispose'); this.#disposed = true; }
}
