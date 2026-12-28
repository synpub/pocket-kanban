import { createHash, randomBytes } from 'node:crypto';
import { newId } from '../../src/model/ids';
import { Browser, openBoard, ORIGIN, PASSWORD, send, signUpAdmin, type TestServer } from '../../server/tests/helpers';
import type { Socket } from '../../server/tests/world';

const HOST = { 'cf-connecting-ip': '203.0.113.1' };

/** Somebody who works on a board of a server. */
export class Person {
  constructor(readonly server: TestServer, readonly browser: Browser, readonly board: string, readonly socket: Socket, readonly column: string) {}

  static async signUp(server: TestServer): Promise<Person> {
    const browser = await signUpAdmin(server);
    const { id: board } = await browser.ok('POST', '/api/boards', { name: 'Alpha', description: 'First' });
    const socket = await openBoard({ server }, browser, board);
    const column = newId();
    const person = new Person(server, browser, board, socket, column);
    await person.send({ t: 'col.add', id: column, name: 'To do', pos: 'a0' });
    return person;
  }

  /** What is refused would leave a test with nothing to look at. */
  async send(op: object): Promise<void> {
    const { answer } = await send(this.socket, op);
    const refused = answer.find((message) => 'refused' in message && message.refused?.length);
    if (refused || !answer.length) throw new Error(`The board has refused: ${JSON.stringify([op, answer])}`);
  }

  async addCard(title: string): Promise<string> {
    const id = newId();
    await this.send({ t: 'card.add', id, col: this.column, pos: `a${title.length}`, title });
    return id;
  }

  async addFile(card: string, content = randomBytes(300_000)): Promise<string> {
    const sha = createHash('sha256').update(content).digest('hex');
    const response = await this.server.serve(new Request(`${ORIGIN}/api/boards/${this.board}/files/${sha}`, {
      method: 'PUT', headers: { ...HOST, origin: ORIGIN, cookie: this.browser.cookie!, 'content-length': String(content.length) }, body: new Uint8Array(content),
    }));
    if (!response.ok) throw new Error(await response.text());
    await this.send({ t: 'file.add', card, id: newId(), name: 'notes.txt', mime: 'text/plain', size: content.length, sha });
    return sha;
  }
}

/** With the same password as before. */
export async function signIn(server: TestServer, nickname = 'anna'): Promise<Browser> {
  const browser = new Browser(server);
  await browser.ok('POST', '/api/sign-in', { nickname, password: PASSWORD });
  return browser;
}

export async function readFile(server: TestServer, browser: Browser, board: string, sha: string): Promise<string> {
  const response = await server.serve(new Request(`${ORIGIN}/api/boards/${board}/files/${sha}`, { headers: { ...HOST, cookie: browser.cookie! } }));
  return createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex');
}

export const historyOf = async (browser: Browser, board: string): Promise<unknown> => (await browser.ok('GET', `/api/boards/${board}/history?before=${2 ** 48}&count=50`)).rows;
