import { contains, isCommonDigest, isLong, isShort, isVaried, normalPassword } from '../../src/org/password-rules';
import { Refused } from './refused';
import { digest } from './secrets';

export { normalPassword } from '../../src/org/password-rules';

/** To be checked when either of them changes. */
export function checkNicknameIn(password: string, nickname: string): void {
  if (contains(normalPassword(password), nickname)) throw new Refused('password-has-nickname');
}

/** The password as it has to be hashed. */
export function acceptPassword(typed: string, nickname: string): string {
  const password = normalPassword(typed);
  if (isShort(password)) throw new Refused('weak-password');
  if (isLong(password)) throw new Refused('password-too-long');
  if (!isVaried(password) || isCommonDigest(digest(password.toLowerCase()))) throw new Refused('common-password');
  checkNicknameIn(password, nickname);
  return password;
}
