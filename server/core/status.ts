import type { Services } from './ports';
import { orgInfo } from './org';
import { spaceInfo, type SpaceInfo } from './space';
import { isReady } from './setup';
import { countUsers } from './users';

/** For the CLI (F2-216). */
export interface ServerStatus {
  readonly version: string;
  /** Null until the first admin has signed up. */
  readonly org: string | null;
  readonly users: number;
  readonly boards: number;
  readonly space: Pick<SpaceInfo, 'server' | 'files'>;
}

export function serverStatus({ db, version, files: settings }: Pick<Services, 'db' | 'version' | 'files'>): ServerStatus {
  const { server, files, boards } = spaceInfo(db, settings);
  return { version, org: isReady(db) ? orgInfo(db).name : null, users: countUsers(db), boards: boards.length, space: { server, files } };
}
