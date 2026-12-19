export type ObservedRaster = Readonly<{
  events: readonly Readonly<{ tick: number; index: number }>[];
  trackedCount: number;
}>;

/** Hit-test only published spike observations from the exact selected owner. */
export class ObservedRasterSelection<T> {
  #view: { owner: T; events: readonly Readonly<{ tick: number; index: number }>[]; trackedCount: number; start: number } | null = null;

  /** The displayed raster uses a fixed 1,000-neural-tick horizontal window. */
  publish(owner: T, raster: ObservedRaster, start: number): void {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(raster.trackedCount) || raster.trackedCount <= 0) throw new Error('Invalid observed raster window or neuron count');
    const events = raster.events.map(event => {
      if (!Number.isSafeInteger(event.tick) || event.tick < 0 || !Number.isSafeInteger(event.index) || event.index < 0 || event.index >= raster.trackedCount) throw new Error('Observed raster needs actual nonnegative tick/neuron indices within the tracked population');
      return Object.freeze({ tick: event.tick, index: event.index });
    });
    this.#view = { owner, events: Object.freeze(events), trackedCount: raster.trackedCount, start };
  }

  clear(): void { this.#view = null; }

  pick(owner: T, xNormalized: number, yNormalized: number, width: number, height: number, radius = 12): number | null {
    const view = this.#view;
    if (!view || view.owner !== owner || !Number.isFinite(xNormalized) || !Number.isFinite(yNormalized) || xNormalized < 0 || xNormalized > 1 || yNormalized < 0 || yNormalized > 1 || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0 || !Number.isFinite(radius) || radius < 0) return null;
    const x = xNormalized * width, y = yNormalized * height;
    let nearest: number | null = null, nearestDistance = radius;
    for (const event of view.events) {
      if (event.tick < view.start || event.tick > view.start + 1000) continue;
      const distance = Math.hypot((event.tick - view.start) / 1000 * width - x, event.index / view.trackedCount * height - y);
      if (distance <= radius && (nearest === null || distance < nearestDistance)) { nearest = event.index; nearestDistance = distance; }
    }
    return nearest;
  }
}
