/** Sustained real-browser workload. Usage: node scripts/browser-stress.mjs report.json [seconds=1200] [mode=SANDBOX] [url]
 * Requires Playwright via BRAINFLY_PLAYWRIGHT_MODULE (absolute module URL) or local package.
 * No simulated clock, accelerated ticks, artificial results or neural state restoration.
 */
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
const { chromium } = await import(process.env.BRAINFLY_PLAYWRIGHT_MODULE ?? 'playwright');
const output = resolve(process.argv[2] ?? 'work/browser-stress.json');
const seconds = Number(process.argv[3] ?? 1200), mode = process.argv[4] ?? 'SANDBOX';
if (!Number.isFinite(seconds) || seconds < 10 || seconds > 7200 || !['SANDBOX', 'SCIENTIFIC'].includes(mode)) throw new Error('Invalid workload arguments');
const report = { schema: 1, startedUtc: new Date().toISOString(), mode, requestedSeconds: seconds,
  workload: 'Four independent brains, active courtship neural inputs, transported painted pheromones, dynamic communication, physical receptor delivery, live 3D rendering. Capture/replay is tested separately; capture has a finite explicit budget.',
  limits: { sandboxRenderedFPS: 20, postWarmupHeapGrowthBytes: 32 * 1048576, postWarmupBackingGrowthBytes: 32 * 1048576, fpsLateEarlyRatio: .8 },
  interpretation: 'A bounded stress observation can detect crashes, sustained growth or degradation in this workload; it cannot prove absence of every memory leak. GC samples include page and actual dedicated neural worker. Render fps is independent of neural ticks/s and simulated/wall ratio.',
  sourceHashes: {}, samples: [], errors: [], workerClosures: [], checks: {}, passed: false };
