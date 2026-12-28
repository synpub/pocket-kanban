import { createHash } from 'node:crypto';
import { version } from '../package.json';
import { BOARD_SCHEMA } from '../server/core/board/schema';
import { FILES_SCHEMA } from '../server/core/files/keeper';
import { ORG_SCHEMA } from '../server/core/schema';
import { PROTOCOL } from '../src/sync/protocol';
import type { Version } from './release';

/** To increase when the content of what is saved changes, and the version before could not read it, though the tables are the same. */
const CONTENT = 1;

/** What a version says about itself. Any change to the tables counts: the version before does not know the new ones. */
export const about = (classes: readonly string[], node: string): Version => ({
  version, protocol: PROTOCOL, classes: [...classes].sort(), node,
  data: createHash('sha256').update(JSON.stringify([CONTENT, ORG_SCHEMA, BOARD_SCHEMA, FILES_SCHEMA])).digest('hex').slice(0, 16),
});
