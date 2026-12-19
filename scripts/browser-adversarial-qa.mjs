/** Fresh offline browser adversarial QA. Does not modify runtime or installed assets. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { verifyRecording, StatePlayer } from '../src/replay/recording.ts';
import { validateSceneRecording } from '../src/replay/scene-validation.ts';
const { chromium } = await import(process.env.BRAINFLY_PLAYWRIGHT_MODULE ?? 'file:///C:/Users/USER/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const base = process.argv[2] ?? 'http://127.0.0.1:4176', output = resolve(process.argv[3] ?? 'LOGS/browser-adversarial-20261024.json');
await mkdir(dirname(output), { recursive: true });
const report = { startedUtc: new Date().toISOString(), sourceURL: base, purpose: 'RAM-only state/reset/reload, cancel/confirm mode preservation, explicit scientific fidelity, integrated JSON/CSV export; no conditioned-behavior claim', checks: [], modes: [], consoleErrors: [], pageErrors: [], blockedRequests: [], requestedURLs: [], open: [], passed: false };
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
await context.route('**/*', route => { const url = new URL(route.request().url()); if (['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)) { report.blockedRequests.push(url.href); return route.abort(); } report.requestedURLs.push(url.href); return route.continue(); });
const page = await context.newPage(); page.on('pageerror', error => report.pageErrors.push(String(error))); page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
const save = async () => writeFile(output, JSON.stringify(report, null, 2) + '\n');
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
async function ready() { await page.locator('#run').waitFor({ timeout: 120000 }); await page.waitForFunction(() => !document.getElementById('run').disabled && document.getElementById('training-baseline-hash').textContent !== 'Not measured', undefined, { timeout: 120000 }); }
async function fingerprint() { await ready(); return page.evaluate(() => ({ baseline: document.getElementById('training-baseline-hash').textContent.trim(), working: document.getElementById('training-working-hash').textContent.trim(), changed: Number(document.getElementById('training-memory-changes').textContent.replaceAll(',', '')), summary: document.getElementById('training-summary').textContent.trim(), badge: document.getElementById('badge').textContent.trim(), neurons: document.getElementById('neuron-count').textContent.trim() })); }
async function selectMode(mode) { const id = mode.toLowerCase(); if (await page.locator(`#${id}`).getAttribute('aria-pressed') === 'true') return; await page.locator(`#${id}`).click(); await page.locator('#mode-dialog button[value="confirm"]').click(); await ready(); await page.waitForFunction(expected => document.getElementById('badge').textContent.startsWith(expected), mode, { timeout: 120000 }); }
async function trainPair(label) { if (!await page.locator('#training-washout').isVisible()) await page.locator('#training-panel .training-protocol summary').click(); await page.locator('#training-washout').selectOption('0'); await page.locator('#training-window').selectOption('250'); await page.locator('#training-isolate').check(); await page.locator('#train-cue').click(); await page.waitForFunction(() => document.getElementById('run').textContent === 'Run' && !document.getElementById('run').disabled && !document.getElementById('train-cue').disabled && document.getElementById('training-summary').textContent.includes('completed trials'), undefined, { timeout: 180000 }); const data = await fingerprint(); assert.equal(await page.locator('#training-error').isVisible(), false); assert.ok(data.changed > 0, `${label}: pairing must actually change RAM weights for this reset check`); assert.notEqual(data.working, data.baseline); return data; }
async function download(selector, path, parse = true) { const pending = page.waitForEvent('download', { timeout: 120000 }); await page.locator(selector).click(); const file = await pending; await file.saveAs(path); const text = await readFile(path, 'utf8'); return parse ? JSON.parse(text) : text; }
async function capture(name, step = false) {
  await page.locator('#record-session').click(); await ready();
  await page.waitForFunction(() => /Capturing · [1-9]/.test(document.getElementById('record-summary').textContent), undefined, { timeout: 120000 });
  if (step) { await page.locator('#step').click(); await page.waitForFunction(() => /Capturing · [2-9]/.test(document.getElementById('record-summary').textContent), undefined, { timeout: 120000 }); }
  await page.locator('#stop-recording').click(); await ready();
  const path = output.replace(/\.json$/, `-${name}.json`), recording = await download('#export-recording', path);
  assert.equal(verifyRecording(recording).passed, true); validateSceneRecording(recording); const player = new StatePlayer(recording); player.seek(recording.frameCount - 1);
  return { path, recording, state: player.state() };
}
function worldChannels(state) { return Object.fromEntries(['bodies', 'objects', 'scent', 'particles', 'sources', 'chemicals', 'sensorSources'].map(key => [key, state[key]])); }
try {
  for (const mode of ['SANDBOX', 'SCIENTIFIC']) {
    const result = { mode, checks: {}, observations: {} }; report.modes.push(result);
    await page.goto(base, { waitUntil: 'networkidle', timeout: 120000 }); await ready(); await selectMode(mode);
    const baseline = await fingerprint(); assert.equal(baseline.baseline, baseline.working); assert.equal(baseline.changed, 0); result.observations.initial = baseline;
    await page.locator('#barrier').click(); await ready(); await page.locator('#chemical').selectOption('food'); await page.locator('#paint').click(); await ready();
    const first = await trainPair(`${mode} first pairing`); assert.equal(first.baseline, baseline.baseline); result.observations.firstPairing = first;
    await page.locator('#reset-training-memory').click(); await ready();
    const reset = await fingerprint(); assert.equal(reset.baseline, baseline.baseline); assert.equal(reset.working, baseline.baseline); assert.equal(reset.changed, 0); assert.match(reset.summary, /No measured trials/); result.observations.reset = reset; result.checks.exactBaselineReset = true;
    const retrained = await trainPair(`${mode} re-pairing`); assert.equal(retrained.baseline, baseline.baseline); assert.equal(retrained.working, first.working, 'same isolated protocol after reset recreates the same exact RAM weight fingerprint'); result.observations.retrained = retrained; result.checks.retrainSameExactFingerprint = true;
    const before = await capture(`${mode}-before-mode`); assert.ok(before.state.particles.length > 0, 'paint must produce an actual active plume'); assert.equal(before.state.objects.length, 1);
    assert.ok(before.state.neural.brains['fly:1'].weights.changedSynapses > 0); result.observations.activePlume = { particles: before.state.particles.length, paint: before.state.scent.paint, sources: before.state.sources, recording: before.path };
    const other = mode === 'SANDBOX' ? 'SCIENTIFIC' : 'SANDBOX';
    await page.locator(`#${other.toLowerCase()}`).click(); await page.locator('#mode-dialog button[value="cancel"]').click(); await ready();
    const cancelled = await fingerprint(); assert.equal(cancelled.working, retrained.working); assert.equal(cancelled.baseline, retrained.baseline);
    const afterCancel = await capture(`${mode}-after-cancel`); assert.deepEqual(worldChannels(afterCancel.state), worldChannels(before.state)); result.checks.cancelPreservesLearnedStateAndWorld = true;
    await selectMode(other); const confirmed = await fingerprint(); assert.equal(confirmed.changed, 0); assert.equal(confirmed.working, confirmed.baseline);
    const afterConfirm = await capture(`${mode}-after-confirm`); assert.deepEqual(worldChannels(afterConfirm.state), worldChannels(before.state)); assert.equal(afterConfirm.state.neuralMetadata['fly:1'].mode, other); result.checks.confirmReplacesBrainsPreservesExactWorldAndPlume = true; result.observations.confirmed = { fingerprint: confirmed, recording: afterConfirm.path };
    await selectMode(mode); const reloadTrial = await trainPair(`${mode} before reload`); assert.equal(reloadTrial.baseline, baseline.baseline);
    await page.reload({ waitUntil: 'networkidle', timeout: 120000 }); await ready(); await selectMode(mode);
    const reloaded = await fingerprint(); assert.equal(reloaded.baseline, baseline.baseline); assert.equal(reloaded.working, baseline.baseline); assert.equal(reloaded.changed, 0); assert.match(reloaded.summary, /No measured trials/); assert.match(await page.locator('#sim-time').textContent(), /^0\.000/); result.observations.reloaded = reloaded; result.checks.reloadDiscardsLearnedState = true;
    if (mode === 'SCIENTIFIC') {
      await page.locator('summary').filter({ hasText: 'Scientific performance guardrail' }).click();
      await page.locator('#min-render-fps').fill('120'); await page.locator('#min-sim-ratio').fill('1'); await page.locator('#set-guardrail').click(); await page.locator('#run').click();
      await page.locator('#review-lod').waitFor({ state: 'visible', timeout: 45000 }); await page.locator('#review-lod').click(); await page.locator('#mode-dialog button[value="confirm"]').click(); await ready();
      const subset = await fingerprint(); assert.equal(subset.neurons, '4,096'); assert.match(subset.badge, /SCIENTIFIC \(subgraph\)/); result.observations.subgraph = subset;
      await page.locator('#scientific').click(); await page.locator('#mode-dialog button[value="confirm"]').click(); await ready(); const full = await fingerprint(); assert.equal(full.neurons, '139,255'); assert(!full.badge.includes('subgraph')); result.observations.restoredFull = full; result.checks.explicitFullSubgraphFullBadges = true;
    }
    const exported = await capture(`${mode}-JSON-export`, true), csvPath = output.replace(/\.json$/, `-${mode}-CSV-export.csv`), csv = await download('#export-recording-csv', csvPath, false);
    assert.ok(csv.includes('neuralMetadata')); assert.ok(csv.includes('state-channel')); assert.ok(csv.includes('spike-local-ticks')); assert.ok(csv.includes('encoding:rle')); result.observations.integratedExports = { json: exported.path, csv: csvPath, frames: exported.recording.frameCount, bytesCSV: Buffer.byteLength(csv), neuronCount: exported.state.neuralMetadata['fly:1'].neuronCount, exactSpikeTicks: exported.recording.frames.flatMap(frame => frame.spikes).length }; result.checks.integratedJSONAndCSVExport = true;
    await page.locator('#training-panel').screenshot({ path: output.replace(/\.json$/, `-${mode}-training.png`) }); await save(); console.log(JSON.stringify({ mode, checks: result.checks, fingerprints: result.observations }));
  }
  report.checks.push({ offlineLocalOnly: report.blockedRequests.length === 0, noBrowserErrors: report.consoleErrors.length === 0 && report.pageErrors.length === 0 });
  report.passed = report.modes.every(mode => Object.values(mode.checks).every(Boolean)) && report.checks.every(check => Object.values(check).every(Boolean));
} catch (error) { report.failure = error.stack ?? String(error); process.exitCode = 1; }
finally { report.finishedUtc = new Date().toISOString(); await save(); await browser.close(); }
console.log(JSON.stringify({ output, passed: report.passed, failure: report.failure, pageErrors: report.pageErrors, consoleErrors: report.consoleErrors, open: report.open })); if (!report.passed) process.exitCode = 1;
