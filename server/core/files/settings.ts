import * as v from 'valibot';
import { SERVER_LIMITS } from '../limits';
import { HERE } from './place';
import { S3Schema, type S3Settings } from './s3';

/** How the files are kept, as each platform reads it from its own settings. The CLI writes them (F2-272). */
export interface FileSettings {
  /** Where new files go. */
  readonly place: string;
  /** In bytes, for all of them. */
  readonly limit: number;
  readonly storages: readonly S3Settings[];
}

/** So that nobody pays without having chosen to (F2-274). */
export const OUTSIDE_LIMIT = 10_000_000_000;

function parseStorage(text: string): S3Settings {
  const result = v.safeParse(v.pipe(v.string(), v.parseJson(), S3Schema), text);
  // What is written there is a secret: it is not repeated.
  if (!result.success) throw new Error('The settings of the storage are not valid');
  return result.output;
}

/** Each storage is a text of its own, so that one can be added without knowing the keys of the others. */
export function fileSettings({ place = HERE, limit = '', storages = [] }: { readonly place?: string | undefined; readonly limit?: string | undefined; readonly storages?: readonly string[] }): FileSettings {
  return {
    place, storages: storages.map(parseStorage),
    limit: place === HERE ? SERVER_LIMITS.filesSpace : /^\d{1,15}$/.test(limit) ? Number(limit) : OUTSIDE_LIMIT,
  };
}
export const DEFAULT_FILES: FileSettings = fileSettings({});
