import { createPrivateKey, createPublicKey } from 'node:crypto';
import * as v from 'valibot';
import { inOrder } from '../../../src/org/notices';
import { readKinds } from '../notices';
import { isReady } from '../setup';
import type { Db } from '../ports';
import { Refused } from '../refused';
import { textOf, type Bytes } from '../streams';
import { OrgSchema, type OrgBackup } from './format';

/** In bytes. */
const ORG = 5_000_000;

/** Sessions, invitations, links, notices, system notifications and the browsers already seen are not in it (F2-215). */
export function backUpOrg(db: Db): OrgBackup {
  if (!isReady(db)) throw new Refused('not-found');
  const org = db.all<Pick<OrgBackup, 'id' | 'publicKey' | 'privateKey' | 'name' | 'description'>>('SELECT id, public_key AS publicKey, private_key AS privateKey, name, description FROM org')[0]!;
  const users = db.all<Omit<OrgBackup['users'][number], 'erased'> & { erased: number }>(`SELECT id, first_name AS firstName, last_name AS lastName, nickname, password, role,
    created_at AS createdAt, removed_at AS removedAt, erased FROM users ORDER BY created_at, id`);
  return {
    ...org,
    users: users.map((user) => ({ ...user, erased: user.erased === 1 })),
    boards: [...db.all<OrgBackup['boards'][number]>('SELECT id, name, description, color, created_at AS createdAt, created_by AS createdBy FROM boards ORDER BY created_at, id')],
    access: [...db.all<OrgBackup['access'][number]>('SELECT user, board, rights FROM access ORDER BY user, board')],
    wishes: db.all<{ user: string; board: string; kinds: string }>('SELECT user, board, kinds FROM wishes ORDER BY user, board').map((one) => ({ ...one, kinds: [...readKinds(one.kinds)] })),
  };
}

function isPair(publicKey: string, privateKey: string): boolean {
  try {
    const key = createPublicKey(createPrivateKey({ key: Buffer.from(privateKey, 'base64url'), format: 'der', type: 'pkcs8' }));
    return key.asymmetricKeyType === 'ed25519' && key.export({ format: 'der', type: 'spki' }).toString('base64url') === publicKey;
  } catch {
    return false;
  }
}

const isEmpty = (db: Db): boolean => !isReady(db) && !db.all('SELECT 1 FROM users LIMIT 1').length && !db.all('SELECT 1 FROM boards LIMIT 1').length;

/** Only on a server that nobody has set up. */
export function mustBeEmpty(db: Db): void { if (!isEmpty(db)) throw new Refused('not-allowed'); }

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The last step: from here on, people can sign in. The boards must be here already. */
export async function restoreOrg(db: Db, content: Bytes, isHere: (board: string) => Promise<boolean>): Promise<void> {
  const parsed = v.safeParse(OrgSchema, parse(await textOf(content, ORG)), { abortEarly: true });
  if (!parsed.success || !isPair(parsed.output.publicKey, parsed.output.privateKey)) throw new Refused('invalid');
  const { users, boards, access, wishes, ...org } = parsed.output;
  // Not after having asked all the boards.
  mustBeEmpty(db);
  if (!(await Promise.all(boards.map(({ id }) => isHere(id)))).every(Boolean)) throw new Refused('wrong-content');
  db.transaction(() => {
    // Meanwhile somebody may have set it up.
    mustBeEmpty(db);
    db.all('UPDATE org SET id = ?, public_key = ?, private_key = ?, name = ?, description = ?', org.id, org.publicKey, org.privateKey, org.name, org.description);
    db.all('DELETE FROM setup_token');
    for (const { id, firstName, lastName, nickname, password, role, createdAt, removedAt, erased } of users) {
      db.all('INSERT INTO users (id, first_name, last_name, nickname, password, role, created_at, removed_at, erased) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, firstName, lastName, nickname, password, role, createdAt, removedAt, Number(erased));
    }
    // Not told yet: they will learn from here who can see them.
    for (const { id, name, description, color, createdAt, createdBy } of boards) {
      db.all('INSERT INTO boards (id, name, description, color, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)', id, name, description, color, createdAt, createdBy);
    }
    for (const { user, board, rights } of access) db.all('INSERT INTO access (user, board, rights) VALUES (?, ?, ?)', user, board, rights);
    for (const { user, board, kinds } of wishes) db.all('INSERT INTO wishes (user, board, kinds) VALUES (?, ?, ?)', user, board, inOrder(kinds).join(' '));
  });
}
