import { ContractError, finite, integer } from '../foundation.ts';
import type { TrainingSample } from './session.ts';
import type { TrainingControls, TrainingCueType, TrainingOutcome } from './cues.ts';

export const TRAINING_MARKUP = `<section id="training-panel" class="neural-panel training-panel" aria-labelledby="training-title">
<div class="section-line"><h2 id="training-title">Training panel</h2><span>Session memory only</span></div>
<p class="help">Pair a light or scent cue with a sensory outcome, then use an unreinforced probe to measure its response. All inputs enter declared receptor neurons.</p>
<div class="training-fields"><div><label for="training-cue-type">Sensory cue</label><select id="training-cue-type"><option value="light">Light</option><option value="food-odor">Food odor</option></select></div><div><label for="training-intensity">Cue intensity <output id="training-intensity-value" for="training-intensity">0.80</output></label><input id="training-intensity" type="range" min="0" max="1" step="0.05" value="0.8"></div><div><label for="training-outcome">Pair with</label><select id="training-outcome"><option value="sugar">Sugar reward · gustatory proxy</option><option value="punishment">Aversive punishment · noxious proxy</option><option value="unpaired">Unpaired cue only</option></select></div><div><label for="training-strength">Outcome strength <output id="training-strength-value" for="training-strength">0.80</output></label><input id="training-strength" type="range" min="0" max="1" step="0.05" value="0.8"></div></div>
<label class="training-isolation" for="training-isolate"><input id="training-isolate" type="checkbox" checked> Isolate sensory inputs during the trial</label><p class="help">Laboratory experiment: exclude environmental, held receptor and interoceptive inputs while settling and presenting the cue. The body still moves only through its actual neural motor output.</p>
<details class="training-protocol"><summary>Trial timing and plasticity gate</summary><div class="training-fields"><div><label for="training-washout">Cue-free settling before each trial</label><select id="training-washout"><option value="0">No settling interval</option><option value="500" selected>500 ms</option><option value="1000">1,000 ms</option></select></div><div><label for="training-window">Cue and outcome duration</label><select id="training-window"><option value="250">250 ms</option><option value="500" selected>500 ms</option><option value="1000">1,000 ms</option></select></div><div><label for="training-dopamine">Dopamine gate <output id="training-dopamine-value" for="training-dopamine">1.00</output></label><input id="training-dopamine" type="range" min="0" max="1" step="0.05" value="1"></div></div><p class="help">The settling interval presents no training cue and is excluded from response measurements. Pairings then begin with the cue alone and add the selected outcome in the second half. Reinforcement uses the signed outcome strength and dopamine gate. Probes deliver only the cue and leave working weights unchanged.</p></details>
<div class="training-actions"><button id="train-cue" class="primary">Pair &amp; run</button><button id="test-cue">Probe cue</button><button id="reset-training-memory">Reset Memory</button></div>
<p class="help" id="training-status" role="status" aria-live="polite">Choose a cue and outcome. Begin with a probe to establish a comparison.</p><p id="training-error" class="training-error" role="alert" hidden></p>
<p class="help training-memory-note">Learning stays in this tab’s RAM. Reload discards it. Reset Memory restores the selected brain’s naive baseline; installed assets remain unchanged.</p>
<div class="training-fields training-observation"><div><label for="training-metric">Response shown in the curve</label><select id="training-metric" aria-describedby="training-measure-description"><option value="proboscis" selected>Proboscis motor</option><option value="strongest">Strongest motor</option></select></div><div><p class="help" id="training-proboscis-readout">Actual proboscis joint: not measured</p><button id="training-focus">Focus selected fly</button></div></div>
<div class="training-plots"><figure><figcaption id="training-response-caption">Proboscis cue response · 0–1</figcaption><canvas id="learning-curve" width="640" height="168" role="img" aria-label="No completed training trials" aria-describedby="training-measure-description">Exact observations appear in Trial measurements.</canvas></figure><figure><figcaption>Synapses changed at reinforcement</figcaption><canvas id="training-weight-curve" width="640" height="168" role="img" aria-label="No completed training trials">Exact observations appear in Trial measurements.</canvas></figure></div>
<p class="help" id="training-measure-description">Proboscis response is the absolute mean proboscis motor channel (0–1) during the first, cue-only half of each trial, after settling. This is a neural motor readout; the live joint value above measures physical extension. These raw observations do not by themselves establish associative learning.</p>
<p class="help">Start with an unreinforced probe. Repeat the pairing, then probe again with the same cue, intensity, settling interval and input isolation. The default 500 ms settling interval separates each cue from preceding stimulation. Compare proboscis responses before and after; a changed strongest motor may reflect other movement.</p>
<ul class="training-legend" aria-label="Trial outcome markers"><li><span class="training-key training-key-sugar" aria-hidden="true"></span>Sugar pairing</li><li><span class="training-key training-key-punishment" aria-hidden="true"></span>Aversive pairing</li><li><span class="training-key training-key-probe" aria-hidden="true"></span>Unreinforced probe</li></ul>
<p class="help" id="training-summary">No measured trials for the selected fly.</p>
<details><summary>Trial measurements</summary><div class="study-scroll training-table-scroll" tabindex="0" role="region" aria-label="Training measurements table"><table class="training-table"><caption>Actual retained trial measurements · newest first · raw motor history retained</caption><thead><tr><th scope="col">Trial · neural time</th><th scope="col">Cue · intensity · measured ticks</th><th scope="col">Outcome</th><th scope="col" id="training-response-heading">Proboscis response</th><th scope="col">Changed synapses</th></tr></thead><tbody id="training-rows"><tr><td colspan="5">No completed trials yet.</td></tr></tbody></table></div></details>
<details><summary>Memory inspector</summary><p class="help">Fingerprints and counts inspect the private RAM buffers without exposing or exporting learned weights.</p><dl class="compact training-memory-inspector"><div><dt>Installed baseline fingerprint</dt><dd id="training-baseline-hash">Not measured</dd></div><div><dt>RAM working fingerprint</dt><dd id="training-working-hash">Not measured</dd></div><div><dt>Working synapses changed</dt><dd id="training-memory-changes">Not measured</dd></div></dl></details>
<p class="help">Experimental current injection: light, generic food odor, gustatory sugar and noxious input use disclosed receptor proxies. Normalized intensity scales an uncalibrated maximum of 1 nA per receptor. Missing source populations fail visibly.</p>
</section>`;

