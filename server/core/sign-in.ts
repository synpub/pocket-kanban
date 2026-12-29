import { isDeviceOf } from './devices';
import type { Input } from './input';
import { COSTS } from './pace';
import { acceptPassword, checkNicknameIn, normalPassword } from './passwords';
import type { Db, Services } from './ports';
import { Refused, type RefusedCode } from './refused';
import { attempt, type Client } from './throttle';
import { findUser, removeUser, setNickname, setPassword, type User } from './users';

interface Known { readonly id: string; readonly password: string }

const knownAs = (db: Db, nickname: string): Known | null =>
  db.all<Known>('SELECT id, password FROM users WHERE nickname = ? AND removed_at IS NULL', nickname)[0] ?? null;

/** Checks a password without telling whether the nickname exists, and slowing down who tries many (F2-237). */
async function checkPassword({ db, hasher, now, pace }: Services, nickname: string, password: string, client: Client, wrong: RefusedCode): Promise<Known> {
  const known = knownAs(db, nickname);
  const trying = attempt(db, nickname, client, known !== null && isDeviceOf(db, known.id, client.device, now()), now());
  let right: boolean;
  try {
    // Also who knows it: checking a password takes much more than anything else.
    pace.take(`password ${nickname}`, COSTS.password);
    right = await hasher.verify(normalPassword(password), known?.password ?? null);
  } catch (error) {
    trying.forget();
    throw error;
  }
  // In the meantime the person may have been removed, or have changed the password.
  const still = knownAs(db, nickname);
  if (!right || !known || still?.id !== known.id || still.password !== known.password) throw new Refused(wrong);
  trying.succeed();
  return known;
}

export async function signIn(services: Services, { nickname, password }: Input<'signIn'>, client: Client): Promise<User> {
  const { id } = await checkPassword(services, nickname, password, client, 'wrong-sign-in');
  return findUser(services.db, id)!;
}

/** Who is changing how they sign in. */
export interface Owner {
  readonly user: User;
  readonly session: string;
  readonly client: Client;
  /** Whether the session still exists: it may end while a password is being hashed. */
  readonly isOpen: () => boolean;
}

/** A browser left open is not enough for what would keep its owner out. */
async function confirm(services: Services, { user, client, isOpen }: Owner, password: string): Promise<void> {
  await checkPassword(services, user.nickname, password, client, 'wrong-password');
  if (!isOpen()) throw new Refused('signed-out');
}

/** The other sessions of the same person end. */
export async function changePassword(services: Services, owner: Owner, { current, password }: Input<'password'>): Promise<void> {
  const accepted = acceptPassword(password, owner.user.nickname);
  await confirm(services, owner, current);
  const hash = await services.hasher.hash(accepted);
  services.db.transaction(() => {
    if (!owner.isOpen()) throw new Refused('signed-out');
    setPassword(services.db, owner.user, hash, owner.session);
  });
}

export async function changeNickname(services: Services, owner: Owner, { nickname, password }: Input<'nickname'>): Promise<User> {
  await confirm(services, owner, password);
  checkNicknameIn(password, nickname);
  return setNickname(services.db, owner.user.id, nickname);
}

export async function leave(services: Services, owner: Owner, { password }: Input<'leave'>): Promise<void> {
  await confirm(services, owner, password);
  removeUser(services.db, owner.user.id, false, services.now());
}
