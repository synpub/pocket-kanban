import { createHash } from 'node:crypto';
import * as v from 'valibot';
import { OUTSIDE_LIMIT } from '../../server/core/files/settings';
import { HERE, SAME_ACCOUNT } from '../../server/core/files/place';
import { tryPlace } from '../../server/core/files/try-place';
import { S3Place, S3Schema, type S3Settings } from '../../server/core/files/s3';
import { SERVER_LIMITS } from '../../server/core/limits';
import { SERVER_ID, type Account, type Setup } from '../cloud';
import { ServerProblem } from '../client';
import { mustFindOwn, pickServer, signInFor, type Context } from '../context';
import type { ServerFile } from '../home';
import { Problem } from '../problem';
import { countText, sizeText } from '../text';
import { deploy, deployedVersion } from './deploy';

const GB = 1_000_000_000;
const DIGITS = [...'0123456789abcdef'];
const PRICES: Readonly<Record<string, string>> = { r2: 'https://developers.cloudflare.com/r2/pricing/', b2: 'https://www.backblaze.com/cloud-storage/pricing' };

export const secretOf = (id: string): string => `FILES_STORAGE_${id.toUpperCase().replace(/-/g, '_')}`;
const setupWith = ({ settings, bucket }: Setup, changes: Readonly<Record<string, string>>, newBucket = bucket): Setup => ({
  settings: Object.fromEntries(Object.entries({ ...settings, ...changes }).filter(([, text]) => text !== '')), bucket: newBucket,
});

interface Work { readonly context: Context; readonly server: ServerFile; readonly account: Account; readonly setup: Setup }
interface Destination { readonly place: string; readonly bucket?: string; readonly secret?: S3Settings }

