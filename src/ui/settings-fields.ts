import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { cleanLine } from '../board/text';
import { t } from '../i18n';
import { COLORS, LIMITS } from '../model/limits';
import type { Color } from '../model/types';
import { MAX_NEW_COLUMNS, type NewColumn } from '../settings/settings';
import { el } from './dom';
import { countBefore, DropLine } from './drag';
import { iconButton, swatch, textButton } from './parts';

/** One of the settings on the page. */
export interface Field<T> {
  readonly element: HTMLElement;
  show(value: T): void;
  destroy?(): void;
}

export function choiceField<T extends string>(label: string, options: Readonly<Record<T, string>>, save: (value: T) => void): Field<T> {
  const input = el('select', { on: { change: () => save(input.value as T) } }, ...Object.entries<string>(options).map(([value, text]) => el('option', { text, attrs: { value } })));
  return { element: el('label', { class: 'field' }, el('span', { text: label }), input), show: (value) => { input.value = value; } };
}

export function switchField(label: string, save: (on: boolean) => void): Field<boolean> {
  const input = el('input', { attrs: { type: 'checkbox' }, on: { change: () => save(input.checked) } });
  return { element: el('label', { class: 'check-field' }, input, el('span', { text: label })), show: (on) => { input.checked = on; } };
}

export function colorField(label: string, save: (color: Color) => void): Field<Color> {
  const swatches = COLORS.map((color) => swatch('settings-color', color, () => save(color)));
  return {
    element: el('div', { class: 'field' }, el('span', { text: label }), el('div', { class: 'swatches', attrs: { role: 'radiogroup', 'aria-label': label } }, ...swatches)),
    show: (color) => { for (const input of swatches) input.checked = input.value === color; },
  };
}

