/** Measures achieved stored-frame playback separately from capture and live simulation. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
const {chromium}=await import(process.env.BRAINFLY_PLAYWRIGHT_MODULE??'playwright');
const output=resolve(process.argv[2]??'work/integrated-replay-rate.json');await mkdir(dirname(output),{recursive:true});
const report={startedUtc:new Date().toISOString(),scope:'Two quiet independent brains per mode with environmental input explicitly disabled; measures stored playback, not full active capture workload or live neural speed.',results:[],errors:[],passed:false};
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1440,height:1050}});page.on('pageerror',error=>report.errors.push(String(error)));
const ready=()=>page.waitForFunction(()=>document.getElementById('run')&&!document.getElementById('run').disabled,undefined,{timeout:120000});
try{
 for(const mode of process.argv[4]?[process.argv[4]]:['SANDBOX','SCIENTIFIC']){
  await page.goto(process.argv[3]??'http://127.0.0.1:4176',{waitUntil:'networkidle'});await ready();
  if(mode==='SCIENTIFIC'){await page.locator('#scientific').click();await page.locator('#mode-dialog button[value=confirm]').click();await ready();}
  await page.locator('#spawn-male').click();await ready();await page.locator('#physical-inputs').uncheck();await ready();
  await page.locator('#record-session').click();await ready();await page.locator('#run').click();
  await page.waitForFunction(()=>{const match=document.getElementById('record-summary')?.textContent?.match(/Capturing · ([\d,]+) actual/);return match&&Number(match[1].replaceAll(',',''))>=130;},undefined,{timeout:120000});
  await page.locator('#stop-recording').click();await page.locator('#run').click();await ready();
  const captureSummary=await page.locator('#record-summary').textContent();console.log(JSON.stringify({mode,captureSummary}));
  const pendingDownload=page.waitForEvent('download');await page.locator('#export-recording').click();await(await pendingDownload).saveAs(output.replace(/\.json$/,`-${mode}-recording.json`));
  await page.locator('#open-replay').click();await page.waitForFunction(()=>!document.getElementById('play-replay').disabled||!document.getElementById('replay-error').hidden,undefined,{timeout:120000});
  const loadError=await page.locator('#replay-error').textContent();if(loadError)throw new Error(`Playback load failed: ${loadError}`);
  assert.equal(await page.locator('#replay-neural-fly option').count(),2);
  const timeline=await page.locator('#replay-scrub').getAttribute('max'),before=await page.locator('#sim-time').textContent();
  await page.locator('#play-replay').click();const began=performance.now();const samples=[];
  while(performance.now()-began<5000){await new Promise(resolveWait=>setTimeout(resolveWait,200));samples.push(await page.evaluate(()=>({position:document.getElementById('replay-position').textContent,achieved:document.getElementById('replay-achieved-rate').textContent,display:document.getElementById('replay-display-rate').textContent,capture:document.getElementById('replay-capture-rate').textContent,status:document.getElementById('replay-state').textContent})));if(samples.at(-1).status==='End of recording')break;}
  assert.equal(await page.locator('#sim-time').textContent(),before);
  const achieved=samples.map(sample=>Number.parseFloat(sample.achieved)).filter(Number.isFinite),peak=achieved.length?Math.max(...achieved):null;
  const result={mode,captureSummary,storedFrameMax:timeline,samples,peakAchievedFPS:peak,livePaused:true};report.results.push(result);
  assert(peak!==null&&peak>=50,'Actual playback must reach at least50fps in this bounded quiet recording;60is requested, achieved is measured.');
  await writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify(result));
 }
 report.passed=report.errors.length===0;
}catch(error){report.errors.push(error.stack??String(error));process.exitCode=1;}
finally{report.finishedUtc=new Date().toISOString();await writeFile(output,JSON.stringify(report,null,2)+'\n');await browser.close();}
console.log(JSON.stringify({output,passed:report.passed,errors:report.errors}));if(!report.passed)process.exitCode=1;
