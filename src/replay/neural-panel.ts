import type { NeuralRecordingStatus } from './neural-recording.ts';

export const NEURAL_RECORDING_MARKUP = `<section id="neural-recording-panel" class="neural-panel" aria-labelledby="neural-recording-title">
<div class="section-line"><h2 id="neural-recording-title">Full neural study</h2><span>Selected fly · RAM only</span></div>
<p class="help">Record every neuron’s membrane and synaptic state, exact spike indices at every tick, and complete changes from installed baseline weights. This study is separate from scene replay and cannot restore a live brain.</p>
<div class="training-fields"><div><label for="neural-recording-cadence">Full-state snapshot interval</label><select id="neural-recording-cadence"><option value="100">100 neural ms</option><option value="10">10 neural ms</option><option value="1">Every neural ms</option></select></div><div><label for="neural-recording-budget">Capture payload limit</label><select id="neural-recording-budget"><option value="67108864">64 MiB</option><option value="134217728">128 MiB</option></select></div></div>
<div class="training-actions"><button id="start-neural-recording">Start neural capture</button><button id="stop-neural-recording">Stop neural capture</button><button id="export-neural-json">Neural JSON</button><button id="export-neural-csv">Neural CSV</button></div>
<label for="neural-export-source">Study to export</label><select id="neural-export-source"><option value="live">Selected live brain’s study</option></select>
<button id="discard-neural-archive">Discard chosen archive</button><p id="neural-archive-summary" class="help">No prior brain segments archived.</p>
<p id="neural-recording-status" class="help" role="status" aria-live="polite">No neural study captured.</p>
<p class="help">All neurons are included at each declared snapshot; intermediate membrane states are not invented. Every neural tick has exact spikes, including empty ticks. Weight snapshots follow reinforcement, reset and stop. Captures stop visibly before an event exceeds the payload limit. Full SCIENTIFIC at every-ms cadence can fill 64 MiB in about 8 neural ms. Worker copies and export text use additional memory. Mode replacement archives the previous study below; export before starting a replacement study. Reload discards all studies.</p>
<p id="neural-recording-error" class="training-error" role="alert" hidden></p></section>`;

export function renderNeuralRecordingPanel(root: HTMLElement, input: Readonly<{
  flyId: string; status: NeuralRecordingStatus | null; busy: boolean; playback: boolean; archived?: boolean; error?: string | null;
}>): void {
  const status = input.status, locked = input.busy || input.playback;
  const button = (id: string, disabled: boolean) => { root.querySelector<HTMLButtonElement>(`#${id}`)!.disabled = disabled; };
  button('start-neural-recording', locked || !!status?.active);
  button('stop-neural-recording', locked || !status?.active);
  for (const id of ['export-neural-json', 'export-neural-csv']) button(id, input.busy || !status || status.active || !status.events);
  for (const id of ['neural-recording-cadence', 'neural-recording-budget']) root.querySelector<HTMLSelectElement>(`#${id}`)!.disabled = locked || !!status?.active;
  const text = !status ? `${input.flyId}: no neural study captured.` : `${input.flyId}${input.archived ? ' · prior brain segment' : ''}: ${status.active ? 'capturing' : status.truncated ? 'stopped at payload limit' : 'stopped'} · ${status.snapshots.toLocaleString()} complete all-neuron snapshots · ${status.exactSpikeTicks.toLocaleString()} exact spike ticks / ${status.spikeEvents.toLocaleString()} spikes · ${status.weightSnapshots} weight snapshots · ${(status.estimatedPayloadBytes / 1048576).toFixed(1)} / ${(status.maxBytes / 1048576).toFixed(0)} MiB · ticks ${status.firstTick ?? 'none'}–${status.lastCompleteTick ?? 'none'}. ${status.reason ?? ''}`;
  const node = root.querySelector('#neural-recording-status')!; if (node.textContent !== text) node.textContent = text;
  const error = root.querySelector<HTMLElement>('#neural-recording-error')!; error.hidden = !input.error; error.textContent = input.error ?? '';
}
