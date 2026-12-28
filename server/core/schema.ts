import type { Db } from './ports';

export type Migrations = readonly (readonly string[])[];

/** Never change a migration already published: add another. */
export const ORG_SCHEMA: Migrations = [[
  `CREATE TABLE org (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    id TEXT NOT NULL, public_key TEXT NOT NULL, private_key TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT ''
  ) STRICT`,
  `CREATE TABLE setup_token (one INTEGER PRIMARY KEY CHECK (one = 1), secret TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT`,
  // Who is removed stays, with neither nickname nor password: their name is on what they did.
  `CREATE TABLE users (
    id TEXT PRIMARY KEY, first_name TEXT NOT NULL, last_name TEXT NOT NULL,
    nickname TEXT UNIQUE, password TEXT, role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    created_at INTEGER NOT NULL, removed_at INTEGER, erased INTEGER NOT NULL DEFAULT 0,
    CHECK ((removed_at IS NULL) = (nickname IS NOT NULL AND password IS NOT NULL))
  ) STRICT, WITHOUT ROWID`,
  `CREATE TABLE sessions (
    secret TEXT PRIMARY KEY, id TEXT NOT NULL, user TEXT NOT NULL REFERENCES users (id),
    browser TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
  'CREATE INDEX sessions_user ON sessions (user)',
  `CREATE TABLE boards (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, color TEXT, created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL REFERENCES users (id),
    -- Goes up when who can use it changes, or how they are called. The board itself has been told up to the other one.
    version INTEGER NOT NULL DEFAULT 1, told INTEGER NOT NULL DEFAULT 0,
    -- Up to which of its changes the name, the description and the color are.
    copied INTEGER NOT NULL DEFAULT 0,
    -- How much room it takes, as it said the last time: in its database, and what is on it now.
    bytes INTEGER NOT NULL DEFAULT 0, characters INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`,
  // Admins are not here: they can do everything on all of them.
  `CREATE TABLE access (
    user TEXT NOT NULL REFERENCES users (id), board TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    rights TEXT NOT NULL CHECK (rights IN ('edit', 'read')), PRIMARY KEY (user, board)
  ) STRICT, WITHOUT ROWID`,
  'CREATE INDEX access_board ON access (board)',
  `CREATE TABLE invitations (
    id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, first_name TEXT NOT NULL, last_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')), created_by TEXT NOT NULL REFERENCES users (id),
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
  `CREATE TABLE invitation_boards (
    invitation TEXT NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
    board TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    rights TEXT NOT NULL CHECK (rights IN ('edit', 'read')), PRIMARY KEY (invitation, board)
  ) STRICT, WITHOUT ROWID`,
  'CREATE INDEX invitation_boards_board ON invitation_boards (board)',
  // One for each person. Once used it stays, without its secret, so that the admin sees it.
  `CREATE TABLE resets (
    user TEXT PRIMARY KEY REFERENCES users (id), secret TEXT UNIQUE, created_by TEXT NOT NULL REFERENCES users (id),
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
  ) STRICT, WITHOUT ROWID`,
  // On which boards each session has opened a connection, and which sessions have ended since: the boards must know.
  `CREATE TABLE connections (session TEXT NOT NULL, board TEXT NOT NULL, PRIMARY KEY (session, board)) STRICT, WITHOUT ROWID`,
  `CREATE TABLE ended (board TEXT NOT NULL, session TEXT NOT NULL, PRIMARY KEY (board, session)) STRICT, WITHOUT ROWID`,
  `CREATE TRIGGER session_ended AFTER DELETE ON sessions BEGIN
    INSERT OR IGNORE INTO ended (board, session) SELECT board, session FROM connections WHERE session = OLD.id;
    UPDATE boards SET version = version + 1 WHERE id IN (SELECT board FROM connections WHERE session = OLD.id);
    DELETE FROM connections WHERE session = OLD.id;
  END`,
  // Deleted here, but not yet where their content is.
  'CREATE TABLE deleted_boards (id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID',
  // In bytes, for each of the objects that keep the files: all of them, and what is in the database.
  'CREATE TABLE file_space (object TEXT PRIMARY KEY, bytes INTEGER NOT NULL, here INTEGER NOT NULL) STRICT, WITHOUT ROWID',
  // The browsers from which somebody has already signed in.
  `CREATE TABLE devices (
    secret TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users (id), used_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
  'CREATE INDEX devices_user ON devices (user)',
  `CREATE TABLE attempts (
    key TEXT PRIMARY KEY, failures INTEGER NOT NULL, next_at INTEGER NOT NULL, first_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
], [
  // Null for a page of the server. For an extension, the only origin from which the session is good.
  'ALTER TABLE sessions ADD COLUMN origin TEXT',
  `CREATE TABLE connection_codes (
    user TEXT PRIMARY KEY REFERENCES users (id), secret TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
], [
  // Local boards that somebody is copying here. They become boards only at the end.
  `CREATE TABLE copies (
    id TEXT PRIMARY KEY, created_by TEXT NOT NULL REFERENCES users (id), used_at INTEGER NOT NULL, bytes INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`,
], [
  // What each person was told (F2-282). `seq` is the number of the change, on its board.
  `CREATE TABLE notices (
    user TEXT NOT NULL REFERENCES users (id), at INTEGER NOT NULL, board TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    seq INTEGER NOT NULL, kind TEXT NOT NULL, author TEXT NOT NULL REFERENCES users (id), card TEXT NOT NULL, title TEXT NOT NULL,
    more INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user, at, board, seq, kind, card)
  ) STRICT, WITHOUT ROWID`,
  'CREATE INDEX notices_card ON notices (board, card)',
  // When the old ones were deleted the last time.
  'ALTER TABLE org ADD COLUMN tidied_at INTEGER NOT NULL DEFAULT 0',
  // What each person wants to be told about, only where it is not the usual: names between spaces.
  `CREATE TABLE wishes (
    user TEXT NOT NULL REFERENCES users (id), board TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE, kinds TEXT NOT NULL,
    PRIMARY KEY (user, board)
  ) STRICT, WITHOUT ROWID`,
  // With this the push services know that it is always the same server. It is made when somebody needs it.
  'CREATE TABLE push_key (one INTEGER PRIMARY KEY CHECK (one = 1), public_key TEXT NOT NULL, private_key TEXT NOT NULL) STRICT',
  // The browsers that want system notifications, and whether there is something to tell them (F2-285).
  `CREATE TABLE pushes (
    session TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users (id), endpoint TEXT NOT NULL UNIQUE, due INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`,
  // The sessions that have ended, until their lines are closed.
  'CREATE TABLE ended_sessions (id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID',
  `CREATE TRIGGER session_over AFTER DELETE ON sessions BEGIN
    DELETE FROM pushes WHERE session = OLD.id;
    INSERT OR IGNORE INTO ended_sessions (id) VALUES (OLD.id);
  END`,
], [
  // To know how many there are without reading the others.
  'CREATE INDEX notices_unread ON notices (user, at) WHERE read = 0',
], [
  // How many times in a row the push service of a browser has not answered.
  'ALTER TABLE pushes ADD COLUMN tries INTEGER NOT NULL DEFAULT 0',
], [
  // The boards know the nicknames too: they have to be told.
  'UPDATE boards SET version = version + 1',
]];

export function migrate(db: Db, migrations: Migrations): void {
  db.all('CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY) STRICT');
  const done = db.all<{ version: number | null }>('SELECT max(version) AS version FROM migrations')[0]?.version ?? 0;
  migrations.forEach((statements, index) => {
    const version = index + 1;
    if (version <= done) return;
    db.transaction(() => {
      for (const statement of statements) db.all(statement);
      db.all('INSERT INTO migrations (version) VALUES (?)', version);
    });
  });
}
