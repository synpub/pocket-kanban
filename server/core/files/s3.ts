import { AwsClient } from 'aws4fetch';
import * as v from 'valibot';
import type { Bytes } from '../streams';
import type { Place } from './place';

const LOCAL = new Set(['localhost', '127.0.0.1']);
const short = (pattern: RegExp) => v.pipe(v.string(), v.maxLength(200), v.regex(pattern));

/** A storage compatible with S3 (F2-272), as the CLI writes it among the secrets of the server. */
export const S3Schema = v.strictObject({
  id: short(/^[a-z0-9-]{2,40}$/),
  endpoint: v.pipe(v.string(), v.url(), v.check((text) => {
    const { protocol, hostname, pathname, search, username } = new URL(text);
    return (protocol === 'https:' || LOCAL.has(hostname)) && pathname === '/' && !search && !username;
  })),
  region: short(/^[a-z0-9-]+$/),
  bucket: short(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
  keyId: short(/^\S+$/),
  secret: short(/^\S+$/),
});
export type S3Settings = v.InferOutput<typeof S3Schema>;

/** Many storages refuse a content whose length is not known before: by default it is all read first. */
export type WithLength = (content: Bytes, length: number) => Promise<BodyInit>;
const readAll: WithLength = (content) => new Response(content as BodyInit).arrayBuffer();

const FOLDER = 'pocket-kanban';
const RETRIES = 2;

/** What went wrong, with no address nor key in it. */
export class StorageError extends Error {
  constructor(readonly doing: string, readonly status: number) {
    super(`The storage has refused: ${doing}, ${status}`);
    this.name = 'StorageError';
  }
}

export class S3Place implements Place {
  readonly #client: AwsClient;
  readonly #base: string;
  readonly #withLength: WithLength;

  constructor({ endpoint, region, bucket, keyId, secret }: S3Settings, withLength: WithLength = readAll) {
    this.#client = new AwsClient({ accessKeyId: keyId, secretAccessKey: secret, region, service: 's3', retries: RETRIES });
    this.#base = `${new URL(endpoint).origin}/${bucket}/${FOLDER}/`;
    this.#withLength = withLength;
  }

  async put(name: string, sha: string, length: number, content: Bytes): Promise<void> {
    // The storage too checks that it is the right one. It is read only once, so it cannot be tried again.
    const signed = await this.#client.sign(this.#base + name, { method: 'PUT', headers: { 'x-amz-content-sha256': sha, 'content-type': 'application/octet-stream' } });
    const body = await this.#withLength(content, length);
    const response = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body, redirect: 'manual', duplex: 'half' } as RequestInit);
    await response.body?.cancel();
    if (!response.ok) throw new StorageError('write', response.status);
  }

  async get(name: string): Promise<Bytes | null> {
    const response = await this.#client.fetch(this.#base + name, { redirect: 'manual' });
    if (response.ok && response.body) return response.body as Bytes;
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new StorageError('read', response.status);
  }

  async delete(name: string): Promise<void> {
    // Some storages keep the old versions, and make people pay for them, unless told exactly which one to delete.
    const head = await this.#client.fetch(this.#base + name, { method: 'HEAD', redirect: 'manual' });
    if (head.status === 404) return;
    if (!head.ok) throw new StorageError('look', head.status);
    const version = head.headers.get('x-amz-version-id');
    const response = await this.#client.fetch(`${this.#base}${name}${version ? `?versionId=${encodeURIComponent(version)}` : ''}`, { method: 'DELETE', redirect: 'manual' });
    await response.body?.cancel();
    if (!response.ok && response.status !== 404) throw new StorageError('delete', response.status);
  }
}
