import { newId } from '../model/ids';

/** This page, until it is loaded again. */
export const TAB = newId();

const lockOf = (tab: string): string => `pocket-kanban:tab:${tab}`;

/** A lock held as long as the page is there: Chrome frees it however the page ends, even in a crash. */
export const holdTab = (tab = TAB): Promise<void> => new Promise((resolve, reject) => {
  navigator.locks.request(lockOf(tab), () => {
    resolve();
    return new Promise(() => undefined);
  }).catch(reject);
});

/** Time for a page being loaded again to come back, and take what is its own before the others do. */
const COMES_BACK_IN = 2000;

/** Finds out which tabs, among those that left something, are closed. */
export class ClosedTabs {
  readonly #waiting = new Set<string>();
  #paused = false;

  /** `onClosed` is called in one tab at a time, and must do its work at once. */
  constructor(readonly find: () => readonly string[], readonly onClosed: (tab: string) => void, readonly wait = COMES_BACK_IN) {}

  /** All the tabs are being loaded again together: those that look closed may only be slower than this one. */
  pause(): void {
    this.#paused = true;
    setTimeout(() => {
      this.#paused = false;
      void this.look();
    }, this.wait);
  }

  /** Done when those already closed have been dealt with. The others will be, as soon as they close. */
  async look(): Promise<void> {
    if (this.#paused) return;
    await Promise.all(this.find().filter((tab) => !this.#waiting.has(tab)).map(async (tab) => {
      this.#waiting.add(tab);
      const closed = await navigator.locks.request(lockOf(tab), { ifAvailable: true }, (lock) => {
        if (lock) this.onClosed(tab);
        return lock !== null;
      });
      if (closed) this.#waiting.delete(tab);
      else void navigator.locks.request(lockOf(tab), () => {
        setTimeout(() => {
          this.#waiting.delete(tab);
          void this.look();
        }, this.wait);
      });
    }));
  }
}
