import test from 'node:test';
import assert from 'node:assert/strict';
import { StatePlayer, StateRecorder, verifyRecording } from '../src/replay/recording.ts';

function record() {
  const recorder = new StateRecorder(); recorder.start(20261023, 100, '2026-10-23T00:00:00.000Z');
  for (let i = 0; i < 130; i++) {
    recorder.spikes({ tick: i, flies: { male: i % 2 ? [6, 42] : [], female: [99] } });
    recorder.capture(i, 100 + i * 25, i < 70 ? 'SCIENTIFIC full' : 'SANDBOX reduced', { bodies: [{ id: 'male', x: Math.sin(i) * .001, y: .001 + i * 1e-8 }], staticField: i < 90 ? [1, 2] : null, lineage: [i] });
  }
  return recorder.stop();
}

test('stored-state deltas reconstruct exact floating-point poses and every actual spike sample across mode segments', () => {
  const recording = record(), player = new StatePlayer(recording);
  assert.equal(recording.captureRenderFPS, 40); assert.equal(verifyRecording(recording).passed, true);
  for (const index of [129, 0, 88, 61, 4, 69, 70]) {
    assert.deepEqual(player.seek(index), { bodies: [{ id: 'male', x: Math.sin(index) * .001, y: .001 + index * 1e-8 }], staticField: index < 90 ? [1, 2] : null, lineage: [index] });
    assert.deepEqual(player.frame()!.spikes[0]!.flies.male, index % 2 ? [6, 42] : []);
    assert.match(player.label(), /recorded at 40.0 fps/);
    assert.match(player.label(), index < 70 ? /SCIENTIFIC full/ : /SANDBOX reduced/);
  }
  assert.equal(player.recording.frames.filter(frame => frame.keyframe).length, 3);
});

test('Verify fails loudly on seed, state, spike or input tampering without invoking physics or a brain', () => {
  for (const mutate of [(r: any) => { r.seed++; }, (r: any) => { r.frames[3].values.bodies[0].x++; }, (r: any) => { r.frames[3].spikes[0].flies.male.push(7); }, (r: any) => { r.inputs.push({ kind: 'changed' }); }]) {
    const candidate = JSON.parse(JSON.stringify(record())); mutate(candidate);
    assert.equal(verifyRecording(candidate).passed, false); assert.throws(() => new StatePlayer(candidate), /Recording differs/);
  }
});

test('requested 60fps advances one actual frame per display, pause/step/scrub preserve samples, restart import is read-only', () => {
  const recording = record(), player = new StatePlayer(JSON.parse(JSON.stringify(recording)));
  player.play(); player.update(0); player.update(1000 / 60 + .001); assert.equal(player.index, 1);
  player.update(2000); assert.equal(player.index, 2, 'slow drawing never silently skips recorded frames');
  player.pause(); player.update(9000); assert.equal(player.index, 2); player.step(); assert.equal(player.index, 3);
  player.seek(75); player.setFPS(15); assert.match(player.label(), /Playback at 15 fps requested/);
  assert.equal(recording.frames[75]!.mode, 'SANDBOX reduced');
  const state = player.state() as any; state.bodies[0].x = 999; assert.notEqual((player.state().bodies as any)[0].x, 999);
  // A player has no simulation runner, baseline restore, physics step or weight setter.
  for (const name of ['stepPhysics', 'restoreWeights', 'resetToBaseline', 'stimulate']) assert.equal(name in player, false);
});

test('RAM capacity visibly truncates capture; nonfinite states and regressed frames are rejected', () => {
  const recorder = new StateRecorder(1024); recorder.start(1, 0);
  assert.throws(() => recorder.capture(0, 0, 'SANDBOX', { x: NaN }), /finite/);
  recorder.capture(2, 1, 'SANDBOX', { x: 1 }); assert.throws(() => recorder.capture(1, 2, 'SANDBOX', { x: 2 }), /monotonic/);
  recorder.capture(3, 3, 'SANDBOX', { large: 'x'.repeat(1024) });
  assert.equal(recorder.active, false); assert.equal(recorder.stop().truncated, true); assert.equal(verifyRecording(recorder.stop()).passed, true);
});

test('capture fps measures actual draw intervals, final spike tail is preserved, and verified playback is deeply immutable', () => {
  const recorder = new StateRecorder(); recorder.start(1, 0);
  recorder.capture(1, 1000, 'SANDBOX', { x: 1 });
  recorder.capture(2, 1000 + 1000 / 60, 'SANDBOX', { x: 2 });
  recorder.spikes({ tick: 3, flies: { fly: [10, 11] } });
  const recording = recorder.stop(); assert.ok(Math.abs(recording.captureRenderFPS - 60) < 1e-9);
  assert.deepEqual(recording.tailSpikes, [{ tick: 3, flies: { fly: [10, 11] } }]);
  const player = new StatePlayer(recording);
  assert.throws(() => { (player.recording.frames[1]!.values as any).x = 999; }, TypeError);
  assert.deepEqual(player.seek(1), { x: 2 }); assert.equal(verifyRecording(player.recording).passed, true);
});

