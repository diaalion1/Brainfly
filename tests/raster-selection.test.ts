import test from 'node:test';
import assert from 'node:assert/strict';
import { ObservedRasterSelection } from '../src/runtime/raster-selection.ts';

test('clearing invalidates the same owner and rapid A→B→A selections cannot revive old raster clicks', () => {
  const selection = new ObservedRasterSelection<object>(), a = { id: 'a' }, b = { id: 'b' };
  selection.publish(a, { trackedCount: 10, events: [{ tick: 200, index: 2 }] }, 0);
  assert.equal(selection.pick(a, .2, .2, 640, 112), 2);
  selection.clear(); assert.equal(selection.pick(a, .2, .2, 640, 112), null, 'reset of the same brain invalidates its prior spikes');
  selection.publish(b, { trackedCount: 10, events: [{ tick: 300, index: 3 }] }, 0);
  assert.equal(selection.pick(a, .3, .3, 640, 112), null);
  selection.clear(); assert.equal(selection.pick(a, .2, .2, 640, 112), null);
  selection.publish(a, { trackedCount: 10, events: [{ tick: 800, index: 8 }] }, 0);
  assert.equal(selection.pick(a, .2, .2, 640, 112), null, 'returning to A needs newly published spikes');
  assert.equal(selection.pick(a, .8, .8, 640, 112), 8);
});

test('owner matching uses exact handle identity and nearest selection always names an observed spike', () => {
  const selection = new ObservedRasterSelection<object>(), owner = { id: 'a' };
  selection.publish(owner, { trackedCount: 100, events: [{ tick: 400, index: 20 }, { tick: 410, index: 21 }] }, 0);
  assert.equal(selection.pick({ id: 'a' }, .41, .21, 640, 112), null);
  assert.equal(selection.pick(owner, .409, .209, 640, 112), 21);
  assert.equal(selection.pick(owner, .4, .2, 640, 112), 20);
  assert.equal(selection.pick(owner, .8, .5, 640, 112), null, 'blank space does not infer an index from its vertical position');
});

test('invisible-window events and clicks outside the canvas never select neurons', () => {
  const selection = new ObservedRasterSelection<string>();
  selection.publish('brain', { trackedCount: 10, events: [{ tick: 99, index: 0 }, { tick: 1101, index: 9 }, { tick: 600, index: 5 }] }, 100);
  assert.equal(selection.pick('brain', 0, 0, 640, 112), null);
  assert.equal(selection.pick('brain', 1, .9, 640, 112), null);
  assert.equal(selection.pick('brain', .5, .5, 640, 112), 5);
  for (const [x, y] of [[-.001, .5], [1.001, .5], [.5, -.001], [.5, 1.001], [NaN, .5], [.5, Infinity]]) assert.equal(selection.pick('brain', x, y, 640, 112), null);
  assert.equal(selection.pick('brain', .5, .5, 0, 112), null); assert.equal(selection.pick('brain', .5, .5, 640, -1), null);
  assert.equal(selection.pick('brain', .5, .5, 640, 112, -1), null);
});

test('published observations are copied and invalid tick/index data cannot introduce fake neurons', () => {
  const selection = new ObservedRasterSelection<string>(), events = [{ tick: 200, index: 2 }];
  selection.publish('brain', { trackedCount: 10, events }, 0); events[0].index = 9; events.push({ tick: 800, index: 8 });
  assert.equal(selection.pick('brain', .2, .2, 640, 112), 2); assert.equal(selection.pick('brain', .8, .8, 640, 112), null);
  for (const index of [-1, .5, 10, NaN]) assert.throws(() => selection.publish('brain', { trackedCount: 10, events: [{ tick: 200, index }] }, 0), /indices/);
  for (const tick of [-1, .5, Infinity]) assert.throws(() => selection.publish('brain', { trackedCount: 10, events: [{ tick, index: 2 }] }, 0), /indices/);
  assert.throws(() => selection.publish('brain', { trackedCount: 0, events: [] }, 0), /count/);
  assert.throws(() => selection.publish('brain', { trackedCount: 10, events: [] }, -1), /window/);
});
