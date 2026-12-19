import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { RpcRequest, RpcResponse } from '../src/runtime/protocol.ts';

test('the actual worker stages source mappings, delivers physical snapshots at local time and restores full fidelity', async context => {
  let receive: (event: MessageEvent<RpcRequest>) => void = () => {};
  const pending = new Map<number, (response: RpcResponse) => void>(); let next = 1;
  const taskGlobal = globalThis as unknown as { self?: unknown };
  const previous = taskGlobal.self;
  taskGlobal.self = {
    addEventListener(_type: string, callback: typeof receive) { receive = callback; },
    postMessage(response: RpcResponse) { pending.get(response.requestId)!(response); pending.delete(response.requestId); }
  };
  context.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    const pathname = new URL(String(url)).pathname;
    const file = new URL(`../public${pathname}`, import.meta.url);
    return new Response(await readFile(file));
  });
  async function request(command: string, payload: unknown, brainId?: string): Promise<any> {
    const requestId = next++;
    const response = new Promise<RpcResponse>(resolve => pending.set(requestId, resolve));
    receive({ data: { requestId, command, payload, brainId } } as MessageEvent<RpcRequest>);
    const result = await response;
    if (!result.ok) throw new Error(result.error.message);
    return result.result;
  }
  try {
    await import('../src/runtime/brain.worker.ts');
    const sandbox = await request('create', { mode: 'SANDBOX', seed: 20261021, tickMs: 1, assetBase: 'http://127.0.0.1/' }, 'sandbox');
    assert.equal(sandbox.descriptor.neuronCount, 4096);
    const first = await request('advance', { ids: [{ flyId: 'fly', brainId: 'sandbox' }], ticks: 32, sensoryInputs: { fly: { levels: { olfactory: .8 } } } });
    assert.equal(first.frames.length, 32); assert.ok(first.frames.some((frame: any) => frame.spikeCount > 0));
    await request('call', { method: 'resetToBaseline', payload: null }, 'sandbox');
    const alarm = await request('advance', { ids: [{ flyId: 'fly', brainId: 'sandbox' }], ticks: 100,
      sensoryInputs: { fly: { levels: {}, features: { alarmOdor: { left: .5, right: 0 } } } } });
    assert.ok(alarm.frames.some((frame: any) => frame.motors.fly.yaw < 0), 'actual worker receives selective alarm and returns neural repulsive yaw');
    const full = await request('create', { mode: 'SCIENTIFIC', fidelity: 'full', seed: 20261021, tickMs: 1, assetBase: 'http://127.0.0.1/' }, 'full');
    assert.equal(full.descriptor.neuronCount, 139255);
    const mapping = await request('call', { method: 'readMapping', payload: null }, 'full');
    assert.equal(mapping.sensoryCount, 16903); assert.equal(mapping.motor.motors.length, 106);
    assert.deepEqual(mapping.features, { foodOdor: 2214, alarmOdor: 67, noxious: 2255, warmth: 7, cooling: 9 });
    const crush = await request('advance', { ids: [{ flyId: 'fly', brainId: 'full' }], ticks: 32,
      sensoryInputs: { fly: { levels: {}, features: { noxious: .5 } } } });
    assert.ok(crush.frames.some((frame: any) => frame.spikeCount > 0));
    assert.equal((await request('call', { method: 'describeDiagnostics', payload: null }, 'full')).tick, 32);
    await request('call', { method: 'resetToBaseline', payload: null }, 'full');
    assert.match(mapping.motor.label, /experimental|proxy/i);
    assert.equal('graphRootIds' in mapping.motor, false, 'observer response does not clone the entire full source ID set');
    await request('advance', { ids: [{ flyId: 'fly', brainId: 'full' }], ticks: 32, sensoryInputs: { fly: { levels: { gustatory: .8 } } } });
    assert.equal((await request('call', { method: 'describeDiagnostics', payload: null }, 'full')).tick, 64);
    await request('call', { method: 'resetToBaseline', payload: null }, 'full');
    const quiet = await request('advance', { ids: [{ flyId: 'fly', brainId: 'full' }], ticks: 1, sensoryInputs: { fly: { levels: {} } } });
    assert.equal(quiet.frames[0].spikeCount, 0);
    const subgraph = await request('create', { mode: 'SCIENTIFIC', fidelity: 'subgraph', seed: 20261021, tickMs: 1, assetBase: 'http://127.0.0.1/' }, 'subset');
    assert.equal(subgraph.descriptor.badge, 'SCIENTIFIC (subgraph)');
    const subsetMapping = await request('call', { method: 'readMapping', payload: null }, 'subset');
    assert.deepEqual(subsetMapping.unavailableModalities, ['thermo']); assert.equal(subsetMapping.motor.motors.length, 106);
    assert.equal(subsetMapping.features.noxious, 105);
    await assert.rejects(request('advance', { ids: [{ flyId: 'fly', brainId: 'subset' }], ticks: 1, sensoryInputs: { fly: { levels: { thermo: 1 } } } }), /unavailable.*thermo/);
    assert.equal((await request('call', { method: 'describeDiagnostics', payload: null }, 'subset')).tick, 0, 'invalid sensory input cannot advance any neural tick');
    for (const id of ['sandbox', 'full', 'subset']) await request('call', { method: 'dispose', payload: null }, id);
    const restored = await request('create', { mode: 'SCIENTIFIC', fidelity: 'full', seed: 20261021, tickMs: 1, assetBase: 'http://127.0.0.1/' }, 'restored');
    assert.equal(restored.descriptor.neuronCount, 139255); assert.equal(restored.diagnostics.tick, 0);
    await request('call', { method: 'dispose', payload: null }, 'restored');
  } finally { if (previous === undefined) delete taskGlobal.self; else taskGlobal.self = previous; }
});
