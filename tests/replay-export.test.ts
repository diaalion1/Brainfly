import test from 'node:test';
import assert from 'node:assert/strict';
import { StatePlayer, StateRecorder } from '../src/replay/recording.ts';
import { exportSceneVideo, sceneRecordingCSV, sceneVideoPlan } from '../src/replay/export.ts';
import { replayControls } from '../src/replay/panel.ts';

function recording(count = 3) {
  const recorder = new StateRecorder(); recorder.start(42, 0, '2026-10-24T00:00:00.000Z');
  recorder.input({ tick: 0, kind: 'paint', note: 'quote " and, comma\nline' });
  for (let index = 0; index < count; index++) {
    recorder.spikes({ tick: index, flies: { fly: index ? [] : [0, 19] } });
    recorder.capture(index, index * 25, index ? 'SCIENTIFIC full' : 'SANDBOX reduced', {
      bodies: [], objects: [], particles: [], sources: [], chemicals: [], markers: [],
      communication: [{ tick: index, message: '"test",\nline' }], lineage: [index], ...(index ? {} : { removedLater: 7 }),
    });
  }
  recorder.spikes({ tick: count, flies: { fly: [7] } }); return recorder.stop();
}

// Small RFC4180 reader validates actual quoted JSON, including embedded newlines.
function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') { if (quoted && text[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if (char === '\r' && text[i + 1] === '\n' && !quoted) { row.push(field); rows.push(row); row = []; field = ''; i++; }
    else field += char;
  }
  return rows;
}

test('scene CSV preserves every captured channel, mode, input, empty spike tick and tail with exact reconstruction', async () => {
  const source = recording(), rows = csvRows(await new Blob(sceneRecordingCSV(source)).text()), state: Record<string, unknown> = {};
  assert.deepEqual(rows[0], ['kind', 'frame_index', 'neural_tick', 'capture_wall_ms', 'mode', 'channel', 'json']);
  assert.deepEqual(JSON.parse(rows.find(row => row[0] === 'input')![6]!), source.inputs[0]);
  const player = new StatePlayer(source);
  for (const frame of source.frames) {
    const data = rows.filter(row => row[1] === String(frame.index) && ['frame', 'state-channel', 'removed-channel'].includes(row[0]!));
    if (JSON.parse(data[0]![6]!).keyframe) for (const key of Object.keys(state)) delete state[key];
    for (const row of data.slice(1)) { if (row[0] === 'state-channel') state[row[5]!] = JSON.parse(row[6]!); else delete state[row[5]!]; }
    assert.deepEqual(state, player.seek(frame.index)); assert.equal(data[0]![4], frame.mode);
  }
  assert.equal(rows.filter(row => row[0] === 'spikes').length, source.frameCount);
  assert.deepEqual(JSON.parse(rows.find(row => row[0] === 'spikes' && row[1] === '1')![6]!), { fly: [] });
  assert.deepEqual(JSON.parse(rows.find(row => row[0] === 'spike-tail')![6]!), source.tailSpikes[0]!.flies);
  assert.throws(() => sceneRecordingCSV({ ...source, seed: 1 }), /corrupt recording/);
});

test('video planning enforces nonempty captured states, duration, frame, rate and output-budget limits', () => {
  assert.deepEqual(sceneVideoPlan(recording(60), 30), { fps: 30, frames: 60, durationMs: 2000, maxBytes: 134217728 });
  assert.throws(() => sceneVideoPlan(recording(61), 1), /60 seconds/);
  assert.throws(() => sceneVideoPlan(recording(3601), 60), /3,600/);
  assert.throws(() => sceneVideoPlan(recording(0)), /at least one/);
  assert.throws(() => sceneVideoPlan(recording(), 0)); assert.throws(() => sceneVideoPlan(recording(), 61));
  assert.throws(() => sceneVideoPlan(recording(), 60, 1023));
});

function fakeEncoder(bytes = 64) {
  let requested = 0, stopped = 0;
  const track = { requestFrame() { requested++; }, stop() { stopped++; } };
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  class Encoder extends EventTarget {
    static isTypeSupported(type: string) { return type === 'video/webm;codecs=vp8'; }
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { if (this.state === 'inactive') return; this.state = 'inactive'; const event = new Event('dataavailable'); Object.assign(event, { data: new Blob(['x'.repeat(bytes)]) }); this.dispatchEvent(event); this.dispatchEvent(new Event('stop')); }
  }
  return { Encoder, canvas: { captureStream: (rate: number) => { assert.equal(rate, 0, 'no automatic live-canvas capture'); return stream; } } as unknown as HTMLCanvasElement,
    counts: () => ({ requested, stopped }) };
}

