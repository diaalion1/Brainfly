/** Offline study analysis only; never imported by the application. */
import { readFile, writeFile } from 'node:fs/promises';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Expected assay.json and summary.md paths');
const report = JSON.parse(await readFile(input, 'utf8'));
if (report.status !== 'completed' || report.trials.length !== 56 || report.pairedResults.length !== 14) throw new Error('Expected a completed fixed 56-trial assay');
const expected = { tickMs: 1, heldTicks: 20, worldCommitSeconds: .001, trialSeconds: 2,
  fieldPrewarmSeconds: 30, fieldPrewarmStepSeconds: .02, bodySettleSeconds: .5,
  sourceDistanceM: .0025, sourceHeightM: .0005, emissionArbitraryMassPerSecond: 1,
  sugarRadiusM: .0005, sugarConcentrationArbitrary: 1, minimumInitialOlfactoryLevel: .1,
  requiredPairedDistanceAdvantageM: .00025, sandboxSeeds: [20261021, 20261022, 20261023], scientificSeeds: [20261021] };
for (const [key, value] of Object.entries(expected)) {
  if (JSON.stringify(report.settings[key]) !== JSON.stringify(value)) throw new Error(`Changed assay setting: ${key}`);
}
if (JSON.stringify(report.conditions) !== JSON.stringify(['scent-present', 'no-emission', 'olfactory-silenced', 'all-motor-silenced'])) throw new Error('Changed assay controls');
const mm = value => (value * 1000).toFixed(3);
const number = value => value.toFixed(3);
const lines = ['# Bilateral neural foraging retest', '',
  'Engineering experiment; unchanged 56-trial geometry, two-second duration, controls and success criteria. This is not biological validation.', '',
  '| Mode | Scent sugar contacts | Directional candidates | Initial arrival | Motor removal |',
  '| --- | ---: | ---: | ---: | --- |'];
for (const mode of ['SANDBOX', 'SCIENTIFIC']) {
  const row = report.summary[mode];
  lines.push(`| ${mode} | ${row.scentSugarContacts}/${row.pairedBearings} | ${row.directionalCandidateBearings}/${row.pairedBearings} | ${row.transportTransductionPreconditionsPassed}/${row.pairedBearings} | ${row.allMotorRemovalControlsPassed ? 'PASS' : 'FAIL'} |`);
}
lines.push('', '| Mode / seed / bearing | Initial antenna L/R | Olfactory spikes L/R | Mean yaw | Contact s | Final mm | Paired advantage mm |',
  '| --- | --- | --- | ---: | ---: | ---: | ---: |');
let exactControlMatches = 0, maximumControlPositionDifferenceM = 0;
for (const pair of report.pairedResults) {
  const rows = report.trials.filter(row => row.mode === pair.mode && row.seed === pair.seed && row.bearing === pair.bearing);
  const scent = rows.find(row => row.condition === 'scent-present'), neutral = rows.find(row => row.condition === 'no-emission'), silenced = rows.find(row => row.condition === 'olfactory-silenced');
  const frames = scent.path.flatMap(point => point.neuralFrames);
  const meanYaw = frames.reduce((sum, frame) => sum + frame.motors.yaw, 0) / frames.length;
  const side = scent.olfactorySpikesBySide ?? { left: '?', right: '?' }, initial = scent.initialLevels.olfactory;
  lines.push(`| ${pair.mode} / ${pair.seed} / ${pair.bearing} | ${number(initial.left)}/${number(initial.right)} | ${side.left}/${side.right} | ${number(meanYaw)} | ${scent.sugarContactSeconds ?? 'none'} | ${mm(scent.finalDistanceM)} | ${mm(pair.finalDistanceAdvantageOverNoEmissionM)} |`);
  const physical = trial => trial.path.map(point => ({ position: point.positionM, quaternion: point.quaternion }));
  if (JSON.stringify(physical(neutral)) === JSON.stringify(physical(silenced))) exactControlMatches++;
  for (let index = 0; index < neutral.path.length; index++) {
    const a = neutral.path[index].positionM, b = silenced.path[index].positionM;
    maximumControlPositionDifferenceM = Math.max(maximumControlPositionDifferenceM, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
  }
}
lines.push('', `Olfactory-silenced and no-emission physical paths match exactly in ${exactControlMatches}/14 cases; maximum position difference ${maximumControlPositionDifferenceM} m.`,
  `All ${report.trials.length} trials completed in ${report.wallSeconds.toFixed(2)} wall seconds. Source hashes, actual per-tick motor frames, side-specific spike counts, fields and original criteria remain in the raw JSON.`, '',
  report.pairedResults.every(pair => pair.directionalCandidate)
    ? 'The exploratory criterion passed. Held-out trials and scientific calibration are still required before any biological claim.'
    : 'The complete foraging criterion remains OPEN. Avoidance and pheromone gates are not advanced by a partial improvement.', '');
await writeFile(output, lines.join('\n'));
console.log(JSON.stringify({ output, exactControlMatches, maximumControlPositionDifferenceM, summary: report.summary }));
