import { Lines, type Line, type Listener } from '../core/lines';
import type { Browser } from './helpers';

/** A page that waits to be told that there is something new. */
export class TestLine implements Line {
  readonly received: string[] = [];
  code: number | null = null;
  constructor(readonly listener: Listener) {}
  send(text: string): void { this.received.push(text); }
  close(code: number): void { this.code = code; }
}

/** Those that are open, as the platform keeps them. */
export class TestLines extends Lines {
  readonly #lines: TestLine[];

  constructor(now: () => number) {
    const lines: TestLine[] = [];
    super(() => lines.filter(({ code }) => code === null), now);
    this.#lines = lines;
  }

  connect(ticket: string): TestLine | null {
    const listener = this.admit(ticket);
    if (!listener) return null;
    const line = new TestLine(listener);
    this.#lines.push(line);
    return line;
  }

  async open(browser: Pick<Browser, 'ok'>): Promise<TestLine> { return this.connect((await browser.ok('POST', '/api/me/line')).ticket)!; }
}
