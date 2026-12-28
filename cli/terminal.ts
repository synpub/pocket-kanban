import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ReadStream, WriteStream } from 'node:tty';
import { Problem } from './problem';

export interface Progress {
  to(done: number, total: number): void;
  end(): void;
}

/** Who is using the CLI. */
export interface Terminal {
  say(text?: string): void;
  /** What is about to happen. */
  step(text: string): void;
  warn(text: string): void;
  /** `check` gives back what is wrong, or null. */
  ask(question: string, options?: { readonly initial?: string; readonly check?: (answer: string) => string | null }): Promise<string>;
  /** What is typed is not shown. */
  askSecret(question: string): Promise<string>;
  confirm(question: string, initial?: boolean): Promise<boolean>;
  choose<T>(question: string, options: readonly { readonly label: string; readonly value: T }[]): Promise<T>;
  progress(label: string): Progress;
  open(address: string): void;
}

const bold = (text: string): string => `\u001b[1m${text}\u001b[22m`;
/** What comes from elsewhere must not control the terminal. */
export const plain = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, ' ');

export class RealTerminal implements Terminal {
  constructor(private readonly input: ReadStream | NodeJS.ReadStream, private readonly output: WriteStream | NodeJS.WriteStream) {}

  say(text = ''): void { this.output.write(`${text}\n`); }
  step(text: string): void { this.say(`\n${this.output.isTTY ? bold(text) : text}`); }
  warn(text: string): void { this.say(`\n! ${text}`); }

  #line(question: string, isHidden = false): Promise<string> {
    if (!this.input.isTTY) return Promise.reject(new Problem('This command has to ask you something, and needs a terminal.'));
    return new Promise((resolve, reject) => {
      const lines = createInterface({ input: this.input, output: this.output, terminal: true });
      // Nothing of a secret is written, not even how long it is.
      if (isHidden) (lines as unknown as { _writeToOutput(text: string): void })._writeToOutput = (text) => { if (text.includes(question)) this.output.write(question); };
      let answer: string | null = null;
      lines.on('SIGINT', () => lines.close());
      lines.on('close', () => { if (answer === null) reject(new Problem('Stopped. Run the same command again to go on.')); });
      lines.question(question, (text) => {
        answer = text;
        lines.close();
        if (isHidden) this.say();
        resolve(text.trim());
      });
    });
  }

  async ask(question: string, { initial = '', check = () => null }: Parameters<Terminal['ask']>[1] = {}): Promise<string> {
    for (;;) {
      const answer = await this.#line(`${question}${initial ? ` [${initial}]` : ''}: `) || initial;
      const wrong = answer ? check(answer) : 'Please write something.';
      if (!wrong) return answer;
      this.say(wrong);
    }
  }

  async askSecret(question: string): Promise<string> {
    for (;;) {
      const answer = await this.#line(`${question} (it is not shown): `, true);
      if (answer) return answer;
    }
  }

  async confirm(question: string, initial = false): Promise<boolean> {
    for (;;) {
      const answer = (await this.#line(`${question} [${initial ? 'Y/n' : 'y/N'}]: `)).toLowerCase();
      if (!answer) return initial;
      if (['y', 'yes'].includes(answer)) return true;
      if (['n', 'no'].includes(answer)) return false;
    }
  }

  async choose<T>(question: string, options: readonly { readonly label: string; readonly value: T }[]): Promise<T> {
    this.say(question);
    options.forEach(({ label }, n) => this.say(`  ${n + 1}. ${label}`));
    const isGood = (answer: string): boolean => /^\d{1,3}$/.test(answer) && options[Number(answer) - 1] !== undefined;
    const answer = await this.ask('Number', { initial: '1', check: (text) => (isGood(text) ? null : `Please write a number from 1 to ${options.length}.`) });
    return options[Number(answer) - 1]!.value;
  }

  progress(label: string): Progress {
    let shown = '';
    const show = (text: string): void => {
      if (text === shown) return;
      shown = text;
      if (this.output.isTTY) this.output.write(`\r\u001b[K${label} ${text}`);
    };
    return {
      to: (done, total) => show(`${total ? Math.floor((Math.min(done, total) / total) * 100) : 100}%`),
      end: () => { this.output.write(this.output.isTTY ? '\n' : `${label} ${shown}\n`); },
    };
  }

  /** If it does not work, the address has already been written. */
  open(address: string): void {
    if (!this.output.isTTY) return;
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [address], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
}