for (const file of ['src/app.ts','src/runtime/brain.worker.ts','src/runtime/worker-client.ts','src/communication/channels.ts','src/mapping/world-sensors.ts','src/world/physics.ts','src/replay/integrated-neural.ts']) {
  try { report.sourceHashes[file] = createHash('sha256').update(await readFile(new URL(`../${file}`, import.meta.url))).digest('hex'); } catch { report.sourceHashes[file] = null; }
}
for (const directory of ['src','dist/assets']) {
  for (const file of await readdir(new URL(`../${directory}/`,import.meta.url),{recursive:true})) {
    if (!/\.(ts|css|js)$/.test(file)) continue;
    const path=`${directory}/${file.replaceAll('\\','/')}`;
    report.sourceHashes[path]=createHash('sha256').update(await readFile(new URL(`../${path}`,import.meta.url))).digest('hex');
  }
}
await mkdir(dirname(output), { recursive: true });
const save = () => writeFile(output, JSON.stringify(report, null, 2) + '\n');
await save();
const browser = await chromium.launch({ headless: true, executablePath: process.env.BRAINFLY_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--enable-precise-memory-info'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true });
const page = await context.newPage();
let expectedClose = false;
page.on('pageerror', error => report.errors.push({kind:'pageerror', message:String(error)}));
page.on('console', message => { if (message.type() === 'error') report.errors.push({kind:'console', message:message.text()}); });
page.on('crash', () => report.errors.push({kind:'crash', message:'Page crashed'}));
page.on('worker', worker => worker.on('close', () => { if (!expectedClose) report.workerClosures.push({url:worker.url(),atUtc:new Date().toISOString()}); }));
await page.addInitScript(() => {
  globalThis.__stressLongTasks = { count: 0, durationMs: 0, maxMs: 0 };
  try { new PerformanceObserver(list => { for (const item of list.getEntries()) { const value = globalThis.__stressLongTasks; value.count++; value.durationMs += item.duration; value.maxMs = Math.max(value.maxMs, item.duration); } }).observe({entryTypes:['longtask']}); } catch {}
});
const cdp = await context.newCDPSession(page), root = await browser.newBrowserCDPSession();
const workerSessions = new Map(); let serial = 0;
async function workerRequest(sessionId, method) {
  const id = ++serial;
  return new Promise(async (resolveResult, reject) => {
    const timeout = setTimeout(() => { root.off('Target.receivedMessageFromTarget', receive); reject(new Error(`Worker metric timed out: ${method}`)); }, 10000);
    const receive = event => { if (event.sessionId !== sessionId) return; const data = JSON.parse(event.message); if (data.id !== id) return; clearTimeout(timeout); root.off('Target.receivedMessageFromTarget', receive); data.error ? reject(new Error(JSON.stringify(data.error))) : resolveResult(data.result); };
    root.on('Target.receivedMessageFromTarget', receive);
    try { await root.send('Target.sendMessageToTarget', {sessionId,message:JSON.stringify({id,method})}); } catch (error) { clearTimeout(timeout); root.off('Target.receivedMessageFromTarget', receive); reject(error); }
  });
}
async function sample(elapsedSeconds) {
  const {targetInfos} = await root.send('Target.getTargets');
  const workers = [];
  for (const target of targetInfos.filter(target => target.type === 'worker' && target.url.includes('brain.worker'))) {
    if (!workerSessions.has(target.targetId)) workerSessions.set(target.targetId, (await root.send('Target.attachToTarget',{targetId:target.targetId,flatten:false})).sessionId);
    const sessionId = workerSessions.get(target.targetId);
    await workerRequest(sessionId,'HeapProfiler.collectGarbage');
    workers.push({targetId:target.targetId,...await workerRequest(sessionId,'Runtime.getHeapUsage')});
  }
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await page.evaluate(() => {
    const value = id => document.getElementById(id)?.textContent ?? null;
    return { time:value('sim-time'), fps:value('fps'), neural:value('neural-rate'), ratio:value('sim-rate'), batch:value('batch-latency'), backlog:value('backlog'), status:value('status'), specimens:value('specimen-count'), badge:value('badge'), parcels:value('particles-count'), renderer:document.getElementById('render-detail')?.dataset.profile, study:value('communication-summary'), longTasks:globalThis.__stressLongTasks };
  });
  const processInfo = (await root.send('SystemInfo.getProcessInfo')).processInfo;
  let memory = null;
  try { const ids = processInfo.map(entry => entry.id).filter(Number.isInteger); const result = await execute('powershell',['-NoProfile','-Command',`Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress`]); memory = JSON.parse(result.stdout); } catch {}
  report.samples.push({elapsedSeconds,atUtc:new Date().toISOString(),heap,workers,dom,processInfo,memory});
  await save(); console.log(JSON.stringify({elapsedSeconds,...dom,heap:heap.usedSize,workerHeap:workers.map(value=>value.usedSize),workerBacking:workers.map(value=>value.backingStorageSize)}));
}
try {
  await page.goto(process.argv[5] ?? 'http://127.0.0.1:4175', {waitUntil:'networkidle',timeout:120000});
  await page.waitForFunction(() => document.getElementById('run') && !document.getElementById('run').disabled,undefined,{timeout:120000});
  page.on('dialog', dialog => dialog.accept());
  if (mode === 'SCIENTIFIC') { await page.locator('#scientific').click(); await page.locator('#mode-dialog button[value="confirm"]').click(); await page.waitForFunction(() => document.getElementById('neuron-count')?.textContent?.replaceAll(',','') === '139255',undefined,{timeout:120000}); }
  await page.locator('#spawn-male').click();
  await page.waitForFunction(() => document.querySelector('#fly-select')?.options.length === 2);
  await page.locator('#courtship-pair').click();
  await page.waitForFunction(() => document.querySelector('#fly-select')?.options.length === 4);
  await page.locator('#run').click();
  const began = performance.now(); report.runStartedUtc = new Date().toISOString();
  for (let at = 0; at <= seconds; at += Math.min(30, seconds)) {
    const remaining = at * 1000 - (performance.now() - began); if (remaining > 0) await new Promise(resolveWait=>setTimeout(resolveWait,remaining));
    await sample((performance.now() - began) / 1000);
    if (report.errors.length || report.workerClosures.length || !page.workers().length) throw new Error('Crash/error or missing neural worker during sustained workload');
    if (await page.locator('#run').textContent() !== 'Pause') throw new Error('Continuous simulation unexpectedly stopped');
  }
  report.actualWallSeconds = (performance.now() - began) / 1000;
  await page.locator('#run').click();
  await page.screenshot({path:output.replace(/\.json$/, '-desktop.png'),fullPage:true});
  const steady = report.samples.filter(sample=>sample.elapsedSeconds >= Math.min(180,seconds/4));
  const split = Math.max(1,Math.floor(steady.length/3)), early = steady.slice(0,split), late = steady.slice(-split);
  const average = (entries,fn) => entries.reduce((sum,item)=>sum+fn(item),0)/entries.length;
  const growth = fn => average(late,fn)-average(early,fn);
  const fps = sample => Number.parseFloat(sample.dom.fps);
  const pageGrowth = growth(sample=>sample.heap.usedSize), workerGrowth=growth(sample=>sample.workers.reduce((sum,worker)=>sum+worker.usedSize,0));
  const backingGrowth = growth(sample=>sample.workers.reduce((sum,worker)=>sum+(worker.backingStorageSize??0),0));
  const earlyFPS = average(early,fps), lateFPS = average(late,fps);
  report.metrics = {pageHeapGrowth:pageGrowth,workerHeapGrowth:workerGrowth,workerBackingGrowth:backingGrowth,earlyFPS,lateFPS,lateEarlyFPSRatio:lateFPS/earlyFPS,minFPS:Math.min(...steady.map(fps))};
  report.checks = { fullDuration:report.actualWallSeconds >= seconds, independentBrains:report.samples.every(sample=>sample.dom.specimens?.startsWith('4 ')), workerAlive:report.samples.every(sample=>sample.workers.length===1), noErrors:report.errors.length===0&&report.workerClosures.length===0,
    pageHeapBound:pageGrowth <= report.limits.postWarmupHeapGrowthBytes,workerHeapBound:workerGrowth <= report.limits.postWarmupHeapGrowthBytes,workerBackingBound:backingGrowth <= report.limits.postWarmupBackingGrowthBytes,
    noSustainedFPSDegradation:lateFPS/earlyFPS >= report.limits.fpsLateEarlyRatio,renderTarget:mode !== 'SANDBOX'||lateFPS >= report.limits.sandboxRenderedFPS };
  report.passed = Object.values(report.checks).every(Boolean);
} catch(error) { report.errors.push({kind:'harness',message:String(error)}); process.exitCode=1; }
finally {
  report.finishedUtc = new Date().toISOString(); report.sourceStable=true;
  for(const [path,hash] of Object.entries(report.sourceHashes)) {
    try { if(createHash('sha256').update(await readFile(new URL(`../${path}`,import.meta.url))).digest('hex')!==hash)report.sourceStable=false; }catch{report.sourceStable=false;}
  }
  report.checks.sourceStable=report.sourceStable;report.passed=report.passed&&report.sourceStable;
  await save(); expectedClose=true; await browser.close();
}
if (!report.passed) process.exitCode=1;
console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,metrics:report.metrics}));
