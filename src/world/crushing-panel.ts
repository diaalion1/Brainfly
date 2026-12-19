import { BODY_PARTS } from './physics.ts';
import type { BodyPart, BodyState, CrushAxis, ObjectState } from './physics.ts';

export const CRUSHING_CONTROLS_MARKUP = `<section aria-labelledby="crushing-title"><h2 id="crushing-title">Crushing &amp; damage</h2>
<label for="damage-part">Selected fly part</label><select id="damage-part">${BODY_PARTS.map(part => `<option value="${part}">${part}</option>`).join('')}</select>
<label for="crush-force">Crush force <output id="crush-force-value" for="crush-force">0.100 mN</output></label><input id="crush-force" type="range" min="0.01" max="0.1" step="0.01" value="0.1">
<button id="crush" class="full">Crush selected fly part</button><p id="crush-fly-status" class="help" role="status" aria-live="polite"></p>
<label for="crush-object">World object</label><select id="crush-object"><option value="">No objects placed</option></select>
<label for="crush-axis">Compression axis</label><select id="crush-axis"><option value="y">Vertical (Y)</option><option value="x">Length (X)</option><option value="z">Width (Z)</option></select>
<button id="crush-object-apply" class="full" disabled>Crush selected object</button><p id="crush-object-status" class="help" role="status" aria-live="polite"></p>
<details><summary>Damage assumptions</summary><p class="help">Damage deforms the procedural body. Antennae lose sensory input; legs lose traction and pooled tactile/vibration input; wings lose lift and emitted song/airflow. Injury remains a separate noxious input. All behavior still uses sensory → neurons → actual motors. At 0.1 mN a part loses all function. Objects compress by up to 90%, changing both mesh and physical collider. Fly collisions use a reduced support envelope, not individually articulated appendages. These are engineering damage proxies, not measured tissue or fracture mechanics. Neural Reset Memory leaves physical injuries in place; reload creates a fresh world.</p></details></section>`;

export type CrushingActions = Readonly<{ fly: (part: BodyPart, forceN: number) => void; object: (id: string, forceN: number, axis: CrushAxis) => void }>;

export class CrushingPanel {
  #root: ParentNode;
  #objectsKey = '';
  #objects: readonly ObjectState[] = [];
  #disabled = false;
  constructor(root: ParentNode, actions: CrushingActions) {
    this.#root = root;
    this.#get('crush-force').addEventListener('input', () => { this.#get('crush-force-value').textContent = `${Number(this.#get<HTMLInputElement>('crush-force').value).toFixed(3)} mN`; });
    this.#get('crush').addEventListener('click', () => actions.fly(this.#get<HTMLSelectElement>('damage-part').value as BodyPart, this.#force()));
    this.#get('crush-object-apply').addEventListener('click', () => { const id = this.#get<HTMLSelectElement>('crush-object').value; if (id) actions.object(id, this.#force(), this.#get<HTMLSelectElement>('crush-axis').value as CrushAxis); });
    this.#get('crush-object').addEventListener('change', () => this.#renderObject());
  }
  render(body: BodyState, objects: readonly ObjectState[], disabledReason?: string | null): void {
    this.#disabled = !!disabledReason; this.#objects = objects;
    const key = JSON.stringify(objects.map(object => [object.id, object.halfExtents, object.crush]));
    if (key !== this.#objectsKey) {
      const select = this.#get<HTMLSelectElement>('crush-object'), previous = select.value; select.replaceChildren();
      for (const object of objects) { const option = document.createElement('option'); option.value = object.id; option.textContent = object.id; select.append(option); }
      if (!objects.length) { const option = document.createElement('option'); option.value = ''; option.textContent = 'No objects placed'; select.append(option); }
      if (objects.some(object => object.id === previous)) select.value = previous;
      this.#objectsKey = key;
    }
    for (const id of ['damage-part', 'crush-force', 'crush', 'crush-object', 'crush-axis']) this.#get<HTMLInputElement>(id).disabled = this.#disabled;
    const injured = Object.entries(body.damage).filter(([, damage]) => damage > 0).map(([part, damage]) => `${part} ${(100 * damage).toFixed(0)}%`);
    this.#get('crush-fly-status').textContent = disabledReason ?? `${body.fly.id}: ${injured.length ? injured.join(' · ') : 'no structural damage'}.`;
    this.#renderObject();
  }
  #renderObject(): void {
    const object = this.#objects.find(candidate => candidate.id === this.#get<HTMLSelectElement>('crush-object').value);
    this.#get<HTMLButtonElement>('crush-object-apply').disabled = this.#disabled || !object;
    this.#get('crush-object-status').textContent = object ? `${object.id}: ${(object.halfExtents.x * 2000).toFixed(2)} × ${(object.halfExtents.y * 2000).toFixed(2)} × ${(object.halfExtents.z * 2000).toFixed(2)} mm · physical mesh/collider extents.` : 'Place a barrier, water or predator to crush it.';
  }
  #force(): number { return Number(this.#get<HTMLInputElement>('crush-force').value) / 1000; }
  #get<T extends HTMLElement = HTMLElement>(id: string): T { const element = this.#root.querySelector<T>(`#${id}`); if (!element) throw new Error(`Missing crushing control ${id}`); return element; }
}
