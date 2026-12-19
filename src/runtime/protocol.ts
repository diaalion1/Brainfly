import type { Descriptor, MotorChannels } from '../contracts.ts';
import type { ReproductiveActivity } from '../reproduction/neural.ts';
export type RpcRequest = { requestId: number; command: string; brainId?: string; payload: unknown };
export type RpcResponse = { requestId: number; ok: true; result: unknown } | { requestId: number; ok: false; error: { code: string; message: string } };
export type BrainDiagnostics = {
  tick: number; tickMs: number; [key: string]: unknown;
};
export type BrainCreated = { descriptor: Descriptor; diagnostics: BrainDiagnostics };
export type MotorFrame = { motors: Record<string, MotorChannels>; spikeCount: number; reproduction?: Record<string, ReproductiveActivity>; spikes?: Record<string, readonly number[]>; localTicks?: Record<string, number> };
export type BatchResult = { frames: MotorFrame[]; elapsedMs: number; brainCount: number };
