import test from 'node:test';
import assert from 'node:assert/strict';
import { LatestSelectionReader } from '../src/runtime/selection.ts';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}

test('rapid A→B→A selection cannot publish an earlier observation of the same fly', async () => {
  const reader = new LatestSelectionReader(), firstA = deferred<string>(), b = deferred<string>(), lastA = deferred<string>();
  const published: string[] = [];
  const fail = (error: unknown) => assert.fail(String(error));
  const first = reader.run(() => firstA.promise, value => published.push(value), fail);
  const second = reader.run(() => b.promise, value => published.push(value), fail);
  const third = reader.run(() => lastA.promise, value => published.push(value), fail);
  lastA.resolve('A after returning'); await third;
  firstA.resolve('A before leaving'); b.resolve('B'); await Promise.all([first, second]);
  assert.deepEqual(published, ['A after returning']);
});

test('invalidation before a mutation blocks stale state until a fresh same-fly read commits', async () => {
  const reader = new LatestSelectionReader(), oldState = deferred<number>(), freshState = deferred<number>();
  let displayed = -1;
  const fail = (error: unknown) => assert.fail(String(error));
  const oldRead = reader.run(() => oldState.promise, value => { displayed = value; }, fail);
  reader.invalidate();
  oldState.resolve(35); await oldRead;
  assert.equal(displayed, -1, 'pre-reset observation cannot publish while reset is in progress');
  const freshRead = reader.run(() => freshState.promise, value => { displayed = value; }, fail);
  freshState.resolve(20); await freshRead;
  assert.equal(displayed, 20);
});

test('a selected-fly observation commits all asynchronous fields together after every read', async () => {
  const reader = new LatestSelectionReader(), parameters = deferred<number>(), modulators = deferred<number>();
  const publications: { tau: number; dopamine: number }[] = [];
  const result = reader.run(async () => ({ tau: await parameters.promise, dopamine: await modulators.promise }), value => publications.push(value), error => assert.fail(String(error)));
  parameters.resolve(35);
  await Promise.resolve();
  assert.deepEqual(publications, [], 'first resolved field may not partially update controls');
  modulators.resolve(.5); await result;
  assert.deepEqual(publications, [{ tau: 35, dopamine: .5 }]);
});

test('superseded and explicitly invalidated failures stay quiet; current failures are delivered', async () => {
  const reader = new LatestSelectionReader(), stale = deferred<string>(), current = deferred<string>(), invalidated = deferred<string>();
  const errors: unknown[] = [], published: string[] = [];
  const oldRead = reader.run(() => stale.promise, value => published.push(value), error => errors.push(error));
  const currentRead = reader.run(() => current.promise, value => published.push(value), error => errors.push(error));
  const oldError = new Error('old fly unavailable'), currentError = new Error('current fly unavailable');
  stale.reject(oldError); current.reject(currentError); await Promise.all([oldRead, currentRead]);
  assert.deepEqual([...errors], [currentError]);
  const invalidatedRead = reader.run(() => invalidated.promise, value => published.push(value), error => errors.push(error));
  reader.invalidate(); invalidated.reject(new Error('removed fly unavailable')); await invalidatedRead;
  assert.deepEqual(errors, [currentError]); assert.deepEqual(published, []);
});
