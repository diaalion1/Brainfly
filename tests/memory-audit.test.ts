import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function scan(sources: Record<string, string>): { failures: string[] } {
  const result = spawnSync(process.execPath, ['scripts/audit-memory.mjs', '--stdin'], { input: JSON.stringify(sources), encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error); assert.ok(result.stdout.startsWith('{'), result.stderr); return JSON.parse(result.stdout);
}

test('memory audit rejects baseline writes, learned baseline replacement, alias writes and buffer exposure', () => {
  for (const source of [
    'class Brain { #baseline:any; applyPlasticity() { this.#baseline[0]=9; } }',
    'class Brain { #baseline:any; #working:any; initialize() { this.#baseline=this.#working.slice(); } }',
    'class Brain { #baseline:any; initialize() { const alias=this.#baseline; alias.fill(2); } }',
    'class Brain { #baseline:any; inspect() { return this.#baseline; } }',
    'class Brain { #working:any; inspect() { return { weights:this.#working }; } }',
  ]) assert.ok(scan({ 'brain/backends.ts': source }).failures.length > 0, source);
});

test('memory audit rejects computed storage access, filesystem writes and live-memory restore imports', () => {
  for (const source of [
    'globalThis["localStorage"].setItem("x", buffer);',
    'globalThis["indexedDB"].open("learned");',
    'navigator.storage.getDirectory();',
    'import { writeFile } from "node:fs/promises"; writeFile("learned",buffer);',
    'restoreLearnedState(recording);',
  ]) assert.ok(scan({ 'training/test.ts': source }).failures.length > 0, source);
});

test('memory audit follows shared baseline subarrays, ArrayBuffers and typed views instead of trusting method names', () => {
  for (const body of [
    'this.#baseline.subarray(0).fill(1);',
    'const first=this.#baseline.subarray(0); const second=first.subarray(1); second[0]=1;',
    'const backing=this.#baseline.buffer; const view=new Float32Array(backing); view.fill(1);',
    'const backing=this.#baseline.subarray(0).buffer; new Uint8Array(backing)[0]=1;',
    'new DataView(this.#baseline.buffer).setFloat32(0,1);',
    'const backing=flag ? this.#baseline.buffer : this.#baseline; new Float32Array(backing).fill(1);',
    'const a=this.#baseline; const b=a; const c=b; const d=c; const e=d; e.fill(1);',
    'let view; view=this.#baseline.subarray(0); view[0]++;',
  ]) {
    const source = `class Brain { #baseline:any; inspect() { ${body} } }`;
    assert.ok(scan({ 'brain/backends.ts': source }).failures.some(failure => failure.includes('immutable baseline write')), body);
  }
});

test('memory audit rejects working aliases escaping or mutating outside the private neural owner', () => {
  for (const body of [
    'const alias=this.#working; return alias;',
    'const alias=this.#working.subarray(0); return alias;',
    'const backing=this.#working.buffer; return new Float32Array(backing);',
    'const alias=this.#working; return {weights:alias};',
    'const alias=this.#working; return {alias};',
    'const alias=this.#working; globalThis.weights=alias;',
    'const alias=this.#working; leak(alias);',
    'const alias=this.#working; return () => alias;',
    'const alias=this.#working; alias[0]=1;',
    'const backing=this.#working.buffer; const alias=new DataView(backing); alias.setUint32(0,1);',
  ]) assert.ok(scan({ 'brain/backends.ts': `class Brain { #working:any; inspect() { ${body} } }` }).failures.length > 0, body);
});

test('memory audit rejects aliased learned-data baseline reconstruction and baseline-working shared storage', () => {
  for (const body of [
    'const learned=this.#working; this.#baseline=new Float32Array(learned);',
    'const learned=this.#working.slice(); this.#baseline=new Float32Array(learned);',
    'const backing=this.#baseline.buffer; this.#baseline=new Float32Array(backing);',
    'this.#working=this.#baseline;',
    'const backing=this.#baseline.buffer; this.#working=new Float32Array(backing);',
  ]) assert.ok(scan({ 'brain/backends.ts': `class Brain { #baseline:any; #working:any; initialize() { ${body} } }` }).failures.length > 0, body);
});

test('memory audit rejects static concatenated storage keys and direct or locally aliased cookie writes', () => {
  for (const source of [
    'globalThis["local"+"Storage"].setItem("weights",buffer);',
    'const name="indexed"+"DB"; globalThis[name].open("learned");',
    'const prefix="session"; const name=prefix+"Storage"; window[name].setItem("weights",buffer);',
    'document.cookie="weights=learned";',
    'const doc=document; doc.cookie="weights=learned";',
    'const doc=window.document; const name="coo"+"kie"; doc[name]="weights=learned";',
    'let doc; doc=globalThis.document; doc.cookie+="; weights=learned";',
  ]) assert.ok(scan({ 'training/test.ts': source }).failures.some(failure => /persistence|cookie assignment/.test(failure)), source);
});

test('memory audit distinguishes copied storage and scalar reads from shared aliases, with lexical name isolation', () => {
  const result = scan({ 'brain/backends.ts': `class Brain {
    #baseline:any; #working:any;
    initialize() { this.#baseline=new Float32Array(1); this.#baseline[0]=1; this.#working=this.#baseline.slice(); }
    applyPlasticity() { const alias=this.#working.subarray(0); alias[0]+=1; }
    readViews() { const alias=new Uint32Array(this.#baseline.buffer); return alias[0]; }
    copySlice() { const alias=this.#baseline.subarray(0).slice(); alias.fill(1); return alias; }
    copyConstructor() { const alias=new Float32Array(this.#baseline); alias.fill(1); return alias; }
    copyFrom() { const alias=Float32Array.from(this.#baseline); alias.fill(1); return alias; }
    copyBuffer() { const backing=this.#baseline.buffer.slice(0); const alias=new Uint8Array(backing); alias.fill(1); return alias; }
    unrelated() { const alias=new Float32Array(1); alias.fill(1); return alias; }
  }` });
  assert.deepEqual(result.failures, []);
});

test('memory audit permits private initialization, private working updates/reset and read-only installed asset adapter', () => {
  const result = scan({
    'brain/backends.ts': 'class Brain { #baseline:any; #working:any; initialize() { this.#baseline=new Float32Array(1); this.#baseline[0]=1; this.#working=this.#baseline.slice(); } applyPlasticity() { this.#working[0]+=0.1; } resetToBaseline() { this.#working.set(this.#baseline); } dispose() { this.#baseline=new Float32Array(0); this.#working=new Float32Array(0); } }',
    'runtime/local-assets.ts': 'async function readBaseline() { return fetch("./data/graph.bin"); }',
    'training/safe.ts': '// localStorage.setItem("weights", learned);\nexport const disclosure="Session memory only";',
  });
  assert.deepEqual(result.failures, []);
});
