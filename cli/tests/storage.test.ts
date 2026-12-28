import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SERVER_LIMITS } from '../../server/core/limits';
import { S3Place } from '../../server/core/files/s3';
import { FakeS3 } from '../../server/tests/fake-s3';
import { Backup } from '../backup/read';
import { run } from '../commands';
import { restore } from '../commands/restore';
import { Person, readFile, signIn } from './boards';
import { Computer, FakeCloud, Hosted, OTHER } from './fakes';

let s3: FakeS3;
let cloud: FakeCloud;
let computer: Computer;
let anna: Person;
let shas: string[];
const cli = (...args: string[]): Promise<void> => run(computer.context, args);
const hosted = (): Hosted => cloud.at('pocket-kanban');
const keys = (secret = s3.settings.secret): readonly (readonly [string, string])[] => [
  ['Endpoint', s3.settings.endpoint], ['Name of the bucket', s3.settings.bucket], ['Region', s3.settings.region], ['Key ID', s3.settings.keyId], ['Application key', secret],
];
const chosen = (): Readonly<Record<string, string>> => { const { SERVER_ID: _, ...settings } = hosted().setup.settings; return settings; };
const placesOf = async (): Promise<unknown> => (await computer.context.clientOf((await computer.home.servers())[0]!).storage()).places;
const readAll = async (): Promise<void> => { for (const sha of shas) expect(await readFile(anna.server, anna.browser, anna.board, sha)).toBe(sha); };

beforeEach(async () => {
  s3 = await new FakeS3().start();
  cloud = new FakeCloud();
  computer = await new Computer(cloud).start();
  computer.terminal.will(['Name of the server', '']);
  await cli('install');
  anna = await Person.signUp(hosted().server);
  const card = await anna.addCard('One');
  shas = [await anna.addFile(card), await anna.addFile(card)];
});
afterEach(async () => { cloud.stop(); await Promise.all([s3.stop(), computer.stop()]); });

