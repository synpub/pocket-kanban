import { t } from '../../i18n';
import { dismissLost } from '../../storage/shared';
import { readBlob } from '../../storage/blobs';
import type { Lost } from '../../sync/copies';
import { contentOf, groupLost, type LostFile } from '../../sync/lost-words';
import type { PageTools } from '../host';
import { textButton } from '../parts';
import { saveAs } from '../save-as';

const NO_ROOM: readonly string[] = ['full', 'files-full', 'too-large', 'limit'];

function reasonOf([first]: readonly Lost[]): string {
  const { name, why, refused } = first!;
  const board = name || t.org.said.aBoard;
  if (why === 'ended') return t.org.said.endedUnsaved(board);
  return NO_ROOM.includes(why ?? refused?.[0]?.why ?? '') ? t.org.said.lostFull(board) : t.org.said.lost(board);
}

/**
 * The changes that did not reach the server: what the person wrote stays in sight until they have copied it (F2-263).
 * `told`: that the board is gone.
 */
export function showLost(lost: readonly Lost[], { attempt, keep, show }: Pick<PageTools, 'attempt' | 'keep' | 'show'>, told = false): void {
  const save = ({ sha, name }: LostFile): void => void attempt(async () => {
    const content = await readBlob(sha);
    if (content) saveAs(content, name);
    else show(t.files.missing);
  });
  for (const group of groupLost(lost)) {
    const { texts, files } = contentOf(group);
    const dismiss = (): void => void attempt(() => dismissLost(group.map(({ n }) => n)));
    if (texts.length + files.length) {
      keep(reasonOf(group), texts, dismiss, files.map((file) => textButton(t.org.said.saveFile(file.name), () => save(file), 'small')));
      continue;
    }
    // Nothing to copy: cards moved, labels, and so on.
    const name = group[0]!.name || t.org.said.aBoard;
    if (group[0]!.why !== 'ended') show(t.org.said.lostSimple(name));
    else if (!told) show(t.org.said.ended(name));
    dismiss();
  }
}
