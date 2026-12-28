import { COMMON_PASSWORDS } from './common-passwords';
import { ORG_LIMITS } from './limits';

/** With fewer than these it is something like "aaaaaaaaaa" or "1212121212". */
const DIFFERENT = 4;
const MARK = 8;
const common = new Set(COMMON_PASSWORDS.match(/.{8}/g));

/** The same letter can be typed in several ways, depending on the keyboard: they must all be the same password. */
export const normalPassword = (typed: string): string => typed.normalize('NFKC');

/** What the server refuses, to be known also by the forms. They get a normal password, and a normal nickname. */
export const isShort = (password: string): boolean => [...password].length < ORG_LIMITS.shortestPassword;
export const isLong = (password: string): boolean => [...password].length > ORG_LIMITS.longestPassword;
export const isVaried = (password: string): boolean => new Set(password.toLowerCase()).size >= DIFFERENT;
export const contains = (password: string, nickname: string): boolean => password.toLowerCase().includes(nickname);
/** The SHA-256, in hexadecimal, is that of the password in small letters: each platform computes it in its own way. */
export const isCommonDigest = (digest: string): boolean => common.has(digest.slice(0, MARK));
