import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const files = (await readdir('src', { recursive: true })).filter(name => /\.(ts|css)$/.test(name));
const failures = [];
const patterns = [
  [/\b(?:localStorage|sessionStorage|indexedDB|document\.cookie|caches\.open|serviceWorker)\b/, 'browser persistence'],
  [/\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon)\s*\(/, 'runtime network API'],
  [/F:\\chatgpt vault/i, 'runtime vault reference'],
  [/\b(?:importWeights|restoreWeights|restoreLearnedState)\b/, 'live learned-state import'],
  [/\b(?:AnimationMixer|AnimationClip|BehaviorStateMachine|CourtshipStateMachine)\b/, 'scripted animation/behavior']
];
for (const file of files) {
  const content = await readFile(resolve('src', file), 'utf8');
  for (const [pattern, label] of patterns) {
    const localReadAdapter = file.replaceAll('\\', '/') === 'runtime/local-assets.ts' && label === 'runtime network API';
    if (pattern.test(content) && !localReadAdapter) failures.push(`${file}: ${label}`);
  }
}
const contracts = await readFile('src/contracts.ts');
const hash = createHash('sha256').update(contracts).digest('hex');
const expected = '852c4ee03a585cef5e988b0f61ab2e12d0affe5f7c726b657b4817977af877cc';
if (hash !== expected) failures.push('Frozen contract hash drift; requires versioned decision');
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
else console.log(`PASS: ${files.length} source files; storage/external-network/vault/import/behavior source scan (same-origin baseline reader explicitly allowlisted); frozen contract SHA-256 ${hash}. Static scan is not biological proof.`);
