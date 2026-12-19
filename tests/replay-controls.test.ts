import test from 'node:test';
import assert from 'node:assert/strict';
import { StatePlayer, StateRecorder } from '../src/replay/recording.ts';
import { replayControls } from '../src/replay/panel.ts';
import type { ReplayPanelState } from '../src/replay/panel.ts';

function recorded(frames = 3) {
  const recorder = new StateRecorder(); recorder.start(42, 0, '2026-10-23T00:00:00.000Z');
  for (let index = 0; index < frames; index++) recorder.capture(index, index * 25, 'SANDBOX', { value: index });
  return recorder.stop();
}
const empty: ReplayPanelState = { capture: { active: false, frames: 0, estimatedBytes: 0, truncated: false }, recording: null, player: null };

test('empty, capturing and stopped recording controls expose only available operations', () => {
  const initial = replayControls(empty);
  assert.ok(initial.record && initial.import && initial.rate);
  for (const name of ['stop', 'open', 'export', 'play', 'pause', 'first', 'back', 'step', 'seek', 'verify', 'exit'] as const) assert.equal(initial[name], false, name);
  const capture = replayControls({ ...empty, capture: { ...empty.capture, active: true, frames: 2 } });
  assert.equal(capture.stop, true);
  for (const name of ['record', 'open', 'import', 'export', 'verify', 'rate'] as const) assert.equal(capture[name], false, name);
  const stopped = replayControls({ ...empty, recording: recorded() });
  assert.ok(stopped.record && stopped.open && stopped.export && stopped.verify && stopped.import);
});

test('playback controls preserve explicit step, seek, end and read-only replacement paths', () => {
  const player = new StatePlayer(recorded()), state = { ...empty, player };
  const paused = replayControls(state);
  assert.ok(paused.play && paused.step && paused.seek && paused.exit && paused.import);
  assert.equal(paused.record, false); assert.equal(paused.first, false); assert.equal(paused.back, false);
  player.play(); const playing = replayControls(state); assert.equal(playing.play, false); assert.ok(playing.pause && playing.step && playing.import);
  player.seek(2); const ended = replayControls(state);
  assert.ok(ended.play && ended.first && ended.back && ended.import); assert.equal(ended.step, false); assert.equal(ended.pause, false);
  const single = replayControls({ ...empty, player: new StatePlayer(recorded(1)) });
  assert.equal(single.play, false); assert.equal(single.step, false); assert.equal(single.seek, false); assert.ok(single.export && single.verify && single.exit);
});

test('loading blocks player replacement races and live errors do not disable read-only playback', () => {
  const state = { ...empty, player: new StatePlayer(recorded()) };
  assert.ok(Object.values(replayControls({ ...state, loading: true })).every(enabled => !enabled));
  assert.ok(Object.values(replayControls({ ...state, busy: true })).every(enabled => !enabled));
  const halted = replayControls({ ...state, blockedReason: 'Live neural runner halted' });
  assert.equal(halted.record, false); assert.ok(halted.play && halted.import && halted.export && halted.verify && halted.exit);
  const unavailable = replayControls({ ...empty, sceneAvailable: false }); assert.equal(unavailable.record, false); assert.ok(unavailable.import);
});
