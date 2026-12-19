/** Real local browser UI/regression check, separate from sustained stress. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { validateSceneRecording } from '../src/replay/scene-validation.ts';
import { StatePlayer, verifyRecording } from '../src/replay/recording.ts';
const {chromium} = await import(process.env.BRAINFLY_PLAYWRIGHT_MODULE ?? 'playwright');
const output = resolve(process.argv[2] ?? 'work/browser-final-qa.json'), base=process.argv[3] ?? 'http://127.0.0.1:4175';
await mkdir(dirname(output),{recursive:true});
const report={startedUtc:new Date().toISOString(),results:[],errors:[],network:{blocked:[],urls:[]},passed:false};
const browser=await chromium.launch({headless:true,executablePath:process.env.BRAINFLY_CHROME??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const context=await browser.newContext({viewport:{width:1440,height:1050},acceptDownloads:true});
await context.route('**/*',route=>{const url=new URL(route.request().url());if(['http:','https:'].includes(url.protocol)&&!['127.0.0.1','localhost'].includes(url.hostname)){report.network.blocked.push(url.href);return route.abort();}report.network.urls.push(url.href);return route.continue();});
const page=await context.newPage();
page.on('pageerror',error=>report.errors.push(String(error)));
page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
async function ready(){await page.locator('#run').waitFor({timeout:120000});await page.waitForFunction(()=>!document.getElementById('run').disabled,undefined,{timeout:120000});}
async function download(button,path){const pending=page.waitForEvent('download');await page.locator(button).click();const file=await pending;await file.saveAs(path);return JSON.parse(await readFile(path,'utf8'));}
async function delay(ms){await new Promise(resolveWait=>setTimeout(resolveWait,ms));}
try {
 for(const mode of ['SANDBOX','SCIENTIFIC']) {
  const result={mode,checks:{}};report.results.push(result);
  await page.goto(base,{waitUntil:'networkidle',timeout:120000});await ready();
  if(mode==='SCIENTIFIC'){await page.locator('#scientific').click();await page.locator('#mode-dialog button[value="confirm"]').click();await ready();assert.match(await page.locator('#neuron-count').textContent(),/139,255/);}
  await page.locator('#courtship-pair').click();await ready();
  assert.equal(await page.locator('#fly-select option').count(),3);
  await page.locator('#barrier').click();await ready();
  const before=await page.locator('#crush-object-status').textContent();
  await page.locator('#crush-object-apply').click();await ready();
  const after=await page.locator('#crush-object-status').textContent();assert.notEqual(before,after);result.objectCrush={before,after};result.checks.objectCrush=true;
  await page.locator('#damage-part').selectOption('antennaLeft');await page.locator('#crush').click();await ready();
  assert.match(await page.locator('#crush-fly-status').textContent(),/antennaLeft 100%/);result.checks.flyCrush=true;
  await page.locator('#run').click();await delay(3000);await page.locator('#run').click();await ready();
  const studyPath=output.replace(/\.json$/,`-${mode}-communication.json`);const study=await download('#export-study',studyPath);
  result.communicationChannels=Object.fromEntries(['chemical','acoustic','visual','airflow'].map(channel=>[channel,study.signals.filter(signal=>signal.channel===channel).length]));
  result.checks.communicationObserved=study.signals.length>0;result.communicationPath=studyPath;
  await page.locator('#record-session').click();await ready();await page.locator('#run').click();await delay(mode==='SANDBOX'?1500:800);
  if(await page.locator('#stop-recording').isEnabled())await page.locator('#stop-recording').click();
  if(await page.locator('#run').textContent()==='Pause')await page.locator('#run').click();await ready();
  const recordingPath=output.replace(/\.json$/,`-${mode}-recording.json`);const recording=await download('#export-recording',recordingPath);
  assert(recording.frameCount>1,'An integrated replay must contain multiple actual snapshots for scrubbing');assert(verifyRecording(recording).passed);validateSceneRecording(recording);
  const player=new StatePlayer(recording);const expected=mode==='SANDBOX'?4096:139255;
  const checked=new Set([0,Math.floor(recording.frameCount/2),recording.frameCount-1]);
  for(const index of checked){player.seek(index);const state=player.view();assert.equal(Object.keys(state.neural.brains).length,3);for(const metadata of Object.values(state.neuralMetadata))assert.equal(metadata.neuronCount,expected);}
  result.recording={path:recordingPath,frames:recording.frameCount,captureFPS:recording.captureRenderFPS,truncated:recording.truncated,stopReason:recording.stopReason,checkedFrames:[...checked],neuronsPerBrain:expected,brains:3};result.checks.allBrainReplay=true;
  await page.locator('#open-replay').click();await page.waitForFunction(()=>!document.getElementById('verify-replay').disabled);
  await page.locator('#verify-replay').click();assert.match(await page.locator('#replay-verification').textContent(),/verified/i);
  assert.equal(await page.locator('#replay-neural-fly option').count(),3);
  await page.locator('#replay-neuron-index').fill(String(expected-1));await page.locator('#replay-neuron-index').dispatchEvent('input');await delay(300);
  result.inspector=await page.locator('#replay-neural-inspection').textContent();assert.match(result.inspector,/Membrane/);assert(!result.inspector.includes('unavailable'));
  const liveTime=await page.locator('#sim-time').textContent();await page.locator('#play-replay').click();await delay(600);if(await page.locator('#pause-replay').isEnabled())await page.locator('#pause-replay').click();
  await page.locator('#replay-first').click();await page.locator('#step-replay').click();assert.equal(await page.locator('#sim-time').textContent(),liveTime);result.checks.readOnlyPlayback=true;
  result.layout=[];
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:1050});await delay(150);const layout=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert(layout.scroll<=layout.client);result.layout.push({width,...layout});if(width===390)await page.locator('#replay-panel').screenshot({path:output.replace(/\.json$/,`-${mode}-mobile-panel.png`)});}
  await page.locator('#replay-panel').screenshot({path:output.replace(/\.json$/,`-${mode}-desktop-panel.png`)});
  await page.screenshot({path:output.replace(/\.json$/,`-${mode}-replay.png`),fullPage:true});
  await page.reload({waitUntil:'networkidle'});await ready();assert.match(await page.locator('#sim-time').textContent(),/^0\.000/);
  await page.locator('#import-recording').setInputFiles(recordingPath);await page.waitForFunction(()=>!document.getElementById('verify-replay').disabled,undefined,{timeout:120000});await delay(400);assert.match(await page.locator('#replay-neural-inspection').textContent(),/Membrane/);result.checks.restartReplay=true;
  const tamperedPath=output.replace(/\.json$/,`-${mode}-tampered.json`);const tampered={...recording,seed:recording.seed+1};await writeFile(tamperedPath,JSON.stringify(tampered));
  await page.locator('#import-recording').setInputFiles(tamperedPath);await delay(500);assert.match(await page.locator('#replay-error').textContent(),/checksum|differs/i);result.checks.tamperRejected=true;
  await writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify({mode,checks:result.checks,recording:result.recording}));
 }
 report.passed=report.errors.length===0&&report.results.every(result=>Object.values(result.checks).every(Boolean));
}catch(error){report.errors.push(error.stack??String(error));process.exitCode=1;}
finally{report.finishedUtc=new Date().toISOString();await writeFile(output,JSON.stringify(report,null,2)+'\n');await browser.close();}
console.log(JSON.stringify({output,passed:report.passed,errors:report.errors}));if(!report.passed)process.exitCode=1;