export type TrainingPanelSample = TrainingSample & Readonly<{ kind?: 'pairing' | 'probe'; outcome?: TrainingOutcome; cueType?: TrainingCueType; intensity?: number; responseWindowTicks?: number; responseSamples?: number; responseMetric?: string; washoutTicks?: number; isolated?: boolean }>;
export type TrainingMetric = 'strongest' | 'proboscis';
export type TrainingPoint = Readonly<{ trial: number; tick: number; cue: string; response: number; changedSynapses: number; outcome: 'sugar' | 'punishment' | 'probe'; applied: boolean }>;
export type TrainingPanelState = Readonly<{
  flyId: string; mode: string; samples: readonly TrainingPanelSample[];
  pending?: Readonly<{ cue: string; endTick: number }> | null; completedTrials?: number; droppedTrials?: number; status?: string; error?: string | null;
  memory?: Readonly<{ baselineHash: string; workingHash: string; changedSynapses: number }> | null;
  busy?: boolean; disabledReason?: string | null;
  proboscisJoint?: number;
}>;

/** Unsmoothed actual trial observations; dropped history keeps its original trial numbers. */
export function trainingCurveData(samples: readonly TrainingPanelSample[], completedTrials = samples.length, metric: TrainingMetric = 'strongest'): readonly TrainingPoint[] {
  integer(completedTrials, 'completed training trials', samples.length);
  if (metric !== 'strongest' && metric !== 'proboscis') throw new ContractError('TRAINING_METRIC', 'Choose proboscis or strongest motor response.');
  return Object.freeze(samples.map((sample, index) => Object.freeze({ trial: completedTrials - samples.length + index + 1,
    tick: integer(sample.tick, 'training sample tick'), cue: sample.cue,
    response: metric === 'proboscis' ? Math.abs(finite(sample.motors.proboscis, 'mean proboscis motor response', -1, 1)) : finite(sample.response, 'measured cue response', 0, 1), changedSynapses: integer(sample.changedSynapses, 'changed training synapses'),
    outcome: sample.kind === 'probe' || sample.outcome === 'unpaired' ? 'probe' : sample.outcome === 'sugar' ? 'sugar' : sample.outcome === 'punishment' ? 'punishment' : sample.reward === 0 ? 'probe' : sample.reward > 0 ? 'sugar' : 'punishment', applied: sample.applied })));
}

