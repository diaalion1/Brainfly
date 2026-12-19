import type { Signal } from '../contracts.ts';
import { COMMUNICATION_RESPONSE_THRESHOLDS, CommunicationStudy } from './study.ts';
import type { SignalExchange } from './study.ts';
import { SIGNAL_CHANNELS, clusterPatterns, evaluateHypothesis, exchangeDialogue, signalsCsv } from './analysis.ts';
import type { HypothesisSpec } from './analysis.ts';
import { COMMUNICATION_CHANNEL_ASSUMPTIONS } from './channels.ts';

export const COMMUNICATION_MARKUP = `<section id="communication-study" class="neural-panel communication-panel" aria-labelledby="communication-title">
<div class="section-line"><h2 id="communication-title">Communication Study Panel</h2><span>Statistical inference</span></div>
<p class="help">Motor-gated pulse/sine song, wing-reflectance flashes, mass-carrying chemical exchanges and antennal airflow inputs, sampled into RAM. Waveforms and receptor tuning are engineering assumptions. Chemical parcel origin remains unknown. Patterns and associations describe observations; no words or intent are decoded.</p>
<div class="study-toolbar"><div><label for="signal-channel">Channel</label><select id="signal-channel"><option value="all">All channels</option><option value="chemical">Chemical</option><option value="acoustic">Acoustic envelope</option><option value="visual">Visual visibility</option><option value="airflow">Airflow proxy</option></select></div><div><label for="signal-recipient">Recipient</label><select id="signal-recipient"><option value="all">All flies</option></select></div><button id="export-study">Export study JSON</button><button id="export-study-csv">Export filtered signals CSV</button></div>
<p id="signal-summary" class="help">No exchanges yet. Paint a cue or add a pair, then Run.</p>
<div class="study-scroll" tabindex="0" role="region" aria-label="Scrollable sampled signal log"><table class="signal-table"><caption>Latest sampled exchanges · neural time</caption><thead><tr><th scope="col">Time</th><th scope="col">Sender → recipient</th><th scope="col">Mode · segment</th><th scope="col">Channel</th><th scope="col">Received</th></tr></thead><tbody id="signal-rows"></tbody></table></div>
<details><summary>Exchange link map and motor coincidences</summary><p class="help">Arrows show observed delivery in the latest matching segment. Shared-field links preserve unknown chemical origin; painted and motor-gated source candidates are never assigned as senders. Near-field airflow drives existing auditory/Johnston sensory input with uncalibrated tuning.</p><svg id="signal-link-map" viewBox="0 0 640 210" role="img" aria-label="No observed signal links"></svg><ul class="study-events" id="signal-links"></ul><p class="help">Same-sample motor coincidences do not establish causal meaning. Wilson 95% intervals assume independent samples; successive neural samples can be correlated.</p><ul class="study-events" id="signal-associations"></ul></details>
<details><summary>Channel timeline and exchange dialogue</summary><p class="help" id="signal-timeline-label">No observed exchanges yet.</p><canvas id="signal-timeline" width="640" height="156" role="img" aria-label="Unavailable channel timeline"></canvas><p class="help">Dialogue groups actual co-observed channels by sender and recipient at a sampling boundary. Visual rows record delivered, ray-tested emitted flashes. Chronology alone is not a reply or a translation.</p><ol class="study-events" id="signal-dialogue"></ol></details>
<details><summary>Emitted signals and received pulse/sine carrier</summary><p class="help" id="song-sampling-label">No dynamic song samples yet.</p><canvas id="signal-song" width="640" height="150" style="display:block;width:100%;height:auto;background:#111a14;border:1px solid var(--line);margin-top:10px" role="img" aria-label="Unavailable sampled song carrier"></canvas><p class="help">Dots are actual received samples: total carrier (gold), sine (green) and pulse (blue). The explicit source uses a 160 Hz sine, 220 Hz pulsed carrier with 7 ms pulses every 35 ms, and 12.5 Hz reflectance flashes. These are prescribed engineering waveforms. Sample spacing and Nyquist limits determine whether source frequencies can be resolved; intermediate states are never filled in.</p><ul class="study-events" id="signal-emissions"></ul></details>
<details><summary>Received wing spectrum and envelope spectrogram</summary><p class="help" id="spectrum-label">Needs at least eight equally spaced actual samples.</p><canvas id="signal-spectrum" width="640" height="120" role="img" aria-label="Unavailable received wing activity spectrum"></canvas><p class="help" id="spectrogram-label">Needs sixteen equally spaced actual samples per window.</p><canvas id="signal-spectrogram" width="640" height="170" role="img" aria-label="Unavailable wing envelope spectrogram"></canvas><p class="help">Frequency axes use neural time; brightness is relative envelope power within each window. This is the rectified received activity envelope, separate from the signed carrier samples above. Sound pressure remains uncalibrated. Irregular windows are omitted, never interpolated.</p></details>
<details><summary>Pattern vocabulary and hypothesis mode</summary><p class="help" id="pattern-scope">Patterns use the selected recipient, or the selected fly when all recipients are shown.</p><p class="help">Fixed quantization clusters observed channel strengths at ≤0.01, 0.01–&lt;0.25 and ≥0.25. These engineering bins identify repeatable signal patterns, not biological vocabulary. Frequencies include silent samples; intervals are descriptive.</p><ul class="study-events" id="signal-patterns"></ul><label class="hypothesis-toggle"><input type="checkbox" id="hypothesis-enabled"> Enable exploratory hypothesis mode</label><div id="hypothesis-fields" hidden><label for="hypothesis-text">Proposed association (optional annotation)</label><input id="hypothesis-text" type="text" maxlength="200" value="Received wing activity is associated with later wing motor activity."><div class="study-toolbar"><div><label for="hypothesis-channel">Exposure channel</label><select id="hypothesis-channel"><option value="acoustic">Acoustic envelope</option><option value="chemical">Chemical</option><option value="visual">Visual visibility</option><option value="airflow">Airflow proxy</option></select></div><div><label for="hypothesis-threshold">Normalized threshold</label><input id="hypothesis-threshold" type="number" required min="0" max="1000" step="0.01" value="0.01"></div><div><label for="hypothesis-outcome">Observed response</label><select id="hypothesis-outcome"><option value="wingMotor">Wing motor &gt;0.05</option><option value="reproductiveMotor">Reproductive motor &gt;${COMMUNICATION_RESPONSE_THRESHOLDS.reproductiveMotor}</option></select></div><div><label for="hypothesis-lag">Response sampling lag</label><select id="hypothesis-lag"><option value="0">Same actual sample</option><option value="1" selected>Next actual sample</option><option value="4">4 actual samples later</option><option value="8">8 actual samples later</option></select></div></div><p class="help" id="hypothesis-result" role="status" aria-live="off"></p><p class="help">Exploratory exposed/unexposed comparison within one current mode and segment. Descriptive group intervals assume independent samples; neural samples can be correlated. Interval subtraction bounds are not calibrated causal confidence intervals. No multiple-comparison correction, intervention or inferred meaning.</p></div></details>
</section>`;

