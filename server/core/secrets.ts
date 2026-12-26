import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256 random bits, that can go in a link or in a cookie. */
export const newSecret = (): string => randomBytes(32).toString('base64url');

/** What the database keeps in place of a secret. No salt is needed: nobody can guess 256 random bits. */
export const digest = (secret: string): string => createHash('sha256').update(secret).digest('hex');

export const sameSecret = (a: string, b: string): boolean => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
