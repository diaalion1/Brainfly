import test from 'node:test';
import assert from 'node:assert/strict';
import { RenderChannelTracker } from '../src/runtime/render-channels.ts';

const all = { palette: true, particles: true, sources: true };
const unchanged = { palette: false, particles: false, sources: false };

test('live scene buffers follow their independent revisions and palette edits recolor all consumers', () => {
  const tracker = new RenderChannelTracker();
  assert.deepEqual(tracker.observe(undefined, { palette: 0, particles: 0, sources: 0 }), all);
  assert.deepEqual(tracker.observe(undefined, { palette: 0, particles: 0, sources: 0 }), unchanged);
  assert.deepEqual(tracker.observe(undefined, { palette: 0, particles: 1, sources: 0 }), { palette: false, particles: true, sources: false });
  assert.deepEqual(tracker.observe(undefined, { palette: 0, particles: 1, sources: 1 }), { palette: false, particles: false, sources: true });
  assert.deepEqual(tracker.observe(undefined, { palette: 1, particles: 1, sources: 1 }), all);
});

test('immutable replay channels avoid repeated buffer copies and live/replay transitions restore palette overrides', () => {
  const tracker = new RenderChannelTracker(), live = { palette: 7, particles: 10, sources: 4 };
  tracker.observe(undefined, live);
  const recorded = {
    chemicals: Object.freeze([{ id: 'food', color: 0xff0000 }]),
    particles: Object.freeze([{ chemical: 'food', position: { x: .001, y: 0, z: 0 } }]),
    sources: Object.freeze([{ id: 'source:1', chemical: 'food' }]),
  };
  assert.deepEqual(tracker.observe(recorded, live), all, 'entering replay refreshes even unchanged live revisions');
  assert.deepEqual(tracker.observe({ ...recorded }, live), unchanged, 'paused frames and identical delta channels reuse uploaded buffers');
  const moved = { ...recorded, particles: Object.freeze([{ chemical: 'food', position: { x: .002, y: 0, z: 0 } }]) };
  assert.deepEqual(tracker.observe(moved, live), { palette: false, particles: true, sources: false });
  const recolored = { ...moved, chemicals: Object.freeze([{ id: 'food', color: 0x00ff00 }]) };
  assert.deepEqual(tracker.observe(recolored, live), all, 'same chemical ID with a new recorded palette refreshes both color consumers');
  assert.deepEqual(tracker.observe(structuredClone(recolored), live), all, 'a new keyframe supplies independent channel identities');
  assert.deepEqual(tracker.observe(undefined, live), all, 'returning live restores its palette after replay overrides the same IDs');
  assert.deepEqual(tracker.observe(undefined, live), unchanged);
});
