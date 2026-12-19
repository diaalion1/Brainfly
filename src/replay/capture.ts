import type { CapturedState, StateRecorder } from './recording.ts';

/** A failed or unavailable draw never reads a snapshot or consumes pending spikes. */
export function captureRenderedState(recorder: StateRecorder, rendered: boolean, readFrame: () => { tick: number; wallMs: number; mode: string; state: CapturedState }): boolean {
  if (!rendered || !recorder.active) return false;
  const frame = readFrame();
  return recorder.capture(frame.tick, frame.wallMs, frame.mode, frame.state);
}