const same = (a: readonly NewColumn[], b: readonly NewColumn[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Says which column each control of a row is for. */
function nameControls(row: Element, column: string): void {
  row.querySelector('[type=checkbox]')!.setAttribute('aria-label', t.settings.completedIn(column));
  const [handle, remove] = row.querySelectorAll('button');
  handle!.title = t.dragHandle;
  handle!.setAttribute('aria-label', t.moveWithArrows(column));
  remove!.title = t.buttons.remove;
  remove!.setAttribute('aria-label', t.removeIt(column));
}

/** The columns of a new board: their names, their order, and where cards are completed. */
export class ColumnsField implements Field<readonly NewColumn[]> {
  readonly #list = el('ul', { class: 'columns-field' });
  readonly #add = textButton(t.column.addColumn, () => { this.#save([...this.#columns, { name: t.settings.newColumn, done: false }]); this.#focus(this.#columns.length - 1, 'input'); }, 'small');
  readonly element = el('div', { class: 'part' }, this.#list, el('div', { class: 'row' }, this.#add));
  readonly #onSave: (columns: readonly NewColumn[]) => void;
  readonly #line = new DropLine();
  readonly #stop: () => void;
  #stopRows: readonly (() => void)[] = [];
  readonly #say: (text: string) => void;
  #columns: readonly NewColumn[] = [];
  /** Taking away the field being typed in would save it, in the place of what is there now. */
  #drawing = false;

  /** `say` is for screen readers. */
  constructor(save: (columns: readonly NewColumn[]) => void, say: (text: string) => void) {
    this.#onSave = save;
    this.#say = say;
    const target = (from: number, y: number): { readonly index: number; readonly before: Element | undefined } => {
      const others = [...this.#list.querySelectorAll('li')].toSpliced(from, 1);
      const index = countBefore(others, (box) => box.top + box.height / 2 < y);
      return { index, before: others[index] };
    };
    this.#stop = dropTargetForElements({
      element: this.element, canDrop: ({ source }) => source.data.kind === 'new-column',
      onDrag: ({ source, location }) => source.data.columns === this.#columns && this.#line.showAbove(this.#list, target(Number(source.data.at), location.current.input.clientY).before),
      onDragLeave: () => this.#line.remove(),
      onDrop: ({ source, location }) => {
        this.#line.remove();
        // Another tab may have changed them in the meantime.
        if (source.data.columns !== this.#columns) return;
        const from = Number(source.data.at);
        this.#move(from, target(from, location.current.input.clientY).index);
      },
    });
  }

  destroy(): void {
    this.#stop();
    for (const stop of this.#stopRows) stop();
  }

  show(columns: readonly NewColumn[]): void {
    if (same(columns, this.#columns)) return;
    const typing = this.#typing();
    this.#columns = columns;
    this.#line.remove();
    for (const stop of this.#stopRows) stop();
    const rows = columns.map((column, at) => this.#row(column, at));
    this.#stopRows = rows.map(({ stop }) => stop);
    this.#drawing = true;
    this.#list.replaceChildren(...rows.map(({ row }) => row));
    this.#drawing = false;
    typing?.();
    this.#add.disabled = columns.length >= MAX_NEW_COLUMNS;
  }

  /** Puts the focus back where it is now, with what is being typed if its column is still there. */
  #typing(): (() => void) | undefined {
    const focused = document.activeElement;
    const at = [...this.#list.children].findIndex((row) => row.contains(focused));
    if (at < 0) return undefined;
    const controls = (row: Element | undefined): readonly HTMLElement[] => [...(row?.querySelectorAll<HTMLElement>('input, button') ?? [])];
    const control = controls(this.#list.children[at]).indexOf(focused as HTMLElement);
    const { name } = this.#columns[at]!;
    const text = focused instanceof HTMLInputElement && focused.type === 'text' ? focused.value : null;
    return () => {
      const now = Math.min(at, this.#columns.length - 1);
      const next = controls(this.#list.children[now])[control];
      if (text !== null && this.#columns[now]!.name === name) (next as HTMLInputElement).value = text;
      next?.focus();
    };
  }

  #save(columns: readonly NewColumn[]): void {
    this.#onSave(columns);
  }

  #change(at: number, change: Partial<NewColumn>): void {
    this.#save(this.#columns.map((column, n) => (n === at ? { ...column, ...change } : column)));
  }

  #focus(at: number, what: string): void {
    const row = this.#list.children[Math.min(at, this.#columns.length - 1)];
    (row?.querySelector<HTMLElement>(`${what}:not(:disabled)`) ?? row?.querySelector<HTMLElement>('input'))?.focus();
  }

  /** `to` counts only the others. */
  #move(from: number, to: number): void {
    const column = this.#columns[from]!;
    if (to !== from) this.#save(this.#columns.toSpliced(from, 1).toSpliced(to, 0, column));
    this.#focus(to, '.handle');
    this.#say(t.settings.columnMoved(column.name, to + 1, this.#columns.length));
  }

  #row({ name, done }: NewColumn, at: number): { readonly row: HTMLElement; readonly stop: () => void } {
    const field = el('input', { attrs: { type: 'text', maxlength: LIMITS.name, autocomplete: 'off', 'aria-label': t.settings.columnName(at + 1) }, on: { change: () => {
      if (this.#drawing) return;
      const before = this.#columns[at]!.name;
      const text = cleanLine(field.value);
      field.value = text || before;
      if (text && text !== before) this.#rename(at, text);
    } } });
    field.value = name;
    const box = el('input', { attrs: { type: 'checkbox' }, on: { change: () => { this.#change(at, { done: box.checked }); this.#focus(at, 'input[type=checkbox]'); } } });
    box.checked = done;
    const handle = iconButton('grip', '', () => undefined);
    handle.classList.add('handle');
    handle.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      if (!step) return;
      event.preventDefault();
      this.#move(at, Math.min(this.#columns.length - 1, Math.max(0, at + step)));
    });
    const remove = iconButton('close', '', () => { this.#save(this.#columns.toSpliced(at, 1)); this.#focus(at, '.remove'); });
    remove.classList.add('remove');
    remove.disabled = this.#columns.length === 1;
    const row = el('li', {}, handle, field, el('label', { class: 'check-field' }, box, el('span', { text: t.settings.completed })), remove);
    nameControls(row, name);
    const stop = draggable({
      element: row, dragHandle: handle, getInitialData: () => ({ kind: 'new-column', at, columns: this.#columns }),
      onDragStart: () => row.classList.add('dragging'), onDrop: () => row.classList.remove('dragging'),
    });
    return { row, stop };
  }

  /** Without drawing the list again: the click that ends the typing may be on one of its buttons. */
  #rename(at: number, name: string): void {
    this.#columns = this.#columns.map((column, n) => (n === at ? { ...column, name } : column));
    nameControls(this.#list.children[at]!, name);
    this.#save(this.#columns);
  }
}
