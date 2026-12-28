import { newBoardId } from '../../src/model/ids';
import { proofText, type ServerIdentity } from '../../src/org/identity';
import type { Db } from './ports';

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

export const identity = (db: Db): ServerIdentity => db.all<ServerIdentity>('SELECT id, public_key AS publicKey FROM org')[0]!;

/** Proves that this is the server that the client knows. */
export async function prove(db: Db, origin: string, challenge: string): Promise<string> {
  const { id, key } = db.all<{ id: string; key: string }>('SELECT id, private_key AS key FROM org')[0]!;
  const privateKey = await crypto.subtle.importKey('pkcs8', Buffer.from(key, 'base64url'), 'Ed25519', false, ['sign']);
  return encode(await crypto.subtle.sign('Ed25519', privateKey, proofText({ id, origin, challenge })));
}
