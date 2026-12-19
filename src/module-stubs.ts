import type { AssetManifest, AssetProvider, BodyBackend, CommunicationBackend, Fly, MotorChannels, MotorMapper, NeuralView, Recorder, Recording, RecordingAdapter, ReplayPlayer, ReplayVerifier, ReproductionBackend, ScentField, ScentSnapshot, ScentSource, SensoryMapper, Signal, TrainingBackend, Vec3, WorldBackend, WorldSnapshot } from './contracts.ts';
import { ContractError, finite, integer } from './foundation.ts';

const vector = (v: Vec3): void => { finite(v.x, 'x'); finite(v.y, 'y'); finite(v.z, 'z'); };
export class WorldStub implements WorldBackend {
  #flies: Fly[] = []; #tick = 0;
  spawn(fly: Fly): void {
    vector(fly.position); integer(fly.structureSeed, 'structureSeed', 0, 0xffffffff);
    if (this.#flies.some(item => item.id === fly.id)) throw new ContractError('DUPLICATE', 'Duplicate fly ID');
    this.#flies.push(structuredClone(fly));
  }
  step(dtSeconds: number, _motors: Readonly<Record<string, MotorChannels>>): void { finite(dtSeconds, 'dtSeconds', 0, 1); this.#tick++; }
  damage(_fly: string, _part: string, forceN: number): void { finite(forceN, 'forceN', 0); }
  remove(id: string): void { this.#flies = this.#flies.filter(fly => fly.id !== id); }
  snapshot(): WorldSnapshot { return structuredClone({ tick: this.#tick, flies: this.#flies, objectIds: [], lineage: [], status: 'stub' }); }
}
export class BodyStub implements BodyBackend {
  apply(_fly: string, _motors: MotorChannels, dtSeconds: number): void { finite(dtSeconds, 'dtSeconds', 0, 1); }
  snapshot(_fly: string): { status: 'stub'; joints: number[] } { return { status: 'stub', joints: [] }; }
}
export class ScentStub implements ScentField {
  #sources: ScentSource[] = [];
  #paint: { fly: string; chemical: string; amount: number }[] = [];
  emit(source: ScentSource): void {
    vector(source.position); finite(source.emissionPerSecond, 'emissionPerSecond', 0);
    if (this.#sources.some(item => item.id === source.id)) throw new ContractError('DUPLICATE', 'Duplicate source ID');
    this.#sources.push(structuredClone(source));
  }
  paint(fly: string, chemical: string, amount: number): void {
    finite(amount, 'amount', 0); this.removePaint(fly, chemical); this.#paint.push({ fly, chemical, amount });
  }
  removePaint(fly: string, chemical: string): void { this.#paint = this.#paint.filter(item => item.fly !== fly || item.chemical !== chemical); }
  step(dtSeconds: number, wind: Vec3): void { finite(dtSeconds, 'dtSeconds', 0, 1); vector(wind); }
  sampleScent(position: Vec3): { status: 'stub'; concentration: Record<string, number> } { vector(position); return { status: 'stub', concentration: {} }; }
  snapshot(): ScentSnapshot { return structuredClone({ status: 'stub', sources: this.#sources, paint: this.#paint }); }
}
export class SensoryStub implements SensoryMapper {
  sample(world: WorldSnapshot, _scent: ScentField, _fly: Fly) { return { tick: world.tick, currents: [] }; }
}
export class MotorStub implements MotorMapper {
  apply(fly: string, motors: MotorChannels, body: BodyBackend, dtSeconds: number): void { body.apply(fly, motors, dtSeconds); }
}
export class CommunicationStub implements CommunicationBackend {
  observe(tick: number, _signals: readonly Signal[]): void { integer(tick, 'tick'); }
  study() { return { status: 'stub' as const, label: 'Statistical inference' as const, hypotheses: [] }; }
}
export class ReproductionStub implements ReproductionBackend {
  evaluate(tick: number, _outputs: Readonly<Record<string, number>>) { integer(tick, 'tick'); return { status: 'stub' as const, offspring: [] }; }
  lineage() { return { status: 'stub' as const, links: [] }; }
}
export class TrainingStub implements TrainingBackend {
  async trial(spec: { tick: number; fly: string; cue: string; reward: number }) { integer(spec.tick, 'tick'); finite(spec.reward, 'reward', -1, 1); return { status: 'stub' as const, applied: false }; }
  curves() { return { status: 'stub' as const, samples: [] }; }
  async reset(): Promise<void> { /* No learning exists in this double. */ }
}
export class NeuralViewStub implements NeuralView {
  read(brain: Parameters<NeuralView['read']>[0], range: { offset: number; count: number }) { return brain.activity(range); }
}
export class AssetProviderStub implements AssetProvider {
  async load(_path: string, _manifest: AssetManifest): Promise<never> { throw new ContractError('UNIMPLEMENTED', 'No connectome loader or bundled graph in Phase 1'); }
}
export class RecordingAdapterStub implements RecordingAdapter {
  async capture(tick: number) { integer(tick, 'tick'); return { status: 'stub' as const, frame: null }; }
}
export class RecorderStub implements Recorder {
  start(_metadata: Omit<Recording, 'inputs' | 'frames'>): void { /* Inert. */ }
  append(_event: Parameters<Recorder['append']>[0], _frame: Parameters<Recorder['append']>[1]): void { /* Inert. */ }
  stop() { return { status: 'stub' as const, recording: null }; }
}
export class ReplayPlayerStub implements ReplayPlayer {
  load(_recording: Recording): never { throw new ContractError('UNIMPLEMENTED', 'Recording player is Phase 7 work'); }
  frame(_index: number): never { throw new ContractError('UNIMPLEMENTED', 'No recording loaded'); }
  scrub(_index: number): never { throw new ContractError('UNIMPLEMENTED', 'No recording loaded'); }
  play(_requestedFPS: number): never { throw new ContractError('UNIMPLEMENTED', 'Playback unavailable'); }
  pause(): void { /* Inert. */ }
  label(_index: number): string { return 'Playback unavailable — no recording; capture fps unavailable'; }
}
export class ReplayVerifierStub implements ReplayVerifier {
  async verify(_recording: Recording) { return { status: 'unavailable' as const, firstDiff: 'No neural replay verifier implemented; Phase 7 gate open' }; }
}
