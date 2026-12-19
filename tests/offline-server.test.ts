import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createOfflineServer } from '../scripts/serve.mjs';

const GEOMETRY = '/data/fafb-783/morphology/swc-783-full.bin';
type HttpResult = { status: number; headers: IncomingHttpHeaders; body: Buffer };
function get(server: Server, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<HttpResult> {
  const port = (server.address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const call = request({ hostname: '127.0.0.1', port, path, method, headers }, response => {
      const chunks: Buffer[] = []; response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) })); response.on('error', reject);
    }); call.on('error', reject); call.end();
  });
}
async function fixture(options: { override?: boolean; mapping?: boolean } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'brainfly-server-')), root = join(directory, 'dist'), assets = join(directory, 'external-assets'), other = join(directory, 'environment-assets');
  const manifestPath = join(root, 'data/fafb-783/morphology/manifest.json'), installationFile = join(directory, 'work/morphology-installation.json');
  await Promise.all([mkdir(join(root, 'data/fafb-783/morphology'), { recursive: true }), mkdir(assets), mkdir(other), mkdir(join(directory, 'work'))]);
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
  await Promise.all([writeFile(join(root, 'index.html'), '<!doctype html><title>Local fixture</title>'), writeFile(join(root, 'app.js'), 'console.log("local");'), writeFile(join(root, 'empty.bin'), Buffer.alloc(0)), writeFile(join(assets, 'swc-783-full.bin'), bytes), writeFile(join(other, 'swc-783-full.bin'), Buffer.from(bytes).reverse()), writeFile(manifestPath, JSON.stringify({ geometry: { packed: true, binaryFile: 'swc-783-full.bin', bytes: bytes.length } }))]);
  if (options.mapping !== false) await writeFile(installationFile, JSON.stringify({ directory: assets }));
  const server = createOfflineServer({ root, installationFile, ...(options.override ? { morphologyDirectory: other } : {}) });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, bytes, root, directory, assets, manifestPath, installationFile, async close() { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await rm(directory, { recursive: true, force: true }); } };
}

test('offline server streams fixed external morphology bytes through its explicit installation mapping', async () => {
  const f = await fixture();
  try {
    const full = await get(f.server, GEOMETRY); assert.equal(full.status, 200); assert.deepEqual(full.body, f.bytes); assert.equal(full.headers['content-length'], '256'); assert.equal(full.headers['accept-ranges'], 'bytes');
    const first = await get(f.server, GEOMETRY, { Range: 'bytes=0-23' }); assert.equal(first.status, 206); assert.deepEqual(first.body, f.bytes.subarray(0, 24)); assert.equal(first.headers['content-range'], 'bytes 0-23/256'); assert.equal(first.headers['content-length'], '24');
    const last = await get(f.server, GEOMETRY, { Range: 'bytes=232-' }); assert.equal(last.status, 206); assert.deepEqual(last.body, f.bytes.subarray(232));
    const suffix = await get(f.server, GEOMETRY, { Range: 'bytes=-24' }); assert.equal(suffix.status, 206); assert.deepEqual(suffix.body, f.bytes.subarray(232));
    const clamped = await get(f.server, GEOMETRY, { Range: 'bytes=250-999' }); assert.equal(clamped.status, 206); assert.deepEqual(clamped.body, f.bytes.subarray(250)); assert.equal(clamped.headers['content-range'], 'bytes 250-255/256');
  } finally { await f.close(); }
});

test('single byte ranges reject malformed, multiple, empty and unsafe integer windows with explicit 416', async () => {
  const f = await fixture();
  try {
    for (const Range of ['bytes=0-1,3-4', 'bytes=256-', 'bytes=9-1', 'bytes=-0', 'bytes=-', 'items=0-1', 'bytes=1.5-2', 'bytes=1-2garbage', 'bytes=9007199254740992-', 'bytes=0-9007199254740992']) {
      const result = await get(f.server, GEOMETRY, { Range }); assert.equal(result.status, 416, Range); assert.equal(result.headers['content-range'], 'bytes */256');
    }
    const empty = await get(f.server, '/empty.bin', { Range: 'bytes=0-' }); assert.equal(empty.status, 416); assert.equal(empty.headers['content-range'], 'bytes */0');
  } finally { await f.close(); }
});

