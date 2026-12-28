import { fileSettings, type FileSettings } from '../core/files/settings';
import type { Board } from './board';
import type { Files } from './files';
import type { Hash } from './hash';
import type { Org } from './org';

export interface Env {
  readonly ORG: DurableObjectNamespace<Org>;
  readonly BOARD: DurableObjectNamespace<Board>;
  readonly FILES: DurableObjectNamespace<Files>;
  readonly HASH: DurableObjectNamespace<Hash>;
  /** A secret, made by the CLI when it installs the server (F2-217). */
  readonly OPERATOR_KEY?: string;
  /** Where the files are kept, if not in the database (F2-272): written by the CLI. */
  readonly FILES_PLACE?: string;
  readonly FILES_LIMIT?: string;
  readonly FILES_BUCKET?: R2Bucket;
}

/** Secrets: one for each storage compatible with S3, as JSON. */
const STORAGE = 'FILES_STORAGE_';

export const filesIn = (env: Env): FileSettings => fileSettings({
  place: env.FILES_PLACE, limit: env.FILES_LIMIT,
  storages: Object.entries(env).flatMap(([name, value]) => (name.startsWith(STORAGE) && typeof value === 'string' ? [value] : [])),
});

/** There is only one. */
export const orgOf = ({ ORG }: Env): DurableObjectStub<Org> => ORG.get(ORG.idFromName('org'));
