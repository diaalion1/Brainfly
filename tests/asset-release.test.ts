import test from 'node:test';
import assert from 'node:assert/strict';
import { readVerifiedGraph, readVerifiedRegions, readVerifiedAnnotations, PINNED_FULL_GRAPH_HASH } from '../src/runtime/local-assets.ts';

test('a coherently replaced graph plus manifest cannot impersonate the pinned full release', async context => {
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => { calls++; return new Response(JSON.stringify({ schema: 1, graphFile: 'graph.bin', sha256: 'a'.repeat(64) })); });
  await assert.rejects(readVerifiedGraph('http://127.0.0.1:4173/'), /pinned full FAFB release/);
  assert.equal(calls, 1, 'reject before requesting substituted graph bytes');
});

test('sensory and motor annotations cannot be substituted behind the pinned graph', async context => {
  context.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ schema: 1, release: 'replacement', neurons: [] })));
  await assert.rejects(readVerifiedAnnotations('http://127.0.0.1:4173/'), /Pinned annotation SHA-256\/size mismatch/);
});
test('a replaced reporting partition cannot silently rewrite pinned regional membership', async context => {
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => { calls++; return new Response(JSON.stringify({ schema: 1, file: 'regions.json', graphSha256: PINNED_FULL_GRAPH_HASH, sha256: 'a'.repeat(64) })); });
  await assert.rejects(readVerifiedRegions('http://127.0.0.1:4173/', PINNED_FULL_GRAPH_HASH), /pinned reporting partition/);
  assert.equal(calls, 1);
});
