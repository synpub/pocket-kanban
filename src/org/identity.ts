/** Who a server says it is: clients recognize it by this, not by its address, which can change (F2-204). */
export interface ServerIdentity {
  readonly id: string;
  /** Ed25519, as `spki` in Base64url. */
  readonly publicKey: string;
}

export interface Proof extends ServerIdentity {
  /** The address that the client has used. */
  readonly origin: string;
  readonly challenge: string;
  readonly signature: string;
}

/**
 * What the server signs. The address the client has used is part of it: otherwise another server could pass the
 * challenge on to the real one, and pretend to be it with the answer.
 */
export const proofText = ({ id, origin, challenge }: Pick<Proof, 'id' | 'origin' | 'challenge'>): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(['pocket-kanban', id, origin, challenge].join('\n'));

const decode = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));

/** Whether it is the server that has that key. False also for something that is neither a key nor a signature. */
export async function proves({ publicKey, signature, ...said }: Proof): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', decode(publicKey), 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, decode(signature), proofText(said));
  } catch {
    return false;
  }
}
