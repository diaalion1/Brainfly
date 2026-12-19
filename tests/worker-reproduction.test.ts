import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { RpcRequest, RpcResponse } from '../src/runtime/protocol.ts';

test('actual worker reproductive port uses local ticks, returns per-frame neural evidence and resets/replaces naively', async context => {
  let receive: (event: MessageEvent<RpcRequest>) => void = () => {};
  const pending = new Map<number, (response: RpcResponse) => void>(); let next = 1;
  const taskGlobal = globalThis as unknown as { self?: unknown }, previous = taskGlobal.self;
  taskGlobal.self = { addEventListener(_type: string, callback: typeof receive) { receive = callback; }, postMessage(response: RpcResponse) { pending.get(response.requestId)!(response); pending.delete(response.requestId); } };
  context.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => new Response(await readFile(new URL(`../public${new URL(String(url)).pathname}`, import.meta.url))));
  async function request(command: string, payload: unknown, brainId?: string): Promise<any> {
    const requestId = next++, response = new Promise<RpcResponse>(resolve => pending.set(requestId, resolve));
    receive({ data: { requestId, command, payload, brainId } } as MessageEvent<RpcRequest>); const result = await response;
    if (!result.ok) throw new Error(result.error.message); return result.result;
  }
  const call = (id: string, method: string, payload: unknown = null) => request('call', { method, payload }, id);
  try {
    await import('../src/runtime/brain.worker.ts');
    await request('create', { mode: 'SANDBOX', seed: 20261022, tickMs: 1, assetBase: 'http://127.0.0.1/' }, 'male');
    await call('male', 'configureReproduction', { sex: 'male', matingDrive: 1, receptivity: 0 });
    const reproduction = { courtshipOdor: 1, partnerVisual: { left: 1, right: 0 }, courtshipSong: 0, genitalContact: 1 };
    const batch = await request('advance', { ids: [{ flyId: 'male-body', brainId: 'male' }], ticks: 300, sensoryInputs: { 'male-body': { levels: {}, reproduction } } });
    assert.equal(batch.frames.length, 300); assert.equal(batch.frames[0].reproduction['male-body'].sex, 'male');
    assert.ok(batch.frames.some((frame: any) => frame.reproduction['male-body'].driveHz > 0 && frame.motors['male-body'].wingLeft > 0 && frame.motors['male-body'].reproductive > 0));
    assert.equal('pools' in batch.frames[0].reproduction['male-body'], false, 'per-tick evidence never clones source ID arrays');
    await assert.rejects(request('advance', { ids: [{ flyId: 'male-body', brainId: 'male' }], ticks: 1, sensoryInputs: { 'male-body': { levels: {}, reproduction: { ...reproduction, genitalContact: NaN } } } }));
    assert.equal((await call('male', 'describeDiagnostics')).tick, 300, 'invalid packet cannot advance a neural tick');
    await call('male', 'resetToBaseline'); const reset = await call('male', 'readReproduction');
    assert.equal(reset.sex, 'male'); assert.equal(reset.matingDrive, 0); assert.equal(reset.driveHz, 0);
    const quiet = await request('advance', { ids: [{ flyId: 'male-body', brainId: 'male' }], ticks: 1, sensoryInputs: { 'male-body': { levels: {} } } });
    assert.equal(quiet.frames[0].spikeCount, 0);
    await call('male', 'dispose');
    await request('create', { mode: 'SCIENTIFIC', seed: 20261022, tickMs: 1, assetBase: 'http://127.0.0.1/' }, 'replacement');
    await call('replacement', 'configureReproduction', { sex: 'male', matingDrive: 0, receptivity: 0 });
    const replacement = await call('replacement', 'readReproduction');
    assert.equal(replacement.sex, 'male'); assert.equal(replacement.matingDrive, 0); assert.match(replacement.sourceLabel, /proxy/);
    const scientific = await request('advance', { ids: [{ flyId: 'male-body', brainId: 'replacement' }], ticks: 16, sensoryInputs: { 'male-body': { levels: {}, reproduction } } });
    assert.ok(scientific.frames.every((frame: any) => frame.spikeCount === 0 && frame.reproduction['male-body'].driveHz === 0));
    assert.equal((await call('replacement', 'describeDiagnostics')).tick, 16, 'world identity does not supply stale source neural ticks');
    await call('replacement', 'dispose');
  } finally { if (previous === undefined) delete taskGlobal.self; else taskGlobal.self = previous; }
});
