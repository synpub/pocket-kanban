import type { NewsForOrg } from './board/ports';
import { LASTS } from './limits';
import { addNotices } from './notices';
import type { Services } from './ports';
import { askToPush } from './push';

/** What a board says has happened: it is written down, and then told to those who are waiting for it (F2-283, F2-285). */
export function hear({ db, now, lines, wakeAt }: Services, board: string, news: readonly NewsForOrg[]): void {
  const { told, fewer, push } = db.transaction(() => {
    const heard = addNotices(db, board, news, now());
    return { ...heard, push: askToPush(db, heard.told) };
  });
  lines.ring(new Set([...told, ...fewer]));
  if (push) wakeAt(now() + LASTS.gathering);
}
