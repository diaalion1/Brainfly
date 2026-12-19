import { finite, integer } from '../foundation.ts';
import { StatePlayer, verifyRecording } from './recording.ts';
import type { CapturedState, StateDelta, StateRecording } from './recording.ts';
import { validateSceneRecording } from './scene-validation.ts';

const csvCell = (value: unknown): string => {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** One reconstructible CSV contains every stored scene channel, input and spike.
 * It retains keyframes/deltas instead of fabricating intermediate neural states.
 */
export function sceneRecordingCSV(recording: StateRecording): BlobPart[] {
  const checked = verifyRecording(recording);
  if (!checked.passed) throw new Error(`Cannot export corrupt recording: ${checked.difference}`);
  const parts: BlobPart[] = ['kind,frame_index,neural_tick,capture_wall_ms,mode,channel,json\r\n'];
  let chunk = '';
  const row = (values: unknown[]): void => {
    chunk += values.map(csvCell).join(',') + '\r\n';
    if (chunk.length >= 262144) { parts.push(chunk); chunk = ''; }
  };
  const { frames: _frames, inputs: _inputs, tailSpikes: _tailSpikes, ...metadata } = recording;
  row(['metadata', '', '', '', '', '', JSON.stringify({ ...metadata, encoding: 'Exact stored top-level keyframes/deltas; removed-channel rows delete a channel. Integrated neural and neuralMetadata channels preserve all stored brains using base64 canonical little-endian typed arrays (f64, f32, u32, u64, u8). Optional encoding:rle stores repeated [uint32 LE count, exact numeric word] records, preserving every IEEE bit; absent encoding means raw words. Spike rows include empty acknowledged ticks; spike-local-ticks rows bind each fly to its actual local neural tick. Full neural snapshots occur only at stored-frame cadence. No intermediate membrane state is invented.' })]);
  for (const input of recording.inputs) row(['input', '', '', '', '', '', JSON.stringify(input)]);
  for (const frame of recording.frames) {
    row(['frame', frame.index, frame.tick, frame.wallMs, frame.mode, '', JSON.stringify({ keyframe: frame.keyframe, checksum: frame.checksum })]);
    for (const [channel, value] of Object.entries(frame.values)) row(['state-channel', frame.index, frame.tick, frame.wallMs, frame.mode, channel, JSON.stringify(value)]);
    for (const channel of frame.removed) row(['removed-channel', frame.index, frame.tick, frame.wallMs, frame.mode, channel, '']);
    for (const sample of frame.spikes) row(['spikes', frame.index, sample.tick, frame.wallMs, frame.mode, '', JSON.stringify(sample.flies)]);
    for (const sample of frame.spikes) if (sample.localTicks) row(['spike-local-ticks', frame.index, sample.tick, frame.wallMs, frame.mode, '', JSON.stringify(sample.localTicks)]);
  }
  for (const sample of recording.tailSpikes) row(['spike-tail', '', sample.tick, '', '', '', JSON.stringify(sample.flies)]);
  for (const sample of recording.tailSpikes) if (sample.localTicks) row(['spike-tail-local-ticks', '', sample.tick, '', '', '', JSON.stringify(sample.localTicks)]);
  if (chunk) parts.push(chunk);
  return parts;
}

export type VideoExportPlan = Readonly<{ fps: number; frames: number; durationMs: number; maxBytes: number }>;
export function sceneVideoPlan(recording: StateRecording, fps = 60, maxBytes = 128 * 1024 * 1024): VideoExportPlan {
  finite(fps, 'video playback fps', 1, 60); integer(maxBytes, 'video output bytes', 1024, 128 * 1024 * 1024);
  const checked = verifyRecording(recording);
  if (!checked.passed) throw new Error(`Cannot export corrupt recording: ${checked.difference}`);
  if (!recording.frameCount) throw new Error('Video export requires at least one captured frame.');
  if (recording.frameCount > 3600 || recording.frameCount * 1000 / fps > 60000) throw new Error('Video export is limited to 3,600 stored frames and 60 seconds at the requested rate. Export JSON/CSV for a longer study.');
  return Object.freeze({ fps, frames: recording.frameCount, durationMs: recording.frameCount * 1000 / fps, maxBytes });
}

export type SceneVideoResult = Readonly<{ blob: Blob; framesSubmitted: number; requestedFPS: number; measuredSubmissionFPS: number; elapsedMs: number; captureRenderFPS: number }>;
export type SceneVideoOptions = Readonly<{
  fps?: number; maxBytes?: number; signal?: AbortSignal;
  onProgress?: (progress: Readonly<{ framesSubmitted: number; totalFrames: number; elapsedMs: number }>) => void;
}>;

/** Encodes only explicitly drawn reconstructed states. The callback must draw the
 * given state synchronously and return true after a successful draw. It must not
 * step the live world or brain. A separate export canvas avoids scene races.
 * MediaRecorder controls codec timing; submission rate is measured, and encoded
 * frame count/cadence is not certified by this browser API.
 */
export async function exportSceneVideo(canvas: HTMLCanvasElement, recording: StateRecording,
  drawStoredState: (state: CapturedState, frame: StateDelta) => boolean, options: SceneVideoOptions = {}): Promise<SceneVideoResult> {
  const plan = sceneVideoPlan(recording, options.fps, options.maxBytes);
  validateSceneRecording(recording);
  if (options.signal?.aborted) throw new Error('Video export cancelled.');
  if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') throw new Error('WebM video export is unavailable in this browser. Export the stored JSON/CSV instead.');
  const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser has no supported WebM recorder. Export the stored JSON/CSV instead.');
  const player = new StatePlayer(recording), stream = canvas.captureStream(0), tracks = stream.getVideoTracks();
  const track = tracks[0] as CanvasCaptureMediaStreamTrack | undefined;
  if (!track || typeof track.requestFrame !== 'function') { for (const item of stream.getTracks()) item.stop(); throw new Error('This browser cannot capture explicitly requested stored frames. Video export stopped.'); }
  let recorder: MediaRecorder;
  try { recorder = new MediaRecorder(stream, { mimeType }); }
  catch (error) { for (const item of stream.getTracks()) item.stop(); throw new Error(`Video recorder could not start: ${String(error)}`); }
  const chunks: Blob[] = []; let bytes = 0, framesSubmitted = 0, failure: Error | null = null;
  const started = performance.now();
  let stopped: () => void = () => {};
  const completed = new Promise<void>(resolve => { stopped = resolve; });
  const fail = (error: Error): void => {
    failure ??= error;
    try { if (recorder.state !== 'inactive') recorder.stop(); }
    finally { stopped(); } // Error paths must not depend on a missing encoder stop event.
  };
  const abort = (): void => fail(new Error('Video export cancelled.'));
  recorder.addEventListener('dataavailable', event => {
    if (!event.data.size) return;
    if (bytes + event.data.size > plan.maxBytes) { fail(new Error(`Video output exceeded the ${plan.maxBytes.toLocaleString()} byte limit; no partial video exported.`)); return; }
    chunks.push(event.data); bytes += event.data.size;
  });
  recorder.addEventListener('error', () => fail(new Error('The browser video encoder failed; no partial video exported.')));
  recorder.addEventListener('stop', () => stopped());
  options.signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => fail(new Error('Video export exceeded its 120 second wall-time limit; no partial video exported.')), 120000);
  try {
    recorder.start(250);
    for (let index = 0; index < plan.frames; index++) {
      if (failure) break;
      const frame = recording.frames[index]!;
      const state = player.seek(index);
      if (!drawStoredState(state, frame)) { fail(new Error(`Stored frame ${index + 1} could not be drawn; no partial video exported.`)); break; }
      track.requestFrame(); framesSubmitted++;
      options.onProgress?.({ framesSubmitted, totalFrames: plan.frames, elapsedMs: performance.now() - started });
      // Never skip an overdue frame to meet a requested rate. Codec timing may
      // vary; both the requested rate and measured submission rate are returned.
      await new Promise<void>(resolve => setTimeout(resolve, 1000 / plan.fps));
    }
    if (recorder.state !== 'inactive') recorder.stop();
    await completed;
    if (failure) throw failure;
    if (!bytes) throw new Error('The browser produced an empty video; no video exported.');
    const elapsedMs = performance.now() - started;
    return { blob: new Blob(chunks, { type: mimeType }), framesSubmitted, requestedFPS: plan.fps,
      measuredSubmissionFPS: elapsedMs > 0 ? framesSubmitted * 1000 / elapsedMs : 0, elapsedMs, captureRenderFPS: recording.captureRenderFPS };
  } catch (error) { if (recorder.state !== 'inactive') recorder.stop(); throw error; }
  finally { clearTimeout(timeout); options.signal?.removeEventListener('abort', abort); for (const item of stream.getTracks()) item.stop(); }
}