test('video exporter draws each stored state exactly once, records original modes, measures submission and releases media tracks', async () => {
  const taskGlobal = globalThis as unknown as { MediaRecorder?: unknown }, previous = taskGlobal.MediaRecorder, fake = fakeEncoder(); taskGlobal.MediaRecorder = fake.Encoder;
  try {
    const source = recording(), before = JSON.stringify(source), seen: number[] = [], modes: string[] = [];
    const result = await exportSceneVideo(fake.canvas, source, (state, frame) => { seen.push(frame.index); modes.push(frame.mode); assert.deepEqual(state, new StatePlayer(source).seek(frame.index)); return true; });
    assert.deepEqual(seen, [0, 1, 2]); assert.deepEqual(modes, source.frames.map(frame => frame.mode));
    assert.equal(result.framesSubmitted, 3); assert.equal(result.requestedFPS, 60); assert.equal(result.captureRenderFPS, 40);
    assert.ok(result.measuredSubmissionFPS > 0); assert.equal(result.blob.size, 64); assert.equal(result.blob.type, 'video/webm;codecs=vp8');
    assert.deepEqual(fake.counts(), { requested: 3, stopped: 1 }); assert.equal(JSON.stringify(source), before);
  } finally { if (previous === undefined) delete taskGlobal.MediaRecorder; else taskGlobal.MediaRecorder = previous; }
});

test('video export fails explicitly on draw failure, cancellation, unsupported capture and output exhaustion; no partial result succeeds', async () => {
  const taskGlobal = globalThis as unknown as { MediaRecorder?: unknown }, previous = taskGlobal.MediaRecorder;
  try {
    const source = recording(1), fake = fakeEncoder(); taskGlobal.MediaRecorder = fake.Encoder;
    await assert.rejects(exportSceneVideo(fake.canvas, source, () => false), /could not be drawn/);
    assert.equal(fake.counts().stopped, 1);
    const large = fakeEncoder(2048); taskGlobal.MediaRecorder = large.Encoder;
    await assert.rejects(exportSceneVideo(large.canvas, source, () => true, { maxBytes: 1024 }), /exceeded/); assert.equal(large.counts().stopped, 1);
    const cancelled = fakeEncoder(), controller = new AbortController(); taskGlobal.MediaRecorder = cancelled.Encoder;
    await assert.rejects(exportSceneVideo(cancelled.canvas, source, () => true, { signal: controller.signal, onProgress: () => controller.abort() }), /cancelled/); assert.equal(cancelled.counts().stopped, 1);
    await assert.rejects(exportSceneVideo({} as HTMLCanvasElement, source, () => true), /unavailable/);
    const emptyTrack = { captureStream: () => ({ getVideoTracks: () => [{}], getTracks: () => [{ stop() {} }] }) } as unknown as HTMLCanvasElement;
    await assert.rejects(exportSceneVideo(emptyTrack, source, () => true), /explicitly requested/);
    const failed = fakeEncoder();
    class SilentFailure extends failed.Encoder { override start() { this.state = 'inactive'; this.dispatchEvent(new Event('error')); } }
    taskGlobal.MediaRecorder = SilentFailure;
    await assert.rejects(exportSceneVideo(failed.canvas, source, () => { assert.fail('Failed encoder must never draw'); }), /encoder failed/);
    assert.equal(failed.counts().stopped, 1, 'missing encoder stop event cannot prevent failure cleanup');
    const startup = fakeEncoder();
    class StartFailure extends startup.Encoder { override start() { throw new Error('startup refused'); } }
    taskGlobal.MediaRecorder = StartFailure;
    await assert.rejects(exportSceneVideo(startup.canvas, source, () => true), /startup refused/);
    assert.equal(startup.counts().stopped, 1, 'startup exceptions release the capture stream');
  } finally { if (previous === undefined) delete taskGlobal.MediaRecorder; else taskGlobal.MediaRecorder = previous; }
});

test('video export locks transport and replacement controls while leaving cancellation available', () => {
  const source = recording(), controls = replayControls({ capture: { active: false, frames: 3, estimatedBytes: 100, truncated: false }, recording: source, player: new StatePlayer(source), videoExporting: true });
  assert.equal(controls.cancelVideo, true);
  for (const [name, enabled] of Object.entries(controls)) if (name !== 'cancelVideo') assert.equal(enabled, false, name);
});
