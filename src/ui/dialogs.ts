import { COLORS, LIMITS } from '../model/limits';
import type { Color } from '../model/types';
import { settings } from '../settings/settings';
import { el } from './dom';
import { cleanLine } from '../board/text';
import { iconButton, swatch } from './parts';

/** Shows a dialog and waits for its form: null if the user goes back. */
function ask(title: string, body: readonly Node[], confirm: HTMLButtonElement, read: () => string): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    const form = el('form', {
      on: {
        submit: (event) => {
          event.preventDefault();
          if (confirm.disabled) return;
          result = read();
          dialog.close();
        },
      },
    }, el('h2', { text: title, attrs: { id: 'dialog-title' } }), ...body, el('div', { class: 'dialog-buttons' },
      el('button', { class: 'button', text: 'Cancel', attrs: { type: 'button' }, on: { click: () => dialog.close() } }), confirm));
    const dialog = el('dialog', { class: 'modal', attrs: { 'aria-labelledby': 'dialog-title' } }, form);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

const submit = (text: string, danger = false): HTMLButtonElement =>
  el('button', { class: danger ? 'button danger' : 'button primary', text, attrs: { type: 'submit' } });

export function askName(title: string, confirmText: string, value = ''): Promise<string | null> {
  const confirm = submit(confirmText);
  const update = (): void => { confirm.disabled = !cleanLine(input.value); };
  const input = el('input', { attrs: { id: 'board-name', type: 'text', maxlength: LIMITS.name, autocomplete: 'off', autofocus: true }, on: { input: update } });
  input.value = value;
  update();
  const answer = ask(title, [el('label', { text: 'Name', attrs: { for: 'board-name' } }), input], confirm, () => cleanLine(input.value));
  input.select();
  return answer;
}

/** The color of a board, where null is the one in the settings. Undefined if the user goes back. */
export async function askColor(name: string, current: Color | null): Promise<Color | null | undefined> {
  let chosen = current;
  const none = el('input', { attrs: { type: 'radio', name: 'board-color', autofocus: current === null }, on: { change: () => { chosen = null; } } });
  none.checked = current === null;
  const swatches = COLORS.map((color) => swatch('board-color', color, () => { chosen = color; }));
  for (const input of swatches) {
    input.checked = input.value === current;
    input.autofocus = input.checked;
  }
  const answer = await ask(`Color of “${name}”`, [el('div', { class: 'color-choice', attrs: { role: 'radiogroup', 'aria-labelledby': 'dialog-title' } },
    el('label', { class: 'check-field' }, none, el('span', { text: 'As in the settings' })), el('div', { class: 'swatches' }, ...swatches))], submit('Save'), () => name);
  return answer === null ? undefined : chosen;
}

async function confirm(title: string, text: string, button: HTMLButtonElement): Promise<boolean> {
  return (await ask(title, [el('p', { text })], button, () => title)) !== null;
}

/** Asks before something is deleted or replaced. */
export const confirmAction = (title: string, text: string, confirmText: string): Promise<boolean> => confirm(title, text, submit(confirmText, true));

/** Asks before something is removed that can be undone, unless the user does not want to be asked. */
export const confirmRemoval = async (title: string, text: string, confirmText: string): Promise<boolean> =>
  !settings().confirm || confirmAction(title, text, confirmText);

/** The same, before something that is easy to take back: Enter is enough to go on. */
export async function confirmArchive(title: string, text: string): Promise<boolean> {
  if (!settings().confirm) return true;
  const button = submit('Archive');
  button.autofocus = true;
  return confirm(title, text, button);
}

export function showImage(name: string, address: string): void {
  const dialog = el('dialog', { class: 'viewer', attrs: { 'aria-label': name }, on: { click: () => dialog.close() } },
    el('img', { attrs: { src: address, alt: name } }), iconButton('close', 'Close', () => dialog.close()));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** Whoever gets the file can read more than what is on the board. */
export async function confirmExport(name: string): Promise<boolean> {
  const button = submit('Export');
  button.autofocus = true;
  return (await ask(`Export “${name}”`, [
    el('p', { text: 'You get a ZIP file with the whole board and its attachments. Import it to have the same board here again, or on another computer.' }),
    el('p', { text: 'It also has the archive and the history: anyone you give it to can read texts that were changed, and comments that were deleted.' }),
  ], button, () => name)) !== null;
}

/** Deleting a board cannot be undone, so its name must be typed. Null if the user goes back. */
export function confirmDelete(name: string): Promise<string | null> {
  const confirm = submit('Delete forever', true);
  confirm.disabled = true;
  const input = el('input', {
    attrs: { id: 'board-name', type: 'text', autocomplete: 'off', autofocus: true },
    on: { input: () => { confirm.disabled = cleanLine(input.value) !== cleanLine(name); } },
  });
  let result: 'delete' | 'export' = 'delete';
  const first = el('button', { class: 'button small', text: 'Export it first', attrs: { type: 'button' }, on: { click: () => {
    result = 'export';
    confirm.disabled = false;
    confirm.form!.requestSubmit();
  } } });
  return ask(`Delete “${name}”?`, [
    el('p', { text: 'All its columns, cards and attachments will be deleted. This cannot be undone.' }),
    el('p', {}, 'You may want a copy: ', first),
    el('label', { attrs: { for: 'board-name' } }, 'Type ', el('strong', { text: name }), ' to confirm'), input,
  ], confirm, () => result);
}

const SHORTCUTS: readonly (readonly [string, string])[] = [
  ['Arrows', 'Go to another card'],
  ['Shift + arrows', 'Move the card, or the column when its name is selected'],
  ['Enter', 'Open the card, or rename the column'],
  ['F2', 'Edit the title of the card'],
  ['N', 'Add a card to this column'],
  ['Delete', 'Archive the card'],
  ['F', 'Search and filter the cards'],
  ['Ctrl + Z, ⌘Z', 'Undo the last action'],
  ['Ctrl + Shift + Z, ⌘⇧Z', 'Redo what was undone'],
];

export function showShortcuts(): void {
  const dialog = el('dialog', { class: 'modal shortcuts', attrs: { 'aria-labelledby': 'dialog-title' } },
    el('h2', { text: 'Keyboard shortcuts', attrs: { id: 'dialog-title' } }),
    el('p', { text: 'They work once a card or a column name is selected: press Tab to reach the board.' }),
    el('dl', {}, ...SHORTCUTS.flatMap(([keys, what]) => [el('dt', { text: keys }), el('dd', { text: what })])),
    el('div', { class: 'dialog-buttons' }, el('button', { class: 'button primary', text: 'Close', attrs: { type: 'button', autofocus: true }, on: { click: () => dialog.close() } })));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
