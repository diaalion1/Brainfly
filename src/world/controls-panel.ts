import type { InternalState } from '../mapping/internal-state.ts';
import type { WorldExtra, WorldExtraKind } from './controls.ts';

export const WORLD_CONTROLS_MARKUP = `<section id="world-controls" aria-labelledby="world-controls-title">
<h2 id="world-controls-title">Water, predators &amp; internal state</h2>
<div class="button-row"><button id="water-place">Place water</button><button id="predator-place">Place predator</button></div>
<p class="help">Choose an object, then click the arena floor. Water supplies a physical contact surface and moisture input. The predator is a stationary physical threat proxy; its visible size and occlusion enter aversive receptors.</p>
<label for="extra-object">Placed water and predators</label><select id="extra-object"><option value="">No objects placed</option></select><button id="extra-remove" class="full" disabled>Remove selected object</button>
<p id="world-extra-observation" class="help">Run or step to observe water contact and visible threat.</p>
<label for="internal-hunger">Hunger <output id="internal-hunger-value" for="internal-hunger">0.00</output></label><input id="internal-hunger" type="range" min="0" max="1" step="0.05" value="0">
<label for="internal-stress">Stress <output id="internal-stress-value" for="internal-stress">0.00</output></label><input id="internal-stress" type="range" min="0" max="1" step="0.05" value="0">
<button id="internal-apply" class="full">Apply to selected fly</button>
<p id="internal-status" class="help" role="status" aria-live="polite">Hunger and stress are zero for this fly.</p>
<details><summary>Environmental and state assumptions</summary><p class="help">Water contact uses an explicit hygrosensory proxy and adds no sugar or reward. It measures exposure, not drinking or hydration. The predator uses existing aversive afferents as a crossmodal visual proxy; native looming circuitry and successful escape are unvalidated.</p><p class="help">Hunger increases existing food-odor and sugar receptor input by up to 2×. Stress adds tonic aversive afferent input. These imposed RAM states affect neurons only; movement still requires actual motor spikes. Isolated training excludes these inputs. Neural reset clears both controls.</p></details>
</section>`;

export type WorldControlsPanelState = Readonly<{ flyId: string; internal: InternalState; entries: readonly WorldExtra[]; waterContact?: number; predatorThreat?: Readonly<{ left: number; right: number }>; busy?: boolean; disabledReason?: string | null }>;
export type WorldControlsActions = Readonly<{ place: (kind: WorldExtraKind) => void; remove: (id: string) => void; apply: (state: InternalState) => void }>;

/** Uses the incumbent native controls and flat section layout. */
export class WorldControlsPanel {
  #root: ParentNode;
  #selectionKey = '';
  #entriesKey = '';
  constructor(root: ParentNode, actions: WorldControlsActions) {
    this.#root = root;
    this.#get('water-place').addEventListener('click', () => actions.place('water'));
    this.#get('predator-place').addEventListener('click', () => actions.place('predator'));
    this.#get('extra-remove').addEventListener('click', () => { const id = this.#get<HTMLSelectElement>('extra-object').value; if (id) actions.remove(id); });
    this.#get('extra-object').addEventListener('change', () => { this.#get<HTMLButtonElement>('extra-remove').disabled = !this.#get<HTMLSelectElement>('extra-object').value || this.#get<HTMLButtonElement>('internal-apply').disabled; });
    for (const field of ['hunger', 'stress']) this.#get(`internal-${field}`).addEventListener('input', () => { this.#get(`internal-${field}-value`).textContent = Number(this.#get<HTMLInputElement>(`internal-${field}`).value).toFixed(2); });
    this.#get('internal-apply').addEventListener('click', () => actions.apply({ hunger: Number(this.#get<HTMLInputElement>('internal-hunger').value), stress: Number(this.#get<HTMLInputElement>('internal-stress').value) }));
  }
  render(state: WorldControlsPanelState): void {
    const key = JSON.stringify([state.flyId, state.internal]);
    if (key !== this.#selectionKey) {
      for (const field of ['hunger', 'stress'] as const) { this.#get<HTMLInputElement>(`internal-${field}`).value = String(state.internal[field]); this.#get(`internal-${field}-value`).textContent = state.internal[field].toFixed(2); }
      this.#selectionKey = key;
    }
    const entriesKey = JSON.stringify(state.entries.map(entry => [entry.id, entry.kind]));
    if (entriesKey !== this.#entriesKey) {
      const select = this.#get<HTMLSelectElement>('extra-object'), previous = select.value; select.replaceChildren();
      for (const entry of state.entries) { const option = document.createElement('option'); option.value = entry.id; option.textContent = `${entry.kind === 'water' ? 'Water' : 'Predator'} · ${entry.id}`; select.append(option); }
      if (!state.entries.length) { const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'No objects placed'; select.append(empty); }
      if (state.entries.some(entry => entry.id === previous)) select.value = previous;
      this.#entriesKey = entriesKey;
    }
    const disabled = !!state.busy || !!state.disabledReason;
    for (const id of ['water-place', 'predator-place', 'internal-apply', 'internal-hunger', 'internal-stress']) this.#get<HTMLInputElement>(id).disabled = disabled;
    this.#get<HTMLButtonElement>('extra-remove').disabled = disabled || !state.entries.length;
    this.#get('internal-status').textContent = state.disabledReason ?? `${state.flyId}: hunger ${state.internal.hunger.toFixed(2)} · stress ${state.internal.stress.toFixed(2)} · imposed sensory-input proxies.`;
    const threat = state.predatorThreat;
    this.#get('world-extra-observation').textContent = state.waterContact === undefined ? 'Run or step to observe water contact and visible threat.' : `Last physical observation: water contact ${state.waterContact.toFixed(3)} · predator threat ${threat ? `${threat.left.toFixed(3)}/${threat.right.toFixed(3)}` : '0.000/0.000'}.`;
  }
  #get<T extends HTMLElement = HTMLElement>(id: string): T { const element = this.#root.querySelector<T>(`#${id}`); if (!element) throw new Error(`Missing world control ${id}`); return element; }
}