const colors: Record<Signal['channel'], string> = { chemical: '#b6d99c', acoustic: '#e6c491', visual: '#a5c8e6', airflow: '#d5b3d5' };
const modeLabel = (mode: string): string => mode.startsWith('SANDBOX') ? 'SANDBOX' : mode.includes('SCIENTIFIC (subgraph)') ? 'SCIENTIFIC (subgraph)' : mode.startsWith('SCIENTIFIC') ? 'SCIENTIFIC full' : mode;
const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
const seconds = (tick: number): string => `${(tick / 1000).toFixed(3)} s`;
type PanelOptions = { selectedFly: () => string; seed: () => number; courtshipEvents: () => unknown; courtshipDropped: () => number; announce: (message: string) => void };

export class CommunicationPanel {
  readonly #root: HTMLElement;
  readonly #study: CommunicationStudy;
  readonly #options: PanelOptions;
  constructor(root: HTMLElement, study: CommunicationStudy, options: PanelOptions) {
    this.#root = root; this.#study = study; this.#options = options;
    for (const id of ['signal-channel', 'signal-recipient', 'hypothesis-enabled', 'hypothesis-channel', 'hypothesis-threshold', 'hypothesis-outcome', 'hypothesis-lag', 'hypothesis-text']) this.#element(id).addEventListener('change', () => this.render());
    this.#element('export-study').addEventListener('click', () => this.#download(JSON.stringify(this.snapshot(), null, 2), 'application/json', 'json'));
    this.#element('export-study-csv').addEventListener('click', () => this.#download(signalsCsv(this.#filtered()), 'text/csv;charset=utf-8', 'csv'));
  }
  #element<T extends HTMLElement = HTMLElement>(id: string): T { return this.#root.querySelector<T>(`#${id}`)!; }
  #value(id: string): string { return this.#element<HTMLInputElement>(id).value; }
  #recipient(): string { return this.#value('signal-recipient') === 'all' ? this.#options.selectedFly() : this.#value('signal-recipient'); }
  #filtered(): readonly SignalExchange[] {
    const channel = this.#value('signal-channel'), recipient = this.#value('signal-recipient');
    return this.#study.records().filter(record => (channel === 'all' || record.channel === channel) && (recipient === 'all' || record.recipient === recipient));
  }
  #spec(): HypothesisSpec {
    return { text: this.#value('hypothesis-text'), recipient: this.#recipient(), channel: this.#value('hypothesis-channel') as Signal['channel'], threshold: Number(this.#value('hypothesis-threshold')), outcome: this.#value('hypothesis-outcome') as HypothesisSpec['outcome'], lagSamples: Number(this.#value('hypothesis-lag')) };
  }
  snapshot(): object {
    const enabled = this.#element<HTMLInputElement>('hypothesis-enabled').checked, field = this.#element<HTMLInputElement>('hypothesis-threshold');
    return { schema: 2, seed: this.#options.seed(), tickMs: 1, label: 'Statistical inference; no vocabulary or intention decoded',
      responseThresholds: COMMUNICATION_RESPONSE_THRESHOLDS, exportScope: 'JSON contains all retained raw exchanges and courtship events; analyses use current segment and analysisRecipient. CSV follows channel and recipient filters.',
      filters: { channel: this.#value('signal-channel'), recipient: this.#value('signal-recipient') }, analysisRecipient: this.#recipient(), signals: this.#study.records(),
      segments: this.#study.segments(), associations: this.#study.associations(), actualSamples: this.#study.samples(), sampleRetention: this.#study.sampleStats(),
      transmissions: this.#study.transmissions(), transmissionRetention: this.#study.transmissionStats(), channelAssumptions: COMMUNICATION_CHANNEL_ASSUMPTIONS, carrierSpectrum: this.#study.carrierSpectrum(this.#recipient()),
      spectrum: this.#study.envelopeSpectrum(this.#recipient()), spectrogram: this.#study.envelopeSpectrogram(this.#recipient()), patterns: clusterPatterns(this.#study.samples(), this.#recipient(), this.#value('signal-channel') as Signal['channel'] | 'all'),
      hypothesis: { enabled, spec: this.#spec(), result: enabled && field.validity.valid ? evaluateHypothesis(this.#study.samples(), this.#spec()) : null },
      courtship: this.#options.courtshipEvents(), dropped: { signals: this.#study.stats().dropped, courtship: this.#options.courtshipDropped() } };
  }
  render(): void {
    const records = this.#study.records(), filtered = this.#filtered(), stats = this.#study.stats(), recipient = this.#recipient();
    this.#element('signal-summary').textContent = stats.total ? `${stats.total.toLocaleString()} sampled exchanges · ${records.length.toLocaleString()} retained · ${stats.dropped.toLocaleString()} older rows dropped · ${filtered.length.toLocaleString()} match filters. JSON includes all retained raw signals, sampled envelopes and courtship; CSV follows filters.` : 'No exchanges yet. Paint a cue or add a pair, then Run.';
    const rows = this.#element('signal-rows'); rows.replaceChildren();
    for (const record of filtered.slice(-12).toReversed()) {
      const row = document.createElement('tr');
      for (const value of [seconds(record.tick), `${record.sender ?? 'Shared field'} → ${record.recipient}`, `${modeLabel(record.mode)} · ${record.segment}`, record.channel === 'airflow' ? 'Airflow proxy' : record.channel, record.value.toFixed(4)]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
      row.title = `${record.mode} · segment ${record.segment}. ${record.detail}. Raw ${record.rawValue} ${record.units}.${record.candidateSenders?.length ? ` Candidate emitters only: ${record.candidateSenders.join(', ')}.` : ''}`; rows.append(row);
    }
    if (!filtered.length) { const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 5; cell.textContent = 'No exchanges match these filters.'; row.append(cell); rows.append(row); }
    const last = filtered.at(-1), current = last ? filtered.filter(record => record.segment === last.segment && record.mode === last.mode) : [];
    this.#links(current); this.#timeline(current);
    this.#list('signal-associations', this.#study.associations().filter(item => (this.#value('signal-recipient') === 'all' || item.recipient === recipient) && (this.#value('signal-channel') === 'all' || item.channel === this.#value('signal-channel'))).slice(-8).map(item => `${item.recipient} / ${item.channel}: reproductive motor >${item.responseThresholds.reproductiveMotor} in ${item.reproductiveCoincidences}/${item.exposures} samples · ${pct(item.reproductiveWilson95[0])}–${pct(item.reproductiveWilson95[1])} descriptive interval`), 'No positive-exposure motor observations yet.');
    this.#list('signal-dialogue', exchangeDialogue(filtered).map(turn => `${seconds(turn.tick)} · ${modeLabel(turn.mode)} · segment ${turn.segment} · ${turn.sender ?? 'Shared field (unknown emitter)'} → ${turn.recipient}: ${turn.signals.map(signal => `${signal.channel} ${signal.value.toFixed(3)}${signal.channel === 'chemical' ? ` (${signal.detail.split(':')[0]})` : ''}`).join(' + ')}`), 'No sampled exchanges to group.');
    this.#song(recipient); this.#spectrum(recipient); this.#spectrogram(recipient); this.#patterns(recipient); this.#hypothesis();
  }
  #list(id: string, texts: readonly string[], empty: string): void { const list = this.#element(id); list.replaceChildren(); for (const text of texts.length ? texts : [empty]) { const row = document.createElement('li'); row.textContent = text; list.append(row); } }
  #canvas(id: string): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
    const canvas = this.#element<HTMLCanvasElement>(id), context = canvas.getContext('2d')!; context.fillStyle = '#111a14'; context.fillRect(0, 0, canvas.width, canvas.height); context.font = '12px Segoe UI'; return { canvas, context };
  }
  #song(recipient: string): void {
    const samples = this.#study.samples(recipient).filter(sample => sample.receivedCarrier !== undefined).slice(-128), { canvas, context } = this.#canvas('signal-song');
    const first = samples[0], last = samples.at(-1), spectrum = this.#study.carrierSpectrum(recipient);
    if (!first || !last) { this.#element('song-sampling-label').textContent = `${recipient}: no dynamic song samples yet.`; canvas.setAttribute('aria-label', 'Unavailable sampled song carrier'); }
    else {
      const peak = Math.max(1e-12, ...samples.flatMap(sample => [Math.abs(sample.receivedCarrier!), Math.abs(sample.receivedSine!), Math.abs(sample.receivedPulse!)]));
      context.strokeStyle = '#343c38'; context.beginPath(); context.moveTo(18, 70); context.lineTo(625, 70); context.stroke();
      for (const [key, color] of [['receivedCarrier', '#e6c491'], ['receivedSine', '#b6d99c'], ['receivedPulse', '#a5c8e6']] as const) {
        context.fillStyle = color;
        for (const sample of samples) { const x = 18 + (sample.tick - first.tick) / Math.max(1, last.tick - first.tick) * 607, y = 70 - sample[key]! / peak * 55; context.fillRect(x - 1.5, y - 1.5, 3, 3); }
      }
      context.fillStyle = '#a8b5ad'; context.fillText(seconds(first.tick), 18, 143); context.fillText(seconds(last.tick), 557, 143);
      const intervals = samples.slice(1).map((sample, index) => sample.tick - samples[index]!.tick), unique = [...new Set(intervals)];
      const text = `${recipient} · ${samples.length} actual samples · ${unique.length ? `${Math.min(...unique)}–${Math.max(...unique)} ms spacing` : 'one sample'}. ${spectrum?.label ?? 'Irregular/insufficient samples: no carrier spectrum inferred.'}`;
      this.#element('song-sampling-label').textContent = text; canvas.setAttribute('aria-label', text);
    }
    const transmissions = this.#study.transmissions(), latest = new Map<string, typeof transmissions[number]>();
    for (const value of transmissions) latest.set(value.sender, value);
    const retention = this.#study.transmissionStats();
    this.#list('signal-emissions', [...latest.values()].map(value => `${value.sender} · ${seconds(value.tick)} · ${modeLabel(value.mode)} · wing ${value.wingEnvelope.toFixed(3)} · sine ${value.sine.toFixed(3)} · pulse ${value.pulse.toFixed(3)} (${value.pulseGate ? 'on' : 'off'}) · flash ${value.flash.toFixed(3)} · ${value.chemical} cue ${value.chemicalRate.toFixed(4)} a.u./s. ${retention.retained} emission samples retained; ${retention.dropped} evicted.`), 'No emitted signal samples observed.');
  }
  #links(records: readonly SignalExchange[]): void {
    const groups = new Map<string, SignalExchange[]>();
    for (const record of records) { const key = JSON.stringify([record.sender, record.recipient, record.channel]); const values = groups.get(key) ?? []; values.push(record); groups.set(key, values); }
    const links = [...groups.values()].slice(-12), nodeIds = [...new Set(links.flatMap(group => [group[0]!.sender ?? 'Shared field', group[0]!.recipient]))];
    this.#list('signal-links', links.map(group => `${group[0]!.sender ?? 'Shared field (emitter unknown)'} → ${group[0]!.recipient}: ${group[0]!.channel} · ${group.length} retained observations · ${modeLabel(group[0]!.mode)} · segment ${group[0]!.segment}`), 'No delivery links in this selection.');
    const svg = this.#element('signal-link-map'); svg.replaceChildren();
    const positions = new Map(nodeIds.map((id, index) => { const angle = 2 * Math.PI * index / Math.max(1, nodeIds.length) - Math.PI / 2; return [id, { x: 320 + Math.cos(angle) * 235, y: 105 + Math.sin(angle) * 70 }] as const; }));
    const make = (tag: string, attributes: Record<string, string>): Element => { const node = document.createElementNS(svg.namespaceURI, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };
    for (const group of links) {
      const record = group[0]!, a = positions.get(record.sender ?? 'Shared field')!, b = positions.get(record.recipient)!, dx = b.x - a.x, dy = b.y - a.y, length = Math.max(1, Math.hypot(dx, dy)), x = b.x - dx / length * 13, y = b.y - dy / length * 13;
      svg.append(make('line', { x1: String(a.x), y1: String(a.y), x2: String(x), y2: String(y), stroke: colors[record.channel], 'stroke-width': '1.5', ...(record.sender === null ? { 'stroke-dasharray': '4 4' } : {}) }));
      svg.append(make('path', { d: `M ${x - dx / length * 7 + dy / length * 4} ${y - dy / length * 7 - dx / length * 4} L ${x} ${y} L ${x - dx / length * 7 - dy / length * 4} ${y - dy / length * 7 + dx / length * 4}`, fill: 'none', stroke: colors[record.channel], 'stroke-width': '1.5' }));
    }
    for (const [id, position] of positions) { svg.append(make('circle', { cx: String(position.x), cy: String(position.y), r: '5', fill: '#e3e9e3' })); const text = make('text', { x: String(position.x), y: String(position.y + 22), fill: '#e3e9e3', 'text-anchor': 'middle', 'font-size': '12' }); text.textContent = id; svg.append(text); }
    svg.setAttribute('aria-label', links.length ? `${links.length} observed directional channel links; dashed arrows have unknown emitters. Details follow in text.` : 'No observed signal links');
  }
  #timeline(records: readonly SignalExchange[]): void {
    const { canvas, context } = this.#canvas('signal-timeline'), latest = records.slice(-256), first = latest[0], last = latest.at(-1);
    SIGNAL_CHANNELS.forEach((channel, index) => { const y = 23 + index * 31; context.fillStyle = colors[channel]; context.fillText(channel, 8, y + 4); context.strokeStyle = '#343c38'; context.beginPath(); context.moveTo(87, y); context.lineTo(625, y); context.stroke(); });
    if (!first || !last) { this.#element('signal-timeline-label').textContent = 'No observed exchanges in this selection.'; canvas.setAttribute('aria-label', 'Unavailable channel timeline'); return; }
    for (const record of latest) { const y = 23 + SIGNAL_CHANNELS.indexOf(record.channel) * 31, x = 90 + (record.tick - first.tick) / Math.max(1, last.tick - first.tick) * 530; context.fillStyle = colors[record.channel]; context.fillRect(x, y - 3 - Math.min(1, record.value) * 6, 3, 6 + Math.min(1, record.value) * 12); }
    context.fillStyle = '#a8b5ad'; context.fillText(seconds(first.tick), 88, 151); context.fillText(seconds(last.tick), 562, 151);
    const text = `${latest.length} actual exchanges · ${seconds(first.tick)}–${seconds(last.tick)} neural time · ${modeLabel(last.mode)} · segment ${last.segment}. Mark height shows normalized received strength.`;
    this.#element('signal-timeline-label').textContent = text; canvas.setAttribute('aria-label', text);
  }
  #spectrum(recipient: string): void {
    const spectrum = this.#study.envelopeSpectrum(recipient), { canvas, context } = this.#canvas('signal-spectrum');
    if (!spectrum) { this.#element('spectrum-label').textContent = `${recipient}: needs eight equally spaced actual samples. Variable sampling is unavailable.`; canvas.setAttribute('aria-label', 'Unavailable received wing activity spectrum'); return; }
    const peak = Math.max(...spectrum.power, 1e-20), width = 610 / spectrum.power.length;
    context.fillStyle = '#b6d99c'; spectrum.power.forEach((power, index) => { const height = power / peak * 82; context.fillRect(15 + index * width, 100 - height, Math.max(1, width - 2), height); });
    context.fillStyle = '#a8b5ad'; context.fillText('0 Hz', 15, 116); context.fillText(`${spectrum.frequenciesHz.at(-1)!.toFixed(1)} Hz`, 565, 116);
    const text = `${recipient} · ${spectrum.sampleCount} actual samples · ${spectrum.intervalMs.toFixed(1)} ms spacing · ticks ${spectrum.firstTick}–${spectrum.lastTick}. Neural-time envelope spectrum.`;
    this.#element('spectrum-label').textContent = text; canvas.setAttribute('aria-label', text);
  }
  #spectrogram(recipient: string): void {
    const spectrum = this.#study.envelopeSpectrogram(recipient), { canvas, context } = this.#canvas('signal-spectrogram');
    if (!spectrum.frames.length) { const text = `${recipient}: needs sixteen equally spaced actual samples per window; ${spectrum.omittedWindows} irregular windows omitted.`; this.#element('spectrogram-label').textContent = text; canvas.setAttribute('aria-label', text); return; }
    const first = spectrum.frames[0]!, last = spectrum.frames.at(-1)!, start = first.firstTick, end = last.lastTick, maxHz = Math.max(...spectrum.frames.map(frame => frame.frequenciesHz.at(-1)!));
    for (const frame of spectrum.frames) {
      const peak = Math.max(...frame.power, 1e-20), x = 65 + (frame.firstTick - start) / Math.max(1, end - start) * 560, width = (frame.lastTick - frame.firstTick) / Math.max(1, end - start) * 560;
      frame.power.forEach((power, index) => { const strength = Math.sqrt(power / peak), y = 142 - frame.frequenciesHz[index]! / Math.max(1, maxHz) * 125; context.fillStyle = `rgb(${17 + Math.round(165 * strength)} ${26 + Math.round(191 * strength)} ${20 + Math.round(136 * strength)})`; context.fillRect(x, y - 125 / frame.power.length, Math.max(1, width), Math.max(1, 125 / frame.power.length + 1)); });
    }
    context.fillStyle = '#a8b5ad'; context.fillText(`${maxHz.toFixed(1)} Hz`, 4, 15); context.fillText('0 Hz', 27, 143); context.fillText(seconds(start), 65, 163); context.fillText(seconds(end), 561, 163);
    const text = `${recipient} · ${spectrum.frames.length} actual ${spectrum.windowSamples}-sample windows · ${spectrum.omittedWindows} irregular windows omitted · ticks ${start}–${end}. Envelope power, relative scale per window.`;
    this.#element('spectrogram-label').textContent = text; canvas.setAttribute('aria-label', text);
  }
  #patterns(recipient: string): void {
    const samples = this.#study.samples(recipient), last = samples.at(-1), patterns = clusterPatterns(samples, recipient, this.#value('signal-channel') as Signal['channel'] | 'all');
    this.#element('pattern-scope').textContent = `${recipient} · ${samples.length}/256 retained actual samples${last ? ` · ${modeLabel(last.mode)} · segment ${last.segment}` : ''}. Channel filter controls the clustering dimensions. Resets and mode changes clear analytical history.`;
    this.#list('signal-patterns', patterns.slice(0, 8).map(pattern => `${pattern.description}: ${pattern.samples}/${samples.length} samples (${pct(pattern.fraction)}; ${pct(pattern.fractionWilson95[0])}–${pct(pattern.fractionWilson95[1])} descriptive 95%). Wing motor >${COMMUNICATION_RESPONSE_THRESHOLDS.wingMotor}: ${pattern.wingResponses.active}/${pattern.wingResponses.trials}; reproductive motor >${COMMUNICATION_RESPONSE_THRESHOLDS.reproductiveMotor}: ${pattern.reproductiveResponses.active}/${pattern.reproductiveResponses.trials}.`), 'No actual samples available. Run to collect an observed pattern vocabulary.');
  }
  #hypothesis(): void {
    const enabled = this.#element<HTMLInputElement>('hypothesis-enabled').checked; this.#element('hypothesis-fields').hidden = !enabled;
    if (!enabled) return;
    const field = this.#element<HTMLInputElement>('hypothesis-threshold'), output = this.#element('hypothesis-result');
    if (!field.validity.valid) { output.textContent = 'Enter a finite threshold from 0 to 1000 in steps of 0.01.'; return; }
    const result = evaluateHypothesis(this.#study.samples(), this.#spec()), show = (group: typeof result.exposed): string => group.rate === null ? 'no matched samples' : `${group.active}/${group.trials} active (${pct(group.rate)}; ${pct(group.wilson95![0])}–${pct(group.wilson95![1])} descriptive 95%)`;
    output.textContent = `${result.spec.recipient} · above threshold: ${show(result.exposed)}; at/below threshold: ${show(result.unexposed)}. ${result.rateDifference === null ? 'Both exposure groups are required for a comparison.' : `Rate difference ${pct(result.rateDifference)}; descriptive subtraction bounds ${pct(result.differenceBounds![0])}–${pct(result.differenceBounds![1])}.`} ${result.observedLagTicks ? `Actual neural lag ${result.observedLagTicks[0]}–${result.observedLagTicks[1]} ms.` : 'No matched lagged responses yet.'} ${result.mode ? `${modeLabel(result.mode)} · segment ${result.segment}.` : ''} No causal or semantic conclusion.`;
  }
  #download(content: string, type: string, extension: string): void {
    const url = URL.createObjectURL(new Blob([content], { type })), anchor = document.createElement('a'); anchor.href = url; anchor.download = `brainfly-study-${this.#options.seed()}.${extension}`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); this.#options.announce('Study observations downloaded. They cannot restore live learned state.');
  }
}
