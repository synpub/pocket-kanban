import { t } from './i18n';
import { ConnectError, OrgError } from './org/error';
import { Unreachable, type Trouble } from './sync/remote';

export type ErrorCode = 'not-found' | 'invalid-op' | 'limit' | 'missing-file' | 'file-too-large' | 'storage-full' | 'outdated' | 'storage' | 'read-only'
  | 'not-a-board' | 'damaged-file' | 'newer-file' | 'too-large-for-a-file';

export class KanbanError extends Error {
  constructor(readonly code: ErrorCode, options?: ErrorOptions) {
    super(t.errors[code], options);
    this.name = 'KanbanError';
  }
}

/** Why the server said no, in the words of the person. */
function refusalText({ code, field, retryAfter }: OrgError): string {
  if (code === 'too-many-attempts') return t.org.tooManyAttempts(retryAfter ?? 60);
  if (code === 'invalid' && field === 'nickname') return t.org.wrongNickname;
  const texts: Readonly<Partial<Record<string, string>>> = t.org.problems;
  return texts[code] ?? t.org.problems.failed;
}

function connectText({ code, org, person }: ConnectError): string {
  const { servers } = t.org;
  return code === 'other-person' ? servers.otherPerson(org, person)
    : { 'wrong-code': servers.wrongCode, 'used-code': servers.usedCode, 'no-access': servers.noAccess, 'impostor': servers.impostor, 'newer': servers.newer, 'older': servers.older }[code];
}

function troubleText(trouble: Trouble): string {
  const { problems } = t.org;
  const texts: Readonly<Record<Trouble, string>> = {
    'signed-out': problems['signed-out'], 'ended': problems['not-found'], 'outdated': t.errors.outdated, 'offline': problems.offline, 'server': problems.failed,
    'daily-limit': problems['daily-limit'],
  };
  return texts[trouble];
}

export function messageFor(error: unknown): string {
  if (error instanceof KanbanError) return error.message;
  if (error instanceof OrgError) return refusalText(error);
  if (error instanceof ConnectError) return connectText(error);
  if (error instanceof Unreachable) return troubleText(error.trouble);
  console.error('[Pocket Kanban]', error);
  return t.errors.unknown;
}
