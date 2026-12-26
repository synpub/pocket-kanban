import type { Input } from './input';
import type { Db } from './ports';

export interface OrgInfo {
  readonly name: string;
  readonly description: string;
}

export const orgInfo = (db: Db): OrgInfo => db.all<OrgInfo>('SELECT name, description FROM org')[0]!;

export function changeOrg(db: Db, change: Input<'org'>): OrgInfo {
  const { name, description } = { ...orgInfo(db), ...change };
  db.all('UPDATE org SET name = ?, description = ?', name, description);
  return { name, description };
}