test('HEAD returns exact full and partial byte headers with no body; unsupported methods reject', async () => {
  const f = await fixture();
  try {
    const head = await get(f.server, GEOMETRY, {}, 'HEAD'); assert.equal(head.status, 200); assert.equal(head.headers['content-length'], '256'); assert.equal(head.body.length, 0);
    const partial = await get(f.server, GEOMETRY, { Range: 'bytes=24-47' }, 'HEAD'); assert.equal(partial.status, 206); assert.equal(partial.headers['content-length'], '24'); assert.equal(partial.headers['content-range'], 'bytes 24-47/256'); assert.equal(partial.body.length, 0);
    const badHead = await get(f.server, GEOMETRY, { Range: 'bytes=256-' }, 'HEAD'); assert.equal(badHead.status, 416); assert.equal(badHead.body.length, 0);
    const post = await get(f.server, GEOMETRY, {}, 'POST'); assert.equal(post.status, 405); assert.equal(post.headers.allow, 'GET, HEAD');
    const empty = await get(f.server, '/empty.bin'); assert.equal(empty.status, 200); assert.equal(empty.body.length, 0);
  } finally { await f.close(); }
});

test('morphology override takes precedence while static delivery stays within its installation root', async () => {
  const f = await fixture({ override: true });
  try {
    const geometry = await get(f.server, GEOMETRY, { Range: 'bytes=0-3' }); assert.equal(geometry.status, 206); assert.deepEqual(geometry.body, Buffer.from(f.bytes).reverse().subarray(0, 4));
    const index = await get(f.server, '/'); assert.equal(index.status, 200); assert.match(index.body.toString(), /Local fixture/); assert.match(index.headers['content-type']!, /text\/html/);
    const script = await get(f.server, '/app.js', { Range: 'bytes=0-6' }); assert.equal(script.status, 206); assert.equal(script.body.toString(), 'console');
    for (const path of ['/../external-assets/swc-783-full.bin', '/%2e%2e/external-assets/swc-783-full.bin', '/data/%2e%2e/%2e%2e/secret', '/data%5c..%5csecret', '/%00', '//outside/index.html', '/%zz']) assert.equal((await get(f.server, path)).status, 403, path);
    assert.equal((await get(f.server, '/swc-783-full.bin')).status, 404, 'the external directory is not mounted at arbitrary paths');
  } finally { await f.close(); }
});

test('unavailable or mismatched installed morphology fails explicitly before any geometry bytes are sent', async () => {
  const f = await fixture({ mapping: false });
  try {
    assert.equal((await get(f.server, GEOMETRY)).status, 404, 'no implicit external asset search');
    await writeFile(f.installationFile, JSON.stringify({ directory: f.assets }));
    await writeFile(f.manifestPath, JSON.stringify({ geometry: { packed: true, binaryFile: 'swc-783-full.bin', bytes: 255 } }));
    const mismatch = await get(f.server, GEOMETRY, { Range: 'bytes=0-23' }); assert.equal(mismatch.status, 503); assert.match(mismatch.body.toString(), /size does not match/);
    await writeFile(f.manifestPath, JSON.stringify({ geometry: { packed: true, binaryFile: '../secret', bytes: 256 } })); assert.equal((await get(f.server, GEOMETRY)).status, 503);
    await writeFile(f.manifestPath, JSON.stringify({ geometry: { packed: true, binaryFile: 'swc-783-full.bin', bytes: 256 } }));
    await rm(join(f.assets, 'swc-783-full.bin')); assert.equal((await get(f.server, GEOMETRY)).status, 404);
    await rm(f.manifestPath); assert.equal((await get(f.server, GEOMETRY)).status, 404);
  } finally { await f.close(); }
});
