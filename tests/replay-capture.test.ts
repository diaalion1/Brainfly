import test from 'node:test';
import assert from 'node:assert/strict';
import { captureRenderedState } from '../src/replay/capture.ts';
import { StateRecorder, verifyRecording } from '../src/replay/recording.ts';

test('capture fps counts actual successful draws and retains spikes across failed or absent draws', () => {
  const recorder = new StateRecorder(); recorder.start(42, 0);
  let snapshotsRead = 0;
  const successfulDraw = (tick: number, wallMs: number) => captureRenderedState(recorder, true, () => {
    snapshotsRead++; return { tick, wallMs, mode: 'SANDBOX', state: { bodies: [{ position: { x: tick / 1000, y: .001, z: 0 } }] } };
  });
  assert.equal(successfulDraw(0, 0), true);
  recorder.spikes({ tick: 1, flies: { fly: [7, 11] } });
  const unreadSnapshot = () => { throw new Error('Failed or unavailable draw must not read a snapshot'); };
  assert.equal(captureRenderedState(recorder, false, unreadSnapshot), false);
  const drawScene = (scene?: { render(): boolean }) => scene?.render() ?? false;
  assert.equal(captureRenderedState(recorder, drawScene(), unreadSnapshot), false);
  recorder.spikes({ tick: 2, flies: { fly: [19] } });
  assert.equal(successfulDraw(2, 100), true);
  recorder.spikes({ tick: 3, flies: { fly: [23] } });
  assert.equal(captureRenderedState(recorder, false, unreadSnapshot), false);
  const recording = recorder.stop();
  assert.equal(snapshotsRead, 2); assert.equal(recording.frameCount, 2); assert.equal(recording.captureRenderFPS, 10);
  assert.deepEqual(recording.frames[1]!.spikes, [{ tick: 1, flies: { fly: [7, 11] } }, { tick: 2, flies: { fly: [19] } }]);
  assert.deepEqual(recording.tailSpikes, [{ tick: 3, flies: { fly: [23] } }]);
  assert.equal(verifyRecording(recording).passed, true);
  assert.equal(captureRenderedState(recorder, true, unreadSnapshot), false, 'stopped capture also avoids reading a snapshot');
});
