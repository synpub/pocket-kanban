import { SAME_ACCOUNT, type Place, type Places } from '../core/files/place';
import { S3Place, type WithLength } from '../core/files/s3';
import type { Bytes } from '../core/streams';
import { filesIn, type Env } from './env';

/** The content goes through, without being all in memory. */
const withLength: WithLength = async (content, length) => content.pipeThrough(new FixedLengthStream(length)) as unknown as BodyInit;

/** The storage of Cloudflare itself. */
class BucketPlace implements Place {
  constructor(private readonly bucket: R2Bucket) {}

  async put(name: string, sha: string, length: number, content: Bytes): Promise<void> {
    await this.bucket.put(name, await withLength(content, length) as ReadableStream, { sha256: sha });
  }
  async get(name: string): Promise<Bytes | null> { return (await this.bucket.get(name))?.body as Bytes | undefined ?? null; }
  async delete(name: string): Promise<void> { await this.bucket.delete(name); }
}

export function placesIn(env: Env): Places {
  const { place, storages } = filesIn(env);
  const outside = new Map<string, Place>(storages.map((storage) => [storage.id, new S3Place(storage, withLength)]));
  if (env.FILES_BUCKET) outside.set(SAME_ACCOUNT, new BucketPlace(env.FILES_BUCKET));
  return { current: place, outside };
}
