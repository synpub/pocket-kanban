import { t } from './i18n';

export type ErrorCode = 'not-found' | 'invalid-op' | 'limit' | 'missing-file' | 'file-too-large' | 'storage-full' | 'outdated' | 'storage'
  | 'not-a-board' | 'damaged-file' | 'newer-file' | 'too-large-for-a-file';

export class KanbanError extends Error {
  constructor(readonly code: ErrorCode, options?: ErrorOptions) {
    super(t.errors[code], options);
    this.name = 'KanbanError';
  }
}

export function messageFor(error: unknown): string {
  if (error instanceof KanbanError) return error.message;
  console.error('[Pocket Kanban]', error);
  return t.errors.unknown;
}