async function askS3({ terminal }: Context): Promise<Destination> {
  terminal.say('With Backblaze B2: create an account and a private bucket, and then, under "Application Keys", a key only for that bucket, that can read and write.');
  terminal.say('This program gives the key to your server, and keeps no copy of it.');
  const good = <K extends keyof S3Settings>(key: K, wrong: string) => (text: string): string | null => (v.is(S3Schema.entries[key], text) ? null : wrong);
  const typed = await terminal.ask('Endpoint, such as s3.eu-central-003.backblazeb2.com', { check: (text) => good('endpoint', 'This is not an address.')(withHttps(text)) });
  const endpoint = new URL(withHttps(typed)).origin;
  const region = /^s3\.([a-z0-9-]+)\./.exec(new URL(endpoint).hostname)?.[1] ?? 'us-east-1';
  const bucket = await terminal.ask('Name of the bucket', { check: good('bucket', 'This is not the name of a bucket.') });
  const settings = {
    // The same storage has always the same name: a new key takes the place of the old one.
    id: `s3-${createHash('sha256').update(`${endpoint}/${bucket}`).digest('hex').slice(0, 12)}`, endpoint, bucket,
    region: await terminal.ask('Region', { initial: region, check: good('region', 'This is not a region.') }),
    keyId: await terminal.ask('Key ID', { check: good('keyId', 'This is not the ID of a key.') }),
    secret: await terminal.askSecret('Application key'),
  };
  const parsed = v.safeParse(S3Schema, settings);
  if (!parsed.success) throw new Problem('The key is not valid.');
  return { place: settings.id, secret: parsed.output };
}
const withHttps = (text: string): string => (/^https?:\/\//.test(text) ? text : `https://${text}`);

async function askR2({ context: { cloud, terminal }, account, server, setup }: Work): Promise<Destination> {
  terminal.say(`R2 has to be active on your account, which needs a payment method: ${cloud.bucketPage(account)}`);
  if (!await terminal.confirm('Is it active?', true)) throw new Problem('Nothing has been changed.');
  // With a part of the ID nobody else has it: if it is already there, it is from an attempt that stopped.
  const bucket = setup.bucket ?? `${server.name}-${setup.settings[SERVER_ID]!.slice(0, 8)}`;
  await cloud.createBucket(account, bucket);
  return { place: SAME_ACCOUNT, bucket };
}

/** From here, before the server knows about it: a wrong key must never take the place of one that works. */
async function tryFromHere(settings: S3Settings): Promise<void> {
  try {
    if (await tryPlace(new S3Place(settings))) return;
  } catch {
    // Whatever it says, what to check is the same.
  }
  throw new Problem('The storage cannot be used with this key.', 'Check the endpoint, the name of the bucket, the region and the key, which must be able to read, write and delete. Nothing has been changed.');
}

/** Tries the new place before anything is moved there. If it does not work, all goes back as it was. */
async function useStorage(work: Work, { place, bucket, secret }: Destination): Promise<Setup> {
  const { context, server, account, setup } = work;
  const { cloud, clientOf, terminal } = context;
  if (secret) await tryFromHere(secret);
  const version = await deployedVersion(context, server);
  const next = setupWith(setup, { FILES_PLACE: place, ...(place === HERE ? { FILES_LIMIT: '' } : {}) }, bucket ?? setup.bucket);
  const put = (what: Setup, secrets = {}): Promise<void> => deploy(context, account, server, { ...version, setup: what, secrets });
  await put(next, secret ? { [secretOf(secret.id)]: JSON.stringify(secret) } : {});
  try {
    await waitForPlace(context, server, place);
    await clientOf(server).tryStorage();
    return next;
  } catch (error) {
    terminal.say('The storage does not work: going back to the one before.');
    // A new bucket stays known: somebody may have put a file there in the meantime.
    await put({ ...setup, bucket: next.bucket });
    // Unless it was there before.
    if (secret && setup.settings.FILES_PLACE !== secret.id && !(await clientOf(server).storage()).places.some((kept) => kept.place === secret.id)) await cloud.deleteSecret(account, server.name, secretOf(secret.id));
    if (error instanceof ServerProblem && error.code !== 'offline') throw new Problem('The server cannot write in the storage, or cannot read what it has written.', 'Check the endpoint, the name of the bucket and the key, which must be able to read and write.');
    throw error;
  }
}

/** The new settings do not arrive everywhere at once. */
async function waitForPlace({ clientOf, wait }: Context, server: ServerFile, place: string): Promise<void> {
  for (let n = 0; n < 30; n += 1) {
    if ((await clientOf(server).storage()).current === place) return;
    await wait(2_000);
  }
  throw new Problem('The server has not received the new settings.', 'Try again in some minutes.');
}

/** It can be stopped at any moment, and run again: people go on working meanwhile (F2-273). */
async function moveAll({ clientOf, terminal }: Context, server: ServerFile): Promise<boolean> {
  const client = clientOf(server);
  const { current, places } = await client.storage();
  const total = places.filter(({ place }) => place !== current).reduce((sum, { files }) => sum + files, 0);
  if (!total) return true;
  const progress = terminal.progress(`Moving ${countText(total, 'attachment')}`);
  const broken: string[] = [];
  let done = 0;
  try {
    for (const digit of DIGITS) {
      for (let after: string | null = ''; after !== null;) {
        const moved = await client.moveFiles(digit, after);
        after = moved.next;
        broken.push(...moved.broken);
        progress.to(done += moved.moved, total);
      }
    }
  } finally {
    progress.end();
  }
  if (broken.length) terminal.warn(`${countText(broken.length, 'attachment')} could not be read where they were, and stay there. Run this command again later: if it happens again, they are damaged.`);
  return !broken.length;
}

/** The server deletes from the old place some time after moving: until then it needs the key. */
async function finish(work: Work, setup: Setup): Promise<void> {
  const { context: { terminal }, context, server } = work;
  if (!await moveAll(context, server)) return;
  terminal.say(setup.settings.FILES_PLACE ? 'Done: the attachments are in the external storage.' : 'Done: the attachments are in the database of the server.');
  terminal.say('Copies in the old place are deleted within some hours. If it was an external storage, do not delete its key before tomorrow.');
}

async function changeLimit(work: Work): Promise<void> {
  const { context, context: { terminal, clientOf }, server, account, setup } = work;
  const { space: { files } } = await clientOf(server).status();
  terminal.say(`The limit protects you from paying without having chosen to. Now it is ${sizeText(files.limit)}, and ${sizeText(files.used)} are used.`);
  terminal.say(`Prices: ${setup.settings.FILES_PLACE === SAME_ACCOUNT ? PRICES.r2 : `${PRICES.b2} (for Backblaze B2)`}`);
  terminal.say('Some storages also charge for what is downloaded, beyond a threshold.');
  const answer = await terminal.ask('New limit, in GB', { initial: String(OUTSIDE_LIMIT / GB), check: (text) => (/^[1-9]\d{0,4}$/.test(text) ? null : 'Please write a whole number.') });
  await deploy(context, account, server, { ...await deployedVersion(context, server), setup: setupWith(setup, { FILES_LIMIT: String(Number(answer) * GB) }) });
  terminal.say(`Done: the limit is ${answer} GB.`);
}

type Action = 'r2' | 's3' | 'here' | 'limit' | 'move' | 'nothing';

async function chooseAction({ context: { terminal, clientOf }, server }: Work): Promise<Action> {
  const { space: { files } } = await clientOf(server).status();
  const { current, places } = await clientOf(server).storage();
  terminal.say(`Attachments: ${sizeText(files.used)} of ${sizeText(files.limit)}, ${current === HERE ? 'in the database of the server' : current === SAME_ACCOUNT ? 'on Cloudflare R2' : 'on a storage compatible with S3'}.`);
  const left = places.filter(({ place }) => place !== current).reduce((sum, kept) => sum + kept.files, 0);
  return terminal.choose<Action>('Where should they be?', [
    ...(left ? [{ label: `Go on moving those that are still in the old place (${left})`, value: 'move' as const }] : []),
    ...(current === HERE ? [] : [{ label: 'Stay there, but change the limit', value: 'limit' as const }]),
    { label: 'Backblaze B2, or another storage compatible with S3 (10 GB free on B2, with no payment card)', value: 's3' },
    { label: 'Cloudflare R2 (10 GB free, needs a payment method)', value: 'r2' },
    { label: `In the database of the server (up to ${sizeText(SERVER_LIMITS.filesSpace)})`, value: 'here' },
    { label: 'Leave all as it is', value: 'nothing' },
  ]);
}

/** Only for a server that is empty, when a backup does not fit in its database (F2-209). */
export async function chooseOutside(context: Context, server: ServerFile, account: Account): Promise<void> {
  const work: Work = { context, server, account, setup: await mustFindOwn(context, account, server) };
  const isR2 = await context.terminal.choose('Which storage?', [{ label: 'Backblaze B2, or another storage compatible with S3', value: false }, { label: 'Cloudflare R2', value: true }]);
  await useStorage(work, isR2 ? await askR2(work) : await askS3(context));
}

/** The database also has the boards, with a limit for all together. */
async function mustFitHere({ context: { clientOf }, server }: Work): Promise<void> {
  const { space: { files, server: all } } = await clientOf(server).status();
  const outside = (await clientOf(server).storage()).places.filter(({ place }) => place !== HERE).reduce((sum, { bytes }) => sum + bytes, 0);
  if (files.used <= SERVER_LIMITS.filesSpace && all.used + outside <= all.limit) return;
  throw new Problem(`The attachments take ${sizeText(files.used)}, and do not fit in the database with the boards.`, 'Nothing has been changed.');
}

export async function storage(context: Context, name?: string): Promise<void> {
  const server = await pickServer(context, name);
  const account = await signInFor(context, server);
  const work: Work = { context, server, account, setup: await mustFindOwn(context, account, server) };
  const action = await chooseAction(work);
  if (action === 'nothing') return;
  if (action === 'limit') return changeLimit(work);
  if (action === 'move') return finish(work, work.setup);
  if (action === 'here') await mustFitHere(work);
  await finish(work, await useStorage(work, action === 'here' ? { place: HERE } : action === 'r2' ? await askR2(work) : await askS3(context)));
}
