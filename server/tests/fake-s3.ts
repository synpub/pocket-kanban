import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AwsV4Signer } from 'aws4fetch';
import type { S3Settings } from '../core/files/s3';

/**
 * A storage compatible with S3, on this computer. It checks the signature and the content, and keeps the old versions
 * as Backblaze B2 does: deleting something without saying which version only hides it.
 */
export class FakeS3 {
  /** All the versions, also those that are hidden. */
  readonly stored = new Map<string, { readonly body: Buffer; readonly version: string; hidden: boolean }>();
  readonly requests: string[] = [];
  /** To answer something else. */
  problem: ((method: string, key: string) => number | null) | null = null;
  #server: Server | null = null;
  #versions = 0;
  settings!: S3Settings;

  async start(): Promise<this> {
    this.#server = createServer((request, response) => {
      void this.#answer(request).then(([status, headers, body]) => { response.writeHead(status, headers).end(request.method === 'HEAD' ? undefined : body); }, () => response.destroy());
    });
    await new Promise<void>((resolve) => { this.#server!.listen(0, '127.0.0.1', resolve); });
    this.settings = { id: 's3-test', endpoint: `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`, region: 'eu-test-1', bucket: 'the-bucket', keyId: 'KEY', secret: 'the/secret+key' };
    return this;
  }
  async stop(): Promise<void> {
    this.#server!.closeAllConnections();
    await new Promise((resolve) => { this.#server!.close(resolve); });
  }

  async #isSigned(request: IncomingMessage): Promise<boolean> {
    const { keyId, secret, region, endpoint } = this.settings;
    const given = request.headers.authorization ?? '';
    const names = /SignedHeaders=([^,]+)/.exec(given)?.[1]?.split(';').filter((name) => name !== 'host') ?? [];
    const signer = new AwsV4Signer({
      url: endpoint + request.url!, method: request.method!, headers: Object.fromEntries(names.map((name) => [name, String(request.headers[name])])),
      accessKeyId: keyId, secretAccessKey: secret, region, service: 's3', datetime: String(request.headers['x-amz-date']),
    });
    return new Headers((await signer.sign()).headers).get('authorization') === given;
  }

  async #answer(request: IncomingMessage): Promise<[number, Record<string, string>, (Buffer | string)?]> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const { pathname, searchParams } = new URL(request.url!, this.settings.endpoint);
    const [method, key] = [request.method!, pathname.slice(`/${this.settings.bucket}/`.length)];
    this.requests.push(`${method} ${key}`);
    if (!pathname.startsWith(`/${this.settings.bucket}/`) || !await this.#isSigned(request)) return [403, {}, '<Error/>'];
    const problem = this.problem?.(method, key);
    if (problem) return [problem, {}, '<Error/>'];
    if (method === 'PUT') return this.#put(request, key, body);
    const found = this.stored.get(key);
    const isDeleting = method === 'DELETE' && found && searchParams.get('versionId') === found.version;
    if (isDeleting) this.stored.delete(key);
    else if (method === 'DELETE' && found) found.hidden = true;
    if (method === 'DELETE') return [204, {}];
    return found && !found.hidden ? [200, { 'x-amz-version-id': found.version, 'content-length': String(found.body.length) }, found.body] : [404, {}, '<Error/>'];
  }

  #put(request: IncomingMessage, key: string, body: Buffer): [number, Record<string, string>, string?] {
    if (request.headers['content-length'] === undefined) return [411, {}, '<Error/>'];
    if (createHash('sha256').update(body).digest('hex') !== request.headers['x-amz-content-sha256']) return [400, {}, '<Error/>'];
    this.#versions += 1;
    this.stored.set(key, { body, version: `version/${this.#versions}`, hidden: false });
    return [200, {}];
  }
}
