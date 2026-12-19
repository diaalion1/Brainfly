import type { StatePlayer, StateRecording } from './recording.ts';
import { inspectRecordedNeuron } from './integrated-neural.ts';
import type { NeuralReplayMetadata, NeuralReplaySnapshot } from './integrated-neural.ts';

export const REPLAY_MARKUP = `<section id="replay-panel" class="neural-panel replay-panel" aria-labelledby="replay-title">
<div class="section-line"><h2 id="replay-title">Record &amp; replay</h2><span id="replay-state" role="status" aria-live="polite">No recording</span></div>
<p class="help">Capture complete all-brain observations alongside acknowledged scene states and exact spike ticks in this tab’s RAM. Playback reads stored states, one recorded frame at a time.</p>
<div class="replay-capture-actions" role="group" aria-label="Recording controls"><button id="record-session">Record session</button><button id="stop-recording">Stop capture</button><button id="open-replay">Open replay</button><button id="export-recording">Export JSON</button><button id="export-recording-csv">Export scene CSV</button><button id="export-recording-video">Export WebM video</button><button id="cancel-recording-video">Cancel video export</button></div>
<p class="help" id="replay-export-status" role="status" aria-live="polite">Video uses stored scene frames only: up to 3,600 frames, 60 seconds at the requested rate and 128 MiB. Browser codec timing may vary. Scene CSV includes all stored channels, inputs and exact spikes as keyframes/deltas.</p>
<p class="help" id="record-summary">No recording. Start capture, then Run the live simulation.</p>
<label class="replay-import" for="import-recording">Open a saved recording <span>Read-only JSON · maximum 256 MiB</span><input id="import-recording" type="file" accept=".json,application/json" aria-describedby="replay-import-note"></label>
<p class="help" id="replay-import-note">A valid file replaces the current player. Invalid files leave the previous player intact. Imported history never becomes live learned state.</p>
<div class="replay-transport" role="group" aria-label="Playback controls"><button id="play-replay" class="primary">Play</button><button id="pause-replay">Pause</button><button id="replay-first">First frame</button><button id="replay-back">Back 1 frame</button><button id="step-replay">Step 1 frame</button></div>
<div class="replay-seek"><label for="replay-scrub">Recorded frame <output id="replay-position" for="replay-scrub">No frames</output></label><input id="replay-scrub" type="range" min="0" max="0" value="0" step="1" aria-describedby="replay-seek-note"><p class="help" id="replay-seek-note">Open a recording to inspect its exact stored frames.</p></div>
<div class="replay-options"><div><label for="playback-fps">Requested playback rate</label><select id="playback-fps"><option value="60" selected>60 fps</option><option value="30">30 fps</option><option value="15">15 fps · slow motion</option><option value="1">1 fps · slow motion</option></select></div><button id="verify-replay">Verify stored states</button><button id="exit-replay">Return to live</button></div>
<dl class="replay-rates" aria-label="Playback and original capture measurements"><div><dt>Requested playback</dt><dd id="replay-requested-rate">60 fps</dd></div><div><dt>Recorded frames advanced</dt><dd id="replay-achieved-rate">No playback interval</dd></div><div><dt>Scene draws</dt><dd id="replay-display-rate">No playback interval</dd></div><div><dt>Original capture</dt><dd id="replay-capture-rate">No capture interval</dd></div></dl>
<p class="help replay-provenance" id="replay-status">Playback closed. Live simulation remains available.</p>
<p class="help" id="replay-spikes">No recorded neural samples selected.</p>
<div class="training-fields"><div><label for="replay-neural-fly">Recorded brain</label><select id="replay-neural-fly" disabled></select></div><div><label for="replay-neuron-index">Neuron index</label><input id="replay-neuron-index" type="number" min="0" max="0" step="1" value="0" disabled></div></div>
<p class="help" id="replay-neural-inspection" aria-live="polite">Open an integrated recording to inspect stored neurons.</p>
<p class="help" id="replay-verification" role="status" aria-live="polite">Stored-state verification has not run.</p>
<p class="replay-error" id="replay-error" role="alert" hidden></p>
<details><summary>Recording scope and limits</summary><p class="help">This format stores body poses, joints, damage and motor readouts; scene objects; scent parcels, sources and palette; cue markers; retained courtship, communication and lineage observations; mode segments, inputs and exact captured spike indices. Spikes after the last successful draw remain in a separate tail. Capture stops visibly before the selected RAM payload cap is exceeded.</p><p class="help">Integrated frames include every live brain’s actual all-neuron membrane and synaptic values, refractory deadlines, last-spike ticks, counts, rates, held currents, input schedules, delayed spike ring, perturbations, modulators, reproduction, parameters and complete sparse working-weight differences from installed baseline. Each brain declares its own local tick. Full snapshots occur at acknowledged stored-frame cadence; states between snapshots are not invented. The separate Full neural study offers finer neural-only cadence. Exact repeated numeric words use lossless run encoding when smaller; all IEEE bits and neuron IDs are preserved. Quiet states compress well; varied full SCIENTIFIC snapshots can consume tens of MiB and fill the cap after a few frames. Payload limits exclude temporary worker/export copies. Playback inspects stored bytes and never imports neural history into live learned state. WebM exports scene imagery; its browser encoder does not certify exact frame timing. JSON and CSV preserve recorded neural bytes. Verify checks stored reconstruction and corruption checksums; it does not establish recording authenticity.</p><p class="help">Requested and measured rates are separate. A delayed draw advances at most one stored frame; no states are silently skipped, interpolated or invented. Repeated display draws create no additional neural samples. Return to live resumes the existing live scene in its paused state. Older scene-only recordings remain readable and are labeled as lacking integrated neural observations.</p></details>
</section>`;

