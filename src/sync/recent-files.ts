/** In bytes. */
const ROOM = 50 * 1024 ** 2;

/** The files seen a moment ago, so that opening a card again does not download them again. */
export class RecentFiles {
  readonly #files = new Map<string, Blob>();
  readonly #coming = new Map<string, Promise<Blob | null>>();

  constructor(readonly room = ROOM) {}

  get(sha: string, download: () => Promise<Blob | null>): Promise<Blob | null> {
    const known = this.#files.get(sha);
    if (known) {
      this.#keep(sha, known);
      return Promise.resolve(known);
    }
    const coming = this.#coming.get(sha) ?? download().then((blob) => {
      if (blob) this.#keep(sha, blob);
      return blob;
    }).finally(() => this.#coming.delete(sha));
    this.#coming.set(sha, coming);
    return coming;
  }

  /** As the last one. Those used least recently leave their place. */
  #keep(sha: string, blob: Blob): void {
    this.#files.delete(sha);
    this.#files.set(sha, blob);
    let total = [...this.#files.values()].reduce((sum, { size }) => sum + size, 0);
    for (const [old, { size }] of this.#files) {
      if (total <= this.room) return;
      this.#files.delete(old);
      total -= size;
    }
  }
}
