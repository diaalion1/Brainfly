/** Only the latest observation may publish to the selected specimen's controls. */
export class LatestSelectionReader {
  #generation = 0;

  /** Invalidate pending observations before a selection change or mutation. */
  invalidate(): void { this.#generation++; }

  /** Collect the full observation before committing its controls together. */
  async run<T>(read: () => Promise<T>, commit: (value: T) => void, onError: (error: unknown) => void): Promise<void> {
    const generation = ++this.#generation;
    try {
      const value = await read();
      if (generation === this.#generation) commit(value);
    } catch (error) {
      if (generation === this.#generation) onError(error);
    }
  }
}
