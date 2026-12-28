import { formatMoment } from '../../board/dates';
import { FIELD, type Drafts } from '../../board/drafts';
import type { Mentionable } from '../../board/mentions';
import { t } from '../../i18n';
import { newId } from '../../model/ids';
import { LIMITS } from '../../model/limits';
import type { BoardState, Card, Comment } from '../../model/types';
import { confirmAction, confirmRemoval } from '../dialogs';
import { EDITS, isReading } from '../access';
import { el, mayFocus } from '../dom';
import { KeyedList, type ItemView } from '../keyed';
import { markdown } from '../markdown';
import { markMentions, mentionedIn, peopleToMention } from '../mentions';
import { authorName } from '../names';
import { textButton } from '../parts';
import { RichText } from '../rich/rich-text';
import { sectionBox, type CardContext, type Section } from './section';

interface WriterOptions {
  readonly label: string;
  readonly action: string;
  readonly drafts: Drafts;
  /** Its name among the drafts. */
  readonly field: string;
  /** What it starts from, if there is no draft. */
  readonly value?: string;
  /** Tells whether the text was saved: only then the field is emptied. */
  readonly send: (text: string, base: string, plain: string) => Promise<boolean>;
  readonly people?: (() => Promise<readonly Mentionable[]>) | undefined;
  readonly onCancel?: () => void;
  readonly show: CardContext['show'];
}

/** An editor for a comment, saved only when the user says so. */
function writer({ label, action, drafts, field, value = '', send, people, onCancel, show }: WriterOptions): { element: HTMLElement; editor: RichText } {
  const draft = drafts.get(field);
  const base = draft?.base ?? value;
  let busy = false;
  const keep = (): void => drafts.set(field, editor.value.trim() && editor.value !== base ? { text: editor.value, base } : null);
  const submit = async (): Promise<void> => {
    const text = editor.value.toWellFormed().trim();
    if (!text || busy) return;
    busy = true;
    const typed = editor.value;
    if (await send(text, base, editor.plain)) {
      if (editor.value === typed) editor.value = '';
      keep();
    }
    busy = false;
  };
  const editor = new RichText({ label, placeholder: label, maxLength: LIMITS.comment, onInput: keep, onTooLong: () => show(t.tooLong(LIMITS.comment)), ...(people ? { people } : {}) });
  const onKey = (event: KeyboardEvent): void => {
    // The address of a link is in a form of its own.
    if (event.isComposing || (event.target as Element).closest('.rich-link')) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  };
  const element = el('div', { class: 'writer', on: { keydown: onKey } }, editor.element,
    el('div', { class: 'row' }, textButton(action, () => void submit(), 'primary'), ...(onCancel ? [textButton(t.buttons.cancel, onCancel)] : [])));
  editor.value = draft?.text ?? value;
  return { element, editor };
}

export class Comments implements Section {
  readonly element: HTMLElement;
  readonly #card: CardContext;
  readonly #list: KeyedList<Comment>;
  readonly #editors = new Set<RichText>();
  /** For who can only read: the others see where to write. */
  readonly #none = el('p', { class: 'none', text: t.org.noComments });
  #state: BoardState | null = null;

  constructor(card: CardContext) {
    this.#card = card;
    const { element, editor } = writer({
      show: card.show, label: t.comments.write, action: t.comments.send, drafts: card.drafts, field: FIELD.comment,
      people: this.#people,
      send: (text, _, plain) => card.change((state) => [{ t: 'comment.add', card: card.id, id: newId(), text, ...this.#mentions(state, plain) }]),
    });
    this.#list = new KeyedList(el('ol', { class: 'comment-list' }), (comment) => this.#commentView(comment), () => editor);
    this.#editors.add(editor);
    element.dataset.edits = EDITS['data-edits'];
    this.element = sectionBox(t.comments.title, [], this.#list.element, this.#none, element);
  }

  get #people(): WriterOptions['people'] { return peopleToMention(this.#card, () => this.#state!); }

  #mentions(state: BoardState, plain: string): { mentions?: string[] } {
    const { people, me } = this.#card;
    return people ? { mentions: [...mentionedIn(plain, state, me)] } : {};
  }

  update(state: BoardState, card: Card): void {
    this.#state = state;
    this.#none.hidden = !isReading() || card.comments.length > 0;
    this.#list.render(card.comments);
  }

  destroy(): void {
    for (const editor of this.#editors) editor.destroy();
  }

  #commentView(first: Comment): ItemView<Comment> {
    const card = this.#card;
    const { id } = first;
    let comment: Comment | null = null;
    const field = FIELD.editedComment(id);
    const when = el('span', { class: 'when' });
    const text = el('div', { class: 'written' });
    const edit = textButton(t.buttons.edit, () => open().focus(), 'small');
    const author = el('strong');
    const tools = el('span', { class: 'tools', attrs: EDITS }, edit, textButton(t.buttons.delete, () => void remove(), 'small'));
    const body = el('div', {}, text);
    let editor: RichText | null = null;
    const close = (): void => {
      const focus = mayFocus(body);
      tools.hidden = false;
      body.replaceChildren(text);
      drop();
      if (focus) edit.focus();
    };
    const drop = (): void => {
      if (!editor) return;
      this.#editors.delete(editor);
      editor.destroy();
      editor = null;
    };
    const open = (): RichText => {
      const { element, editor: opened } = writer({
        show: card.show,
        label: t.comments.editing, action: t.buttons.save, onCancel: () => { card.drafts.set(field, null); close(); },
        drafts: card.drafts, field, value: comment!.text,
        people: this.#people,
        send: async (changed, base, plain) => {
          const now = comment!.text;
          // Not touched here: nothing to save, whatever happened to it in another tab.
          const same = changed === base || changed === now;
          if (!same && now !== base && !await confirmAction(t.comments.replace, t.comments.replaceText(now), t.buttons.replace)) return false;
          const saved = same || await card.change((state) => [{ t: 'comment.set', card: card.id, id, text: changed, ...this.#mentions(state, plain) }]);
          if (saved && element.isConnected) close();
          return saved;
        },
      });
      tools.hidden = true;
      body.replaceChildren(element);
      this.#editors.add(opened);
      editor = opened;
      return opened;
    };
    const remove = async (): Promise<void> => {
      if (!await confirmRemoval(t.comments.delete, t.comments.deleteText, t.buttons.delete)) return;
      if (await card.change(() => [{ t: 'comment.remove', card: card.id, id }])) card.offerUndo(t.comments.deleted);
    };
    return {
      destroy: drop,
      element: el('li', {}, el('div', { class: 'comment-head' }, author, when, tools), body),
      update: (next) => {
        author.textContent = authorName(this.#state!, next.author, card.me);
        // Nobody writes in the name of somebody else.
        edit.hidden = next.author !== card.me;
        when.textContent = formatMoment(next.at) + (next.editedAt ? t.comments.edited : '');
        // The same elements for the same text: there may be a selection, or the focus, in it.
        if (next === comment) return;
        const opening = !comment;
        if (next.text !== comment?.text) text.replaceChildren(card.me === null ? markdown(next.text) : markMentions(markdown(next.text), this.#state!));
        comment = next;
        // Being edited when the card was closed.
        if (opening && !isReading() && card.drafts.get(field)) open();
      },
    };
  }
}