test('malformed playback metadata is rejected before a label or frame can crash rendering', () => {
  for (const changes of [{ captureRenderFPS: 'oops' }, { durationMs: -1 }, { tailSpikes: {} }, { frameCount: .5 }]) {
    const candidate = { ...record(), ...changes } as any;
    assert.equal(verifyRecording(candidate).passed, false);
    assert.throws(() => new StatePlayer(candidate), /Recording differs/);
  }
});

test('60fps playback preserves accumulated clock debt across a delayed draw without losing recorded frames', () => {
  const player = new StatePlayer(record()); player.play(); player.update(0);
  player.update(35); assert.equal(player.index, 1);
  player.update(36); assert.equal(player.index, 2, 'the second overdue actual frame remains available on the next display');
  for (let time = 50; time <= 1000; time += 10) player.update(time);
  assert.equal(player.index, 60);
  player.pause(); player.play(); player.update(100000); assert.equal(player.index, 60, 'paused wall time never advances stored frames');
});

test('immutable display views preserve exact sequential/scrubbed states and keep earlier views stable', () => {
  const captured = record(), player = new StatePlayer(captured), expected = new StatePlayer(captured);
  const initial = player.view(), retained = JSON.parse(JSON.stringify(initial));
  assert.ok(Object.isFrozen(initial)); assert.ok(Object.isFrozen(initial.bodies));
  assert.throws(() => { (initial.bodies as any)[0].x = 999; }, TypeError);
  assert.throws(() => { (initial as any).newField = 999; }, TypeError);
  player.play(); player.updateView(0);
  for (let index = 1; index < 65; index++) {
    const view = player.updateView(index * 1000 / 60 + .001);
    assert.equal(player.index, index); assert.deepEqual(view, expected.seek(index));
    assert.equal(view.bodies, player.recording.frames[index]!.values.bodies, 'changed channels reuse frozen captured values');
  }
  assert.deepEqual(initial, retained, 'later sequential frames cannot mutate a retained earlier view');
  for (const index of [129, 4, 60, 0, 88, 70]) {
    const copy = player.seek(index), view = player.view();
    assert.deepEqual(view, expected.seek(index)); assert.deepEqual(copy, view);
    (copy.bodies as any)[0].x = 999; assert.notEqual((view.bodies as any)[0].x, 999, 'public seek remains a defensive copy');
    assert.deepEqual(initial, retained, 'arbitrary scrubbing cannot mutate earlier views');
  }
  player.pause(); assert.equal(player.updateView(100000), player.view(), 'unchanged frames reuse the same immutable view');
  const copy = player.state(); (copy.bodies as any)[0].x = 999; assert.notEqual((player.view().bodies as any)[0].x, 999);
});

test('empty and single-frame players stay finite; Play again restarts the captured sequence explicitly', () => {
  const empty = new StateRecorder(); empty.start(1, 0);
  const noFrames = new StatePlayer(empty.stop()); noFrames.play(); assert.equal(noFrames.playing, false); assert.deepEqual(noFrames.step(), {});
  const single = new StateRecorder(); single.start(1, 0); single.capture(0, 0, 'SANDBOX', { actual: 1 });
  const still = new StatePlayer(single.stop()); still.play(); assert.equal(still.playing, false); assert.equal(still.ended, true); assert.deepEqual(still.step(), { actual: 1 });
  const player = new StatePlayer(record()); player.seek(129); assert.equal(player.ended, true);
  player.play(); assert.equal(player.index, 0); assert.equal(player.playing, true); assert.equal(player.ended, false);
  player.updateView(10000); assert.equal(player.index, 0);
  player.updateView(10000 + 1000 / 60 + .001); assert.equal(player.index, 1, 'restart still advances one actual stored frame per display');
});

test('scrubbing and playback-rate changes start a fresh timing interval without overdue-frame jumps', () => {
  const player = new StatePlayer(record()); player.play(); player.updateView(0); player.updateView(2000);
  assert.equal(player.index, 1);
  player.setFPS(1); player.updateView(2001); player.updateView(2100);
  assert.equal(player.index, 1, 'old 60 fps debt cannot advance frames under a newly selected slow rate');
  player.updateView(3001); assert.equal(player.index, 2);
  player.seek(70); assert.equal(player.playing, false); player.updateView(50000); assert.equal(player.index, 70);
  player.play(); player.updateView(60000); player.updateView(60999); assert.equal(player.index, 70);
  player.updateView(61000); assert.equal(player.index, 71);
});
