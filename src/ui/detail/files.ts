import { fileOp, formatSize, isPreviewable } from '../../board/files';
import { KanbanError, messageFor } from '../../errors';
import type { BoardState, Card, FileRef } from '../../model/types';
import { prepareFile, readBlob, type PreparedFile } from '../../storage/blobs';
import { confirmAction, showImage } from '../dialogs';
import { el, isTyping } from '../dom';
import { icon } from '../icons';
import { KeyedList, type ItemView } from '../keyed';
import { iconButton, plural } from '../parts';
import { sectionBox, type CardContext, type Section } from './section';

const MISSING = 'The content of this file is missing.';

/** As unknown content, so that Chrome saves it and never opens it here. */
async function download({ sha, name }: FileRef): Promise<boolean> {
  const blob = await readBlob(sha);
  if (!blob) return false;
  const address = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  el('a', { attrs: { href: address, download: name } }).click();
  // The download has its own copy by then.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
  return true;
}

export class Files implements Section {
  readonly element: HTMLElement;
  readonly #card: CardContext;
  readonly #list: KeyedList<FileRef>;
  readonly #adding = el('p', { class: 'none', text: 'Adding…', attrs: { hidden: true } });

  constructor(card: CardContext) {
    this.#card = card;
    const chooser = el('input', { attrs: { type: 'file', multiple: true, hidden: true, 'aria-label': 'Files to add' }, on: { change: () => {
      void this.add([...chooser.files ?? []]);
      // So that choosing the same file again is a change.
      chooser.value = '';
    } } });
    const button = el('button', { class: 'button small', text: 'Add files…', attrs: { type: 'button' }, on: { click: () => chooser.click() } });
    this.#list = new KeyedList(el('ul', { class: 'file-list' }), (file) => this.#fileView(file), () => button);
    this.element = sectionBox('Files', [button], chooser, this.#list.element, this.#adding,
      el('p', { class: 'hint', text: 'You can also drop files here, or paste them. Up to 20 MB each.' }));
  }

  update(_: BoardState, card: Card): void {
    this.#list.render(card.files);
  }

  destroy(): void {
    this.#list.destroy();
  }

  /** Files pasted together with text are only another form of it, unless there is nowhere to paste text. */
  onPaste(event: ClipboardEvent): void {
    const files = [...event.clipboardData?.files ?? []];
    if (!files.length || (isTyping(event.target) && event.clipboardData!.types.includes('text/plain'))) return;
    event.preventDefault();
    void this.add(files);
  }

  async add(files: readonly File[]): Promise<void> {
    if (!files.length) return;
    this.#adding.hidden = false;
    const ready: { file: File; content: PreparedFile }[] = [];
    const tooLarge: string[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        ready.push({ file, content: await prepareFile(file) });
      } catch (error) {
        if (error instanceof KanbanError && error.code === 'file-too-large') tooLarge.push(`“${file.name}”`);
        else errors.push(`“${file.name}”: ${messageFor(error)}`);
      }
    }
    const card = this.#card;
    const saved = !ready.length || await card.change(() => ready.map(({ file, content }) => fileOp(card.id, file, content)), ready.map(({ content }) => content));
    this.#adding.hidden = true;
    if (tooLarge.length) errors.push(`Not added, because larger than 20 MB: ${tooLarge.join(', ')}.`);
    // Said again, because this message takes the place of the one with the reason.
    if (!saved && errors.length) errors.unshift('The other files could not be saved.');
    if (errors.length) card.show(errors.join(' '));
    else if (saved) card.say(`${plural(ready.length, 'file')} added`);
  }

  #fileView(file: FileRef): ItemView<FileRef> {
    const card = this.#card;
    const { id, name, mime, size, sha } = file;
    let address: string | null = null;
    let gone = false;
    const preview = el('span', { class: 'preview' }, icon('file'));
    const showPreview = async (): Promise<void> => {
      const blob = await readBlob(sha);
      if (!blob || gone) return;
      address = URL.createObjectURL(new Blob([blob], { type: mime }));
      const image = el('img', { attrs: { src: address, alt: '' } });
      const button = el('button', { class: 'preview', attrs: { type: 'button', 'aria-label': `Open ${name}` }, on: { click: () => { if (address) showImage(name, address); } } }, image);
      // It says it is an image, but it is not, or it is damaged.
      image.addEventListener('error', () => button.replaceWith(preview));
      preview.replaceWith(button);
    };
    const remove = async (): Promise<void> => {
      if (!await confirmAction(`Remove “${name}”?`, 'You can undo this for 30 days. Then its content is deleted.', 'Remove')) return;
      if (await card.change(() => [{ t: 'file.remove', card: card.id, id }])) card.offerUndo(`“${name}” removed`);
    };
    const report = (error: unknown): void => card.show(messageFor(error));
    if (isPreviewable(mime)) showPreview().catch(report);
    return {
      element: el('li', {}, preview, el('div', { class: 'file-name' }, el('span', { text: name }), el('span', { class: 'when', text: formatSize(size) })),
        iconButton('download', `Download ${name}`, () => { download(file).then((found) => { if (!found) card.show(MISSING); }).catch(report); }),
        iconButton('close', `Remove ${name}`, () => void remove())),
      // A file never changes: only the whole of it can be removed.
      update: () => undefined,
      destroy: () => {
        gone = true;
        if (address) URL.revokeObjectURL(address);
      },
    };
  }
}