/** Different cue strengths or observation durations are not a continuous learning series. */
export function comparableTrainingTrials(a: TrainingPanelSample, b: TrainingPanelSample): boolean {
  return a.intensity !== undefined && b.intensity !== undefined && a.responseMetric !== undefined && b.responseMetric !== undefined &&
    a.cue === b.cue && a.cueType === b.cueType && a.intensity === b.intensity && a.responseMetric === b.responseMetric && a.washoutTicks === b.washoutTicks && a.isolated === b.isolated &&
    (a.responseWindowTicks ?? a.tick - a.startTick) === (b.responseWindowTicks ?? b.tick - b.startTick);
}

const colors = { sugar: '#b6d99c', punishment: '#e6c491', probe: '#a5c8e6' };
const outcomeText = { sugar: 'Sugar pairing', punishment: 'Aversive pairing', probe: 'Unreinforced probe' };
const seconds = (tick: number): string => `${(tick / 1000).toFixed(3)} s`;
function ceiling(value: number): number { if (value <= 1) return 1; const step = 10 ** Math.floor(Math.log10(value)); return [1, 2, 5, 10].find(multiplier => multiplier * step >= value)! * step; }

export class TrainingPanel {
  readonly #root: HTMLElement;
  #lastKey = ''; #lastWidth = 0;
  #locked = false;
  #lastState: TrainingPanelState | null = null;
  constructor(root: HTMLElement) {
    this.#root = root;
    for (const name of ['intensity', 'strength', 'dopamine']) this.#element<HTMLInputElement>(`training-${name}`).addEventListener('input', () => this.#outputs());
    this.#element('training-outcome').addEventListener('change', () => this.#availability());
    this.#element('training-metric').addEventListener('change', () => { if (this.#lastState) this.render(this.#lastState); });
    this.#outputs(); this.#availability();
  }
  #element<T extends HTMLElement = HTMLElement>(id: string): T { return this.#root.querySelector<T>(`#${id}`)!; }
  #outputs(): void { for (const name of ['intensity', 'strength', 'dopamine']) this.#element(`training-${name}-value`).textContent = Number(this.#element<HTMLInputElement>(`training-${name}`).value).toFixed(2); }
  #availability(): void {
    const unpaired = this.#element<HTMLSelectElement>('training-outcome').value === 'unpaired';
    for (const id of ['training-cue-type', 'training-intensity', 'training-outcome', 'training-window', 'training-washout', 'training-isolate']) this.#element<HTMLInputElement | HTMLSelectElement>(id).disabled = this.#locked;
    for (const id of ['training-strength', 'training-dopamine']) this.#element<HTMLInputElement>(id).disabled = this.#locked || unpaired;
    this.#element<HTMLButtonElement>('train-cue').textContent = unpaired ? 'Run cue only' : 'Pair & run';
    for (const id of ['train-cue', 'test-cue']) this.#element<HTMLButtonElement>(id).disabled = this.#locked;
  }
  controls(): TrainingControls {
    return { cueType: this.#element<HTMLSelectElement>('training-cue-type').value as TrainingCueType, intensity: Number(this.#element<HTMLInputElement>('training-intensity').value),
      outcome: this.#element<HTMLSelectElement>('training-outcome').value as TrainingOutcome, strength: Number(this.#element<HTMLInputElement>('training-strength').value),
      dopamine: Number(this.#element<HTMLInputElement>('training-dopamine').value), windowTicks: Number(this.#element<HTMLSelectElement>('training-window').value), washoutTicks: Number(this.#element<HTMLSelectElement>('training-washout').value) };
  }
  isolated(): boolean { return this.#element<HTMLInputElement>('training-isolate').checked; }
  render(state: TrainingPanelState): void {
    this.#lastState = state;
    const metric = this.#element<HTMLSelectElement>('training-metric').value as TrainingMetric;
    const metricLabel = metric === 'proboscis' ? 'Proboscis' : 'Strongest motor';
    const completed = state.completedTrials ?? state.samples.length, points = trainingCurveData(state.samples, completed, metric), latest = points.at(-1);
    this.#locked = !!(state.busy || state.pending || state.disabledReason); this.#availability();
    this.#element<HTMLButtonElement>('reset-training-memory').disabled = !!(state.busy || state.disabledReason);
    this.#element<HTMLButtonElement>('training-focus').disabled = !!(state.busy || state.disabledReason);
    this.#element<HTMLSelectElement>('training-metric').disabled = !!state.busy;
    this.#root.setAttribute('aria-busy', String(!!state.busy));
    const status = state.disabledReason ?? state.status ?? (state.pending ? `${state.flyId}: ${state.pending.cue} in progress. Reinforcement follows actual neural time.` : `${state.flyId} · ${state.mode} · ready for a pairing or probe.`);
    const statusNode = this.#element('training-status'); if (statusNode.textContent !== status) statusNode.textContent = status;
    const error = this.#element('training-error'); error.hidden = !state.error; error.textContent = state.error ?? '';
    this.#element('training-summary').textContent = points.length ? `${completed} completed trials · ${points.length} retained${state.droppedTrials ? ` · ${state.droppedTrials} older trials dropped` : ''}. Latest ${metricLabel.toLowerCase()} response ${latest!.response.toFixed(3)} · ${latest!.changedSynapses.toLocaleString()} synapses changed in that trial.` : 'No measured trials for the selected fly. Start with a probe; empty plots contain no simulated measurements.';
    this.#element('training-proboscis-readout').textContent = `Actual proboscis joint: ${state.proboscisJoint !== undefined && Number.isFinite(state.proboscisJoint) && state.proboscisJoint >= 0 && state.proboscisJoint <= 1 ? `${state.proboscisJoint.toFixed(3)} / 1.000 extension` : 'not measured'}`;
    this.#element('training-response-caption').textContent = `${metricLabel} cue response · 0–1`;
    this.#element('training-response-heading').textContent = `${metricLabel} response`;
    this.#element('training-measure-description').textContent = `${metric === 'proboscis' ? 'Proboscis response is the absolute mean proboscis motor channel (0–1)' : 'Strongest motor response is the mean per-tick maximum absolute motor channel (0–1)'} during the first, cue-only half of each trial, after settling. Lines join consecutive trials only when their cue, intensity, measurement window, settling interval and isolation match. The live joint value measures physical proboscis extension. These raw observations do not by themselves establish associative learning.`;
    this.#element('training-baseline-hash').textContent = state.memory?.baselineHash ?? 'Not measured';
    this.#element('training-working-hash').textContent = state.memory?.workingHash ?? 'Not measured';
    this.#element('training-memory-changes').textContent = state.memory ? state.memory.changedSynapses.toLocaleString() : 'Not measured';
    const width = this.#element<HTMLCanvasElement>('learning-curve').clientWidth;
    const key = `${state.flyId}:${state.mode}:${metric}:${completed}:${points.length}:${latest?.tick}:${latest?.cue}:${latest?.outcome}:${latest?.response}:${latest?.changedSynapses}`;
    if (key === this.#lastKey && width === this.#lastWidth) return;
    this.#lastKey = key; this.#lastWidth = width;
    this.#plot('learning-curve', points, state.samples, 'response', 1); this.#plot('training-weight-curve', points, state.samples, 'changedSynapses', ceiling(Math.max(0, ...points.map(point => point.changedSynapses))));
    const rows = this.#element('training-rows'); rows.replaceChildren();
    for (let index = points.length - 1; index >= 0; index--) {
      const point = points[index]!, sample = state.samples[index]!;
      const row = document.createElement('tr');
      for (const value of [`${point.trial} · ${seconds(point.tick)}`, `${point.cue} · ${sample.intensity === undefined ? 'intensity unrecorded' : sample.intensity.toFixed(2)} · ${sample.responseSamples ?? 'unrecorded'}/${sample.responseWindowTicks ?? sample.tick - sample.startTick}`, outcomeText[point.outcome], point.response.toFixed(3), point.changedSynapses.toLocaleString()]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
      row.title = `${metric === 'proboscis' ? 'Absolute mean proboscis motor' : sample.responseMetric ?? 'Legacy endpoint motor response'}; ${sample.responseSamples ?? 'unrecorded'} observed neural ticks / ${sample.responseWindowTicks ?? sample.tick - sample.startTick} ticks in the measurement window. Settling: ${sample.washoutTicks === undefined ? 'unrecorded' : `${sample.washoutTicks} ms`}; isolated input: ${sample.isolated === undefined ? 'unrecorded' : sample.isolated ? 'yes' : 'no'}. ${point.applied ? 'Synaptic updates were applied.' : 'No synaptic update was applied.'}`;
      rows.append(row);
    }
    if (!points.length) { const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 5; cell.textContent = 'No completed trials yet.'; row.append(cell); rows.append(row); }
  }
  #plot(id: string, points: readonly TrainingPoint[], samples: readonly TrainingPanelSample[], field: 'response' | 'changedSynapses', maximum: number): void {
    const canvas = this.#element<HTMLCanvasElement>(id), width = Math.max(240, canvas.clientWidth || 640), height = 168, ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio); canvas.height = height * ratio;
    const context = canvas.getContext('2d')!; context.setTransform(ratio, 0, 0, ratio, 0, 0); context.fillStyle = '#111a14'; context.fillRect(0, 0, width, height); context.font = '12px Segoe UI';
    const left = 44, right = width - 12, top = 16, bottom = height - 30;
    for (const fraction of [0, .5, 1]) { const y = bottom - fraction * (bottom - top); context.strokeStyle = '#343c38'; context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke(); context.fillStyle = '#a8b5ad'; const value = fraction * maximum; context.fillText(field === 'response' ? value.toFixed(1) : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value), 4, y + 4); }
    context.fillStyle = '#a8b5ad'; context.textAlign = 'center'; context.fillText('Trial', (left + right) / 2, height - 7); context.textAlign = 'left';
    if (!points.length) { context.fillText('No completed trials', left + 14, 75); canvas.setAttribute('aria-label', 'No completed training trials. Measurements will appear after a trial finishes.'); return; }
    const first = points[0]!.trial, last = points.at(-1)!.trial;
    const location = (point: TrainingPoint) => ({ x: left + (point.trial - first) / Math.max(1, last - first) * (right - left), y: bottom - point[field] / maximum * (bottom - top) });
    context.strokeStyle = '#617557'; context.lineWidth = 1; context.beginPath(); points.forEach((point, index) => { const at = location(point); if (index && comparableTrainingTrials(samples[index - 1]!, samples[index]!)) context.lineTo(at.x, at.y); else context.moveTo(at.x, at.y); }); context.stroke();
    for (const point of points) {
      const at = location(point); context.fillStyle = colors[point.outcome]; context.beginPath();
      if (point.outcome === 'probe') context.rect(at.x - 3, at.y - 3, 6, 6);
      else if (point.outcome === 'punishment') { context.moveTo(at.x, at.y - 4); context.lineTo(at.x - 4, at.y + 3); context.lineTo(at.x + 4, at.y + 3); context.closePath(); }
      else context.arc(at.x, at.y, 3, 0, Math.PI * 2);
      context.fill();
    }
    context.fillStyle = '#a8b5ad'; context.fillText(String(first), left, height - 7); if (last !== first) { context.textAlign = 'right'; context.fillText(String(last), right, height - 7); context.textAlign = 'left'; }
    canvas.setAttribute('aria-label', `${field === 'response' ? 'Measured cue response' : 'Actual changed synapses'} for ${points.length} retained trials, ${first} to ${last}. Full values appear in Trial measurements.`);
  }
}
