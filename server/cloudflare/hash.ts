import { DurableObject } from 'cloudflare:workers';
import { argon2id, argon2Verify, setWASMModules } from 'argon2-wasm-edge';
import argon2WASM from 'argon2-wasm-edge/wasm/argon2.wasm';
import blake2bWASM from 'argon2-wasm-edge/wasm/blake2b.wasm';
import type { Hasher } from '../core/ports';
import type { Env } from './env';

setWASMModules({ argon2WASM, blake2bWASM });

/** Recommended by OWASP: 19 MiB, 2 rounds. The hash contains them, so that they can change without losing the old ones. */
const COST = { memorySize: 19 * 1024, iterations: 2, parallelism: 1 };
const SALT = 16;
const LENGTH = 32;

const hash = (password: string): Promise<string> =>
  argon2id({ password, salt: crypto.getRandomValues(new Uint8Array(SALT)), ...COST, hashLength: LENGTH, outputType: 'encoded' });

/**
 * Hashing takes about 60 ms: the free plan does not allow it in a Worker, and in the object of the Org it would stop
 * everybody else (F2-237). Here nothing is stored.
 */
export class Hash extends DurableObject<Env> implements Hasher {
  hash(password: string): Promise<string> { return hash(password); }

  async verify(password: string, known: string | null): Promise<boolean> {
    if (known !== null) return argon2Verify({ password, hash: known });
    await hash(password);
    return false;
  }
}

/** How many at the same time. */
const OBJECTS = 8;

/** The library refuses an empty password, and none is: it is simply wrong. */
export function hasherOn(objects: DurableObjectNamespace<Hash>): Hasher {
  const any = (): DurableObjectStub<Hash> => objects.get(objects.idFromName(`hash-${crypto.getRandomValues(new Uint8Array(1))[0]! % OBJECTS}`));
  return {
    hash: (password) => any().hash(password),
    verify: (password, known) => any().verify(password || ' ', known),
  };
}
