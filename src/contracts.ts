/** Frozen v1. Changes require a versioned vault decision and contract regression. */
export const CONTRACT_VERSION = 1 as const;
export type Mode = 'SANDBOX' | 'SCIENTIFIC';
export type Status = 'stub' | 'ready';
export type Id = string;
export type Vec3 = Readonly<{ x: number; y: number; z: number }>;
export type MotorChannels = Readonly<{
  forward: number; lateral: number; yaw: number; lift: number;
  wingLeft: number; wingRight: number; proboscis: number; reproductive: number;
}>;
export type Modulators = Readonly<{ dopamine: number; octopamine: number; serotonin: number }>;
export type Descriptor = Readonly<{
  contractVersion: 1; mode: Mode; status: Status; badge: string;
  neuronCount: number; plannedNeuronCount: number; release: string | null;
  capabilities: readonly string[]; approximations: readonly string[];
}>;
export type Stimulus = Readonly<{ tick: number; currents: readonly { receptorId: Id; currentNA: number }[] }>;
export type StepResult = Readonly<{ firstTick: number; lastTick: number; motors: MotorChannels; spikes: number; status: Status }>;
export type Activity = Readonly<{ offset: number; membraneMV: readonly number[]; spikes: readonly number[]; status: Status }>;
export type Neuron = Readonly<{ id: Id; role: string; membraneMV: number; silenced: boolean; status: Status }>;
export type PlasticityResult = Readonly<{ applied: boolean; changedSynapses: number; status: Status }>;
export interface BrainBackend {
  descriptor(): Descriptor;
  initialize(config: { seed: number; tickMs: number }): Promise<void>;
  stimulate(stimulus: Stimulus): Promise<void>;
  step(ticks: number): Promise<StepResult>;
  readMotor(): Promise<MotorChannels>;
  readModulators(): Promise<Modulators>;
  setModulators(patch: Partial<Modulators>): Promise<void>;
  activity(range: { offset: number; count: number }): Promise<Activity>;
  inspect(id: Id): Promise<Neuron>;
  perturb(command: { kind: 'stimulate' | 'silence'; id: Id; value: number; ticks: number }): Promise<void>;
  applyPlasticity(command: { reward: number; ticks: number }): Promise<PlasticityResult>;
  resetToBaseline(): Promise<void>;
  dispose(): Promise<void>;
}
export type Fly = Readonly<{ id: Id; sex: 'male' | 'female'; birthMode: Mode; position: Vec3; structureSeed: number }>;
export type WorldSnapshot = Readonly<{ tick: number; flies: readonly Fly[]; objectIds: readonly Id[]; lineage: readonly Id[]; status: Status }>;
export interface WorldBackend {
  spawn(fly: Fly): void;
  step(dtSeconds: number, motors: Readonly<Record<Id, MotorChannels>>): void;
  damage(fly: Id, part: string, forceN: number): void;
  remove(id: Id): void;
  snapshot(): WorldSnapshot;
}
export interface BodyBackend { apply(fly: Id, motors: MotorChannels, dtSeconds: number): void; snapshot(fly: Id): { status: Status; joints: readonly number[] } }
export type ScentSource = Readonly<{ id: Id; chemical: Id; position: Vec3; emissionPerSecond: number }>;
export type ScentSnapshot = Readonly<{ status: Status; sources: readonly ScentSource[]; paint: readonly { fly: Id; chemical: Id; amount: number }[] }>;
export interface ScentField {
  emit(source: ScentSource): void;
  paint(fly: Id, chemical: Id, amount: number): void;
  removePaint(fly: Id, chemical: Id): void;
  step(dtSeconds: number, wind: Vec3): void;
  sampleScent(position: Vec3): { status: Status; concentration: Readonly<Record<Id, number>> };
  snapshot(): ScentSnapshot;
}
export interface SensoryMapper { sample(world: WorldSnapshot, scent: ScentField, fly: Fly): Stimulus }
export interface MotorMapper { apply(fly: Id, motors: MotorChannels, body: BodyBackend, dtSeconds: number): void }
export type Signal = Readonly<{ sender: Id; channel: 'chemical' | 'acoustic' | 'visual' | 'airflow'; value: number }>;
export interface CommunicationBackend {
  observe(tick: number, signals: readonly Signal[]): void;
  study(): { status: Status; label: 'Statistical inference'; hypotheses: readonly { text: string; confidence: number }[] };
}
export interface ReproductionBackend {
  evaluate(tick: number, outputs: Readonly<Record<Id, number>>): { status: Status; offspring: readonly Fly[] };
  lineage(): { status: Status; links: readonly { parent: Id; child: Id; birthMode: Mode; structureSeed: number }[] };
}
export interface TrainingBackend {
  trial(spec: { tick: number; fly: Id; cue: Id; reward: number }): Promise<{ status: Status; applied: boolean }>;
  curves(): { status: Status; samples: readonly { tick: number; response: number }[] };
  reset(): Promise<void>;
}
export interface NeuralView { read(brain: BrainBackend, range: { offset: number; count: number }): Promise<Activity> }
export type AssetManifest = Readonly<{
  schema: 1; release: string; source: string; license: string; sha256: string;
  neurons: number; directedConnections: number; synapseSites: number; filters: readonly string[];
}>;
export interface AssetProvider { load(path: string, manifest: AssetManifest): Promise<{ status: Status; manifest: AssetManifest; bytes: ArrayBuffer }> }
export type InputEvent = Readonly<{ version: 1; tick: number; sequence: number; source: string; kind: string; payload: unknown }>;
export type RecordedFrame = Readonly<{ tick: number; mode: Mode; state: unknown; sha256: string }>;
export type Recording = Readonly<{
  schema: 1; engineHash: string; contractVersion: 1; assetHashes: readonly string[];
  seed: number; tickMs: number; capturedAt: string; captureRenderFPS: number;
  inputs: readonly InputEvent[]; frames: readonly RecordedFrame[];
}>;
export interface RecordingAdapter { capture(tick: number): Promise<{ status: Status; frame: RecordedFrame | null }> }
export interface Recorder {
  start(metadata: Omit<Recording, 'inputs' | 'frames'>): void;
  append(event: InputEvent, frame: RecordedFrame): void;
  stop(): { status: Status; recording: Recording | null };
}
export interface ReplayPlayer {
  load(recording: Recording): void;
  frame(index: number): RecordedFrame;
  scrub(index: number): RecordedFrame;
  play(requestedFPS: number): void;
  pause(): void;
  label(index: number): string;
}
export interface ReplayVerifier { verify(recording: Recording): Promise<{ status: 'unavailable' | 'pass' | 'fail'; firstDiff: string | null }> }
