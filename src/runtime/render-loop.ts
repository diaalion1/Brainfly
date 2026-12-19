export type RenderLoopOptions = {
  draw: (now: number) => void;
  visible?: () => boolean;
  now?: () => number;
  requestFrame?: (callback: (now: number) => void) => number;
  cancelFrame?: (handle: number) => void;
  schedule?: (callback: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
  minimumFrameMs?: () => number;
};

/** Draw actual states when a visible embedded browser stalls animation callbacks. */
export class ResponsiveRenderLoop {
  #options: Required<RenderLoopOptions>;
  #lastDraw = -Infinity; #lastRaf = 0; #previousRaf: number | null = null;
  #frame = 0; #timer: unknown; #started = false; #disposed = false;
  fallbackActive = false; animationIntervalMs = 0;
  constructor(options: RenderLoopOptions) {
    this.#options = {
      ...options, visible: options.visible ?? (() => !document.hidden), now: options.now ?? (() => performance.now()),
      requestFrame: options.requestFrame ?? (callback => requestAnimationFrame(callback)),
      cancelFrame: options.cancelFrame ?? (handle => cancelAnimationFrame(handle)),
      schedule: options.schedule ?? ((callback, ms) => setInterval(callback, ms)),
      cancel: options.cancel ?? (handle => clearInterval(handle as ReturnType<typeof setInterval>)),
      minimumFrameMs: options.minimumFrameMs ?? (() => 25)
    };
  }
  #draw(now: number): void {
    if (this.#disposed || !this.#options.visible() || now - this.#lastDraw < this.#options.minimumFrameMs()) return;
    this.#lastDraw = now;
    this.#options.draw(now);
  }
  start(): void {
    if (this.#started || this.#disposed) return;
    this.#started = true; this.#lastRaf = this.#options.now();
    const animate = (now: number) => {
      if (this.#disposed) return;
      if (this.#previousRaf !== null) this.animationIntervalMs = now - this.#previousRaf;
      this.#previousRaf = now; this.#lastRaf = now; this.fallbackActive = this.animationIntervalMs > 100;
      this.#draw(now); this.#frame = this.#options.requestFrame(animate);
    };
    this.#frame = this.#options.requestFrame(animate);
    this.#timer = this.#options.schedule(() => {
      const now = this.#options.now();
      if (this.animationIntervalMs > 100 || now - this.#lastRaf > 100) { this.fallbackActive = true; this.#draw(now); }
    }, 16);
  }
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#started) { this.#options.cancelFrame(this.#frame); this.#options.cancel(this.#timer); }
  }
}
