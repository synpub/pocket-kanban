import { ORG_LIMITS } from '../../src/org/limits';
import { COMMON_PASSWORDS } from './common-passwords';
import { Refused } from './refused';
import { digest } from './secrets';

/** With fewer than these it is something like "aaaaaaaaaa" or "1212121212". */
const DIFFERENT = 4;
const MARK = 8;

const common = new Set(COMMON_PASSWORDS.match(/.{8}/g));
const isCommon = (password: string): boolean => common.has(digest(password).slice(0, MARK)) || new Set(password).size < DIFFERENT;

/** The same letter can be typed in several ways, depending on the keyboard: they must all be the same password. */
export const normalPassword = (typed: string): string => typed.normalize('NFKC');

/** To be checked when either of them changes. */
export function checkNicknameIn(password: string, nickname: string): void {
  if (normalPassword(password).toLowerCase().includes(nickname)) throw new Refused('password-has-nickname');
}

/** The password as it has to be hashed. */
export function acceptPassword(typed: string, nickname: string): string {
  const password = normalPassword(typed);
  const length = [...password].length;
  if (length < ORG_LIMITS.shortestPassword) throw new Refused('weak-password');
  if (length > ORG_LIMITS.longestPassword) throw new Refused('password-too-long');
  if (isCommon(password.toLowerCase())) throw new Refused('common-password');
  checkNicknameIn(password, nickname);
  return password;
}