export type ReplayPanelState = Readonly<{
  capture: Readonly<{ active: boolean; frames: number; estimatedBytes: number; truncated: boolean; maxBytes?: number; reason?: string | null }>;
  recording: StateRecording | null; player: StatePlayer | null;
  achievedPlaybackFPS?: number | null; displayFPS?: number | null; requestedFPS?: number;
  loading?: boolean; busy?: boolean; blockedReason?: string | null; sceneAvailable?: boolean;
  videoExporting?: boolean; exportStatus?: string | null;
  error?: string | null; verification?: Readonly<{ passed: boolean; difference: string | null }> | null;
}>;

export type ReplayControls = Readonly<{
  record: boolean; stop: boolean; open: boolean; export: boolean; exportCSV: boolean; exportVideo: boolean; cancelVideo: boolean; import: boolean;
  play: boolean; pause: boolean; first: boolean; back: boolean; step: boolean; seek: boolean; rate: boolean; verify: boolean; exit: boolean;
}>;

/** Read-only control decisions; importing a replacement does not mutate a live brain. */
export function replayControls(state: ReplayPanelState): ReplayControls {
  const player = state.player, available = player?.recording.frameCount ?? state.recording?.frameCount ?? state.capture.frames;
  const ready = !state.loading && !state.busy && !state.videoExporting, liveReady = ready && !state.blockedReason;
  const activePlayer = ready && !!player && player.recording.frameCount > 0;
  const last = (player?.recording.frameCount ?? 0) - 1;
  return Object.freeze({
    record: liveReady && state.sceneAvailable !== false && !state.capture.active && !player,
    stop: state.capture.active && !state.loading,
    open: ready && !state.capture.active && !player && available > 0,
    export: ready && !state.capture.active && available > 0,
    exportCSV: ready && !state.capture.active && available > 0,
    exportVideo: ready && !state.capture.active && available > 0 && state.sceneAvailable !== false,
    cancelVideo: !!state.videoExporting,
    import: ready && !state.capture.active,
    play: activePlayer && !player!.playing && player!.recording.frameCount > 1,
    pause: activePlayer && player!.playing,
    first: activePlayer && player!.index > 0,
    back: activePlayer && player!.index > 0,
    step: activePlayer && player!.index < last,
    seek: activePlayer && player!.recording.frameCount > 1,
    rate: ready && !state.capture.active,
    verify: ready && !state.capture.active && available > 0,
    exit: ready && !!player
  });
}

const rate = (value: number): string => `${value.toFixed(1)} fps`;
const seconds = (value: number): string => `${(value / 1000).toFixed(3)} s`;