describe('storage', () => {
  it('moves the attachments to a storage compatible with S3, and back', async () => {
    computer.terminal.will(['Where should they be', 'S3'], ...keys());
    await cli('storage');
    const { FILES_PLACE: place } = hosted().setup.settings;
    expect(place).toMatch(/^s3-[0-9a-f]{12}$/);
    expect(await placesOf()).toEqual([{ place, files: 2, bytes: 600_000 }]);
    expect(s3.stored.size).toBe(2);
    await readAll();
    expect([...hosted().secrets.keys()]).toEqual(['OPERATOR_KEY', `FILES_STORAGE_${place!.toUpperCase().replace('-', '_')}`]);
    expect(computer.terminal.text).not.toContain(s3.settings.secret);

    computer.terminal.will(['Where should they be', 'In the database']);
    await cli('storage');
    expect(chosen()).toEqual({});
    expect(await placesOf()).toEqual([{ place: '', files: 2, bytes: 600_000 }]);
    await readAll();
  });

  it('goes back as it was if the storage does not work', async () => {
    computer.terminal.will(['Where should they be', 'S3'], ...keys('wrong'));
    await expect(cli('storage')).rejects.toThrow('cannot be used');
    expect(chosen()).toEqual({});
    expect([...hosted().secrets.keys()]).toEqual(['OPERATOR_KEY']);
    await readAll();
  });

  it('keeps the key that works when the new one is wrong', async () => {
    computer.terminal.will(['Where should they be', 'S3'], ...keys());
    await cli('storage');
    const before = new Map(hosted().secrets);
    computer.terminal.will(['Where should they be', 'S3'], ...keys('wrong'));
    await expect(cli('storage')).rejects.toThrow('cannot be used');
    expect(hosted().secrets).toEqual(before);
    await readAll();
  });

  it('can stop halfway, and go on', async () => {
    let calls = 0;
    hosted().before = ({ url }) => (url.includes('/storage/move') && (calls += 1) >= 1 ? new Response(null, { status: 429 }) : null);
    computer.terminal.will(['Where should they be', 'S3'], ...keys());
    await expect(cli('storage')).rejects.toThrow('daily limit');
    await readAll();
    hosted().before = () => null;
    computer.terminal.will(['Where should they be', 'Go on moving']);
    await cli('storage');
    expect(await placesOf()).toEqual([expect.objectContaining({ files: 2 })]);
    expect(s3.stored.size).toBe(2);
  });

  it('says it when some cannot be read any more', async () => {
    hosted().server.world.filesDb.all('UPDATE parts SET data = ? WHERE content = (SELECT min(content) FROM parts)', new Uint8Array(3));
    computer.terminal.will(['Where should they be', 'S3'], ...keys());
    await cli('storage');
    expect(computer.terminal.text).toContain('1 attachment could not be read');
  });

  it('uses R2, with a bucket of its own, if the account has it', async () => {
    cloud.bucket = new S3Place(s3.settings);
    (hosted() as unknown as { bucket: S3Place }).bucket = cloud.bucket as S3Place;
    computer.terminal.will(['Where should they be', 'R2'], ['Is it active', false]);
    await expect(cli('storage')).rejects.toThrow('Nothing has been changed');
    computer.terminal.will(['Where should they be', 'R2'], ['Is it active', true]);
    await cli('storage');
    // Its name is of this server only: there may be another bucket, of something else.
    const bucket = `pocket-kanban-${hosted().setup.settings.SERVER_ID!.slice(0, 8)}`;
    expect([...cloud.buckets]).toEqual([bucket]);
    expect(hosted().setup.bucket).toBe(bucket);
    expect(chosen()).toEqual({ FILES_PLACE: 'r2' });
    await readAll();
    computer.terminal.will(['Where should they be', 'change the limit'], ['New limit', 'many'], ['New limit', '25']);
    await cli('storage');
    expect(hosted().setup.settings.FILES_LIMIT).toBe('25000000000');
    expect(computer.terminal.text).toContain('https://developers.cloudflare.com/r2/pricing/');
  });

  it('does not go back to the database if they do not fit', async () => {
    computer.terminal.will(['Where should they be', 'S3'], ...keys());
    await cli('storage');
    hosted().server.db.all('UPDATE file_space SET bytes = ?', SERVER_LIMITS.filesSpace + 1);
    computer.terminal.will(['Where should they be', 'In the database']);
    await expect(cli('storage')).rejects.toThrow('do not fit');
    expect(s3.stored.size).toBe(2);
  });

  it('does not go back to the database if there is no room with the boards', async () => {
    computer.terminal.will(['Where should they be', 'S3'], ...keys());
    await cli('storage');
    hosted().server.db.all('UPDATE boards SET bytes = ?', SERVER_LIMITS.serverSpace - 500_000);
    computer.terminal.will(['Where should they be', 'In the database']);
    await expect(cli('storage')).rejects.toThrow('do not fit');
  });

  it('needs to have the version of the server', async () => {
    hosted().version = '2.5.0';
    computer.terminal.will(['Where should they be', 'In the database']);
    await expect(cli('storage')).rejects.toMatchObject({ advice: expect.stringContaining('update') });
  });
});

describe('a backup that does not fit in the database', () => {
  const file = (): string => computer.path('backup.tar');
  const server = (): Hosted => cloud.at('second', OTHER);

  beforeEach(async () => {
    await cli('backup', file());
    cloud.names.set(OTHER.id, 'other');
    cloud.signedIn = cloud.next = [OTHER];
    computer.terminal.will(['Install another one', true], ['Name of the server', 'second']);
    await cli('install');
  });

  it('asks for an external storage first', async () => {
    const original = Object.getOwnPropertyDescriptor(Backup.prototype, 'attachments')!;
    Object.defineProperty(Backup.prototype, 'attachments', { get: () => ({ count: 2, bytes: SERVER_LIMITS.filesSpace + 1 }) });
    try {
      computer.terminal.will(['Restore it on', true], ['Which storage', 'S3'], ...keys());
      await restore(computer.context, file(), 'second');
      expect(s3.stored.size).toBe(2);
      expect(await readFile(server().server, await signIn(server().server), anna.board, shas[0]!)).toBe(shas[0]);
    } finally {
      Object.defineProperty(Backup.prototype, 'attachments', original);
    }
  });
});
