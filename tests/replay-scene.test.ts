import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldPhysics, ParticleScentField } from '../src/world/index.ts';
import { StatePlayer, StateRecorder, verifyRecording } from '../src/replay/recording.ts';
import { validateRecordedScene, validateSceneRecording } from '../src/replay/scene-validation.ts';
import type { RecordedScene } from '../src/scene.ts';

function scene(): RecordedScene {
  const world = new WorldPhysics(), scent = new ParticleScentField({ seed: 42 });
  world.spawn({ id: 'fly:1', sex: 'female', structureSeed: 42, birthMode: 'SANDBOX', position: { x: 0, y: .00061, z: 0 } });
  world.addObject({ id: 'barrier:1', position: { x: .002, y: .001, z: .002 }, halfExtents: { x: .001, y: .001, z: .001 }, massKg: 0 });
  scent.emit({ id: 'source:1', chemical: 'food', position: { x: -.003, y: .001, z: 0 }, emissionPerSecond: 1 });
  scent.deposit('food', { x: -.003, y: .001, z: 0 }, 1, 2);
  world.step(.001, {});
  return { bodies: world.bodies(), objects: world.objectStates(), particles: scent.particles(), sources: scent.sources(), chemicals: scent.chemicals(), markers: [{ id: 'cue:1', color: 0xffffff, position: { x: 0, y: .001, z: 0 } }] };
}

function recording(states: readonly Record<string, unknown>[]) {
  const recorder = new StateRecorder(); recorder.start(42, 0);
  states.forEach((state, index) => recorder.capture(index, index * 25, 'SANDBOX', state)); return recorder.stop();
}

test('scene recording validates actual physical snapshots and reconstructs their display channels exactly', () => {
  const first = scene(), second = structuredClone(first); (second.bodies[0]!.position as { x: number }).x += .00001;
  const captured = recording([first, second]);
  assert.doesNotThrow(() => validateSceneRecording(captured));
  const player = new StatePlayer(captured); assert.deepEqual(player.seek(1), second);
  assert.doesNotThrow(() => validateRecordedScene({ bodies: [], objects: [], particles: [], sources: [], chemicals: [], markers: [] }));
});

test('checksum-valid malformed scene imports fail before rendering, including later delta channel removals', () => {
  const valid = scene();
  const malformed = { ...valid, bodies: [{ fly: null }] };
  const candidate = recording([malformed]); assert.equal(verifyRecording(candidate).passed, true);
  assert.throws(() => validateSceneRecording(candidate), /Recorded frame 0: bodies\[0\].fly must be an object/);
  for (const channel of ['bodies', 'objects', 'particles', 'sources', 'chemicals', 'markers']) {
    const missing = { ...valid } as Record<string, unknown>; delete missing[channel];
    assert.throws(() => validateSceneRecording(recording([valid, missing])), new RegExp(`Recorded frame 1: scene.${channel}`));
  }
});

test('recorded bodies, object geometry, particles, source palette and markers reject invalid display fields', () => {
  for (const mutate of [
    (state: any) => { state.bodies[0].fly.sex = 'unknown'; },
    (state: any) => { state.bodies[0].fly.structureSeed = -1; },
    (state: any) => { state.bodies[0].position.x = 'bad'; },
    (state: any) => { state.bodies[0].quaternion = null; },
    (state: any) => { state.bodies[0].joints = [0]; },
    (state: any) => { state.bodies[0].damage = {}; },
    (state: any) => { state.bodies[0].motors = {}; },
    (state: any) => { state.objects[0].halfExtents.x = 0; },
    (state: any) => { state.objects[0].quaternion.w = 'bad'; },
    (state: any) => { state.particles[0].position = null; },
    (state: any) => { state.particles[0].chemical = 'absent'; },
    (state: any) => { state.sources[0].emissionPerSecond = -1; },
    (state: any) => { state.sources[0].chemical = 'absent'; },
    (state: any) => { state.chemicals[0].color = -1; },
    (state: any) => { state.markers[0].position.y = 'bad'; },
    (state: any) => { state.markers[0].color = 0x1000000; },
  ]) {
    const invalid = structuredClone(scene()); mutate(invalid);
    assert.throws(() => validateSceneRecording(recording([invalid])), /Recorded frame 0/);
  }
});
