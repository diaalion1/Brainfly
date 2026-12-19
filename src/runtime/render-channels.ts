type Versions = Readonly<{ palette: number; particles: number; sources: number }>;
type RecordedChannels = Readonly<{ chemicals: readonly unknown[]; particles: readonly unknown[]; sources: readonly unknown[] }>;

/** Recorded channels are immutable; live channels publish explicit revisions. */
export class RenderChannelTracker {
  #mode: 'live' | 'recorded' | null = null;
  #live: Versions = { palette: -1, particles: -1, sources: -1 };
  #recorded: RecordedChannels | undefined;

  observe(recorded: RecordedChannels | undefined, live: Versions): Readonly<{ palette: boolean; particles: boolean; sources: boolean }> {
    const mode = recorded ? 'recorded' : 'live', transition = this.#mode !== mode;
    const palette = transition || (recorded ? recorded.chemicals !== this.#recorded?.chemicals : live.palette !== this.#live.palette);
    const particles = palette || (recorded ? recorded.particles !== this.#recorded?.particles : live.particles !== this.#live.particles);
    const sources = palette || (recorded ? recorded.sources !== this.#recorded?.sources : live.sources !== this.#live.sources);
    this.#mode = mode; this.#recorded = recorded; this.#live = { ...live };
    return { palette, particles, sources };
  }
}
