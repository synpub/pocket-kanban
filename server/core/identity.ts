import { newBoardId } from '../../src/model/ids';
import type { Db } from './ports';

/** Clients recognize the server by this, not by its address (F2-204). */
export interface Identity {
  readonly id: string;
  readonly publicKey: string;
}

const encode = (bytes: ArrayBuffer): string => Buffer.from(bytes).toString('base64url');

/** Creates the server, the first time that it starts. */
export async function ensureIdentity(db: Db): Promise<void> {
  if (db.all('SELECT one FROM org').length) return;
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair;
  const [publicKey, privateKey] = await Promise.all([
    crypto.subtle.exportKey('spki', keys.publicKey) as Promise<ArrayBuffer>, crypto.subtle.exportKey('pkcs8', keys.privateKey) as Promise<ArrayBuffer>,
  ]);
  db.all('INSERT OR IGNORE INTO org (one, id, public_key, private_key) VALUES (1, ?, ?, ?)', newBoardId(), encode(publicKey), encode(privateKey));
}

export const identity = (db: Db): Identity => db.all<Identity>('SELECT id, public_key AS publicKey FROM org')[0]!;

/**
 * Proves that this is the server that the client knows. The address the client has used is part of what is signed:
 * otherwise another server could pass the challenge on to this one, and pretend to be it with the answer.
 */
export async function prove(db: Db, origin: string, challenge: string): Promise<string> {
  const { id, key } = db.all<{ id: string; key: string }>('SELECT id, private_key AS key FROM org')[0]!;
  const privateKey = await crypto.subtle.importKey('pkcs8', Buffer.from(key, 'base64url'), 'Ed25519', false, ['sign']);
  return encode(await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(['pocket-kanban', id, origin, challenge].join('\n'))));
}
