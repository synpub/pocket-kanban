import { fileOp, formatSize, isPreviewable } from '../../board/files';
import { KanbanError, messageFor } from '../../errors';
import { t } from '../../i18n';
import type { BoardState, Card, FileRef } from '../../model/types';
import { prepareFile, type PreparedFile } from '../../storage/blobs';
import { confirmRemoval, showImage } from '../dialogs';
import { EDITS } from '../access';
import { el, isTyping } from '../dom';
import { icon } from '../icons';
import { KeyedList, type ItemView } from '../keyed';
import { working } from '../language-change';
import { iconButton, onlyToEdit } from '../parts';
import { saveAs } from '../save-as';
import { sectionBox, type CardContext, type Section } from './section';

export class Files implements Section {
  readonly element: HTMLElement;
  readonly #card: CardContext;
  readonly #list: KeyedList<FileRef>;
  readonly #adding = el('p', { class: 'none', text: t.files.adding, attrs: { hidden: true } });

  constructor(card: CardContext) {
    this.#card = card;
    const chooser = el('input', { attrs: { type: 'file', multiple: true, hidden: true, 'aria-label': t.files.toAdd }, on: { change: () => {
      void this.add([...chooser.files ?? []]);
      // So that choosing the same file again is a change.
      chooser.value = '';
    } } });
    const button = el('button', { class: 'button small', text: t.files.add, attrs: { type: 'button', ...EDITS }, on: { click: () => chooser.click() } });
    this.#list = new KeyedList(el('ul', { class: 'file-list' }), (file) => this.#fileView(file), () => button);
    this.element = sectionBox(t.files.title, [button], chooser, this.#list.element, this.#adding,
      el('p', { class: 'hint', text: t.files.hint, attrs: EDITS }));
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
    if (files.length) await working(() => this.#add(files));
  }

  async #add(files: readonly File[]): Promise<void> {
    this.#adding.hidden = false;
    const ready: { file: File; content: PreparedFile }[] = [];
    const tooLarge: string[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        ready.push({ file, content: await prepareFile(file) });
      } catch (error) {
        if (error instanceof KanbanError && error.code === 'file-too-large') tooLarge.push(file.name);
        else errors.push(t.files.failed(file.name, messageFor(error)));
      }
    }
    const card = this.#card;
    const saved = !ready.length || await card.change(() => ready.map(({ file, content }) => fileOp(card.id, file, content)), ready.map(({ content }) => content));
    this.#adding.hidden = true;
    if (tooLarge.length) errors.push(t.files.tooLarge(t.quoteAll(tooLarge), tooLarge.length));
    // Said again, because this message takes the place of the one with the reason.
    if (!saved && errors.length) errors.unshift(t.files.othersNotSaved);
    if (errors.length) card.show(errors.join(' '));
    else if (saved) card.say(t.files.added(ready.length));
  }

  #fileView(file: FileRef): ItemView<FileRef> {
    const card = this.#card;
    const { id, name, mime, size, sha } = file;
    let address: string | null = null;
    let gone = false;
    const preview = el('span', { class: 'preview' }, icon('file'));
    const download = async (): Promise<void> => {
      const blob = await card.file(sha);
      if (blob) saveAs(blob, name);
      else card.show(t.files.missing);
    };
    const showPreview = async (): Promise<void> => {
      const blob = await card.file(sha);
      if (!blob || gone) return;
      address = URL.createObjectURL(new Blob([blob], { type: mime }));
      const image = el('img', { attrs: { src: address, alt: '' } });
      const button = el('button', { class: 'preview', attrs: { type: 'button', 'aria-label': t.files.open(name) }, on: { click: () => { if (address) showImage(name, address); } } }, image);
      // It says it is an image, but it is not, or it is damaged.
      image.addEventListener('error', () => button.replaceWith(preview));
      preview.replaceWith(button);
    };
    const remove = async (): Promise<void> => {
      if (!await confirmRemoval(t.files.remove(name), t.files.removeText, t.buttons.remove)) return;
      if (await card.change(() => [{ t: 'file.remove', card: card.id, id }])) card.offerUndo(t.files.removed(name));
    };
    const report = (error: unknown): void => card.show(messageFor(error));
    if (isPreviewable(mime)) showPreview().catch(report);
    return {
      element: el('li', {}, preview, el('div', { class: 'file-name' }, el('span', { text: name }), el('span', { class: 'when', text: formatSize(size) })),
        iconButton('download', t.files.download(name), () => void download().catch(report)),
        onlyToEdit(iconButton('close', t.removeIt(name), () => void remove()))),
      // A file never changes: only the whole of it can be removed.
      update: () => undefined,
      destroy: () => {
        gone = true;
        if (address) URL.revokeObjectURL(address);
      },
    };
  }
}