export class ReplayPanel {
  readonly #root: HTMLElement;
  #lastPlayer: StatePlayer | null = null; #lastIndex = -1; #spikeText = '';
  #lastRender: ReplayPanelState | null = null; #neuralKey = ''; #neuralText = '';
  constructor(root: HTMLElement) {
    this.#root = root;
    for (const id of ['replay-neural-fly', 'replay-neuron-index']) this.#element(id).addEventListener('change', () => { this.#neuralKey = ''; if (this.#lastRender) this.render(this.#lastRender); });
  }
  #element<T extends HTMLElement = HTMLElement>(id: string): T { return this.#root.querySelector<T>(`#${id}`)!; }
  #text(id: string, value: string): void { const node = this.#element(id); if (node.textContent !== value) node.textContent = value; }
  render(state: ReplayPanelState): void {
    this.#lastRender = state;
    const player = state.player, source = player?.recording ?? state.recording;
    const frame = player?.frame(), controls = replayControls(state), requested = player?.fps ?? state.requestedFPS ?? Number(this.#element<HTMLSelectElement>('playback-fps').value);
    const ids: Record<keyof ReplayControls, string> = { record: 'record-session', stop: 'stop-recording', open: 'open-replay', export: 'export-recording', exportCSV: 'export-recording-csv', exportVideo: 'export-recording-video', cancelVideo: 'cancel-recording-video', import: 'import-recording',
      play: 'play-replay', pause: 'pause-replay', first: 'replay-first', back: 'replay-back', step: 'step-replay', seek: 'replay-scrub', rate: 'playback-fps', verify: 'verify-replay', exit: 'exit-replay' };
    for (const [name, id] of Object.entries(ids)) this.#element<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(id).disabled = !controls[name as keyof ReplayControls];
    this.#root.setAttribute('aria-busy', String(!!state.loading || !!state.videoExporting));
    if (state.exportStatus) this.#text('replay-export-status', state.exportStatus);
    const status = state.videoExporting ? 'Exporting stored scene video…' : state.loading ? 'Loading recording…' : state.capture.active ? 'Capturing live scene' : player?.playing ? 'Playing stored frames' : player?.ended ? 'End of recording' : player ? 'Playback paused' : state.capture.truncated ? 'Capture stopped · RAM cap' : (source?.frameCount ?? state.capture.frames) ? 'Recording ready' : 'No recording';
    this.#text('replay-state', status);
    this.#text('play-replay', player?.ended ? 'Play again' : 'Play');
    const frames = source?.frameCount ?? state.capture.frames;
    const stopped = source?.stopReason ?? state.capture.reason;
    this.#text('record-summary', state.capture.active ? `Capturing · ${state.capture.frames.toLocaleString()} actual scene frames · ${(state.capture.estimatedBytes / 1048576).toFixed(1)} MiB / ${((state.capture.maxBytes ?? 33554432) / 1048576).toFixed(0)} MiB. Run the live simulation to capture its progression.` : frames ? `${frames.toLocaleString()} stored frames${source ? ` · ${seconds(source.durationMs)} original draw span` : ''}${source?.truncated || state.capture.truncated && !source ? ' · truncated at the RAM cap' : ''}. ${stopped ?? (player ? 'Player is isolated from the paused live session.' : 'Open replay or export this recording.')}` : stopped ?? state.blockedReason ?? (state.sceneAvailable === false ? 'Recording needs an available scene renderer. Resolve the viewport error, then retry.' : 'No recording. Start capture, then Run the live simulation.'));
    this.#text('replay-requested-rate', `${requested} fps`);
    this.#text('replay-achieved-rate', player && state.achievedPlaybackFPS != null ? rate(state.achievedPlaybackFPS) : 'No playback interval');
    this.#text('replay-display-rate', player && state.displayFPS != null ? rate(state.displayFPS) : 'No playback interval');
    this.#text('replay-capture-rate', source && source.frameCount > 1 ? rate(source.captureRenderFPS) : 'No capture interval');
    if (player) this.#element<HTMLSelectElement>('playback-fps').value = String(player.fps);
    const scrub = this.#element<HTMLInputElement>('replay-scrub'); scrub.max = String(Math.max(0, (player?.recording.frameCount ?? 1) - 1)); scrub.value = String(player?.index ?? 0);
    if (player && frame) {
      const text = `Frame ${player.index + 1} of ${player.recording.frameCount}`;
      this.#text('replay-position', text); scrub.setAttribute('aria-valuetext', `${text}; original capture ${seconds(frame.wallMs)}; neural time ${seconds(frame.tick)}`);
      this.#text('replay-seek-note', `Original capture time ${seconds(frame.wallMs)} · neural time ${seconds(frame.tick)}. Seeking pauses at an exact stored frame.`);
      this.#text('replay-status', `${player.label()} · ${player.playing ? 'playing' : player.ended ? 'ended' : 'paused'}.`);
      if (this.#lastPlayer !== player || this.#lastIndex !== player.index) {
        const spikes = frame.spikes, events = spikes.reduce((sum, tick) => sum + Object.values(tick.flies).reduce((count, indices) => count + indices.length, 0), 0);
        this.#spikeText = `${spikes.length.toLocaleString()} recorded neural ticks in this frame · ${events.toLocaleString()} actual spike events. ${player.ended && source!.tailSpikes.length ? `${source!.tailSpikes.length.toLocaleString()} later neural ticks remain in the exported spike tail; they create no additional scene frames. ` : ''}Live simulation paused.`;
        this.#lastPlayer = player; this.#lastIndex = player.index;
      }
      this.#text('replay-spikes', this.#spikeText);
    } else {
      this.#lastPlayer = null; this.#lastIndex = -1;
      this.#text('replay-position', 'No player open'); scrub.setAttribute('aria-valuetext', 'No player open');
      this.#text('replay-seek-note', 'Open a recording to inspect its exact stored frames.');
      this.#text('replay-status', source ? `Playback at ${requested} fps requested — recorded at ${source.captureRenderFPS.toFixed(1)} fps on ${source.capturedAt} — seed ${source.seed} — mode ${source.frames[0]?.mode ?? 'empty recording'} · player closed.` : 'Playback closed. Live simulation remains available.');
      this.#text('replay-spikes', 'No recorded neural samples selected.');
    }
    this.#renderNeural(player);
    this.#text('replay-verification', state.verification ? state.verification.passed ? 'Stored format, state reconstruction and corruption checksums verified. No physics resimulation; recording authenticity is not established.' : `Verification failed: ${state.verification.difference ?? 'unknown stored-state difference'}.` : 'Stored-state verification has not run.');
    const error = this.#element('replay-error'); error.hidden = !state.error; this.#text('replay-error', state.error ?? '');
  }
  #renderNeural(player: StatePlayer | null): void {
    const captured = player?.view(), metadata = captured?.neuralMetadata as Record<string, NeuralReplayMetadata> | undefined;
    const neural = captured?.neural as { brains: Record<string, NeuralReplaySnapshot> } | undefined;
    const select = this.#element<HTMLSelectElement>('replay-neural-fly'), input = this.#element<HTMLInputElement>('replay-neuron-index');
    const ids = metadata && neural ? Object.keys(neural.brains) : [], optionKey = ids.join('\u0000');
    if (select.dataset.options !== optionKey) {
      const selected = select.value; select.replaceChildren(...ids.map(id => { const option = document.createElement('option'); option.value = id; option.textContent = id; return option; }));
      if (ids.includes(selected)) select.value = selected; select.dataset.options = optionKey;
    }
    select.disabled = input.disabled = !ids.length;
    if (!player || !captured || !metadata || !neural || !ids.length) { this.#neuralKey = ''; this.#text('replay-neural-inspection', player ? 'This older scene-only recording has no integrated all-brain state. Exact captured spikes remain available.' : 'Open an integrated recording to inspect stored neurons.'); return; }
    const flyId = select.value || ids[0]!, count = metadata[flyId]!.neuronCount;
    input.max = String(count - 1); const index = Math.max(0, Math.min(count - 1, Math.floor(Number(input.value) || 0))); input.value = String(index);
    const key = `${player.recording.capturedAt}|${player.index}|${flyId}|${index}`;
    if (this.#neuralKey !== key) {
      try {
        const cell = inspectRecordedNeuron(captured, flyId, index), brain = neural.brains[flyId]!;
        this.#neuralText = `${flyId} · ${count.toLocaleString()} stored neurons · local tick ${cell.tick} (${(cell.tick * cell.tickMs).toFixed(2)} neural ms) · neuron ${index}: ${cell.id}. Membrane ${cell.membraneMV.toFixed(3)} mV · synaptic ${cell.synapticMV.toFixed(3)} mV · rate ${cell.firingRateHz.toFixed(2)} Hz · cumulative spikes ${cell.spikeCount} · last spike ${cell.lastSpikeTick ?? 'never'} · ${cell.spikedAtSnapshot ? 'spiked at snapshot' : 'no spike at snapshot'} · refractory until ${cell.refractoryUntilMs.toFixed(2)} ms · input ${cell.externalCurrentNA.toFixed(3)} nA. Complete changed weights: ${brain.weights.changedSynapses.toLocaleString()}. Motors: ${Object.entries(cell.motors).map(([name, value]) => `${name} ${value.toFixed(3)}`).join(', ')}. Stored observation only; no live brain is stepped.`;
      } catch (error) { this.#neuralText = `Stored neural inspection unavailable: ${String(error)}`; }
      this.#neuralKey = key;
    }
    this.#text('replay-neural-inspection', this.#neuralText);
  }
}
