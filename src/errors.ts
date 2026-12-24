export type ErrorCode = 'not-found' | 'invalid-op' | 'limit' | 'missing-file' | 'file-too-large' | 'storage-full' | 'outdated' | 'storage';

const MESSAGES: Record<ErrorCode, string> = {
  'not-found': 'This board no longer exists.',
  'invalid-op': 'This change is no longer possible. The board may have changed in another tab.',
  'limit': 'There is no room for more here. Remove something you do not need, and try again.',
  'missing-file': 'The file could not be read. Try adding it again.',
  'file-too-large': 'The file is larger than 20 MB.',
  'storage-full': 'There is no space left, so the change was not saved. Free some space on your disk, or delete some attachments.',
  'outdated': 'Pocket Kanban has been updated. Reload this page to go on.',
  'storage': 'The change could not be saved. Please try again.',
};

export class KanbanError extends Error {
  constructor(readonly code: ErrorCode, options?: ErrorOptions) {
    super(MESSAGES[code], options);
    this.name = 'KanbanError';
  }
}

export function messageFor(error: unknown): string {
  if (error instanceof KanbanError) return error.message;
  console.error('[Pocket Kanban]', error);
  return 'Something went wrong. Please try again.';
}
