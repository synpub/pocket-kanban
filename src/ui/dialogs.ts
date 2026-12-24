import { LIMITS } from '../model/limits';
import { el } from './dom';
import { cleanLine } from './editor';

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
    const dialog = el('dialog', { attrs: { 'aria-labelledby': 'dialog-title' } }, form);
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

/** Deleting a board cannot be undone, so its name must be typed. */
export async function confirmDelete(name: string): Promise<boolean> {
  const confirm = submit('Delete forever', true);
  confirm.disabled = true;
  const input = el('input', {
    attrs: { id: 'board-name', type: 'text', autocomplete: 'off', autofocus: true },
    on: { input: () => { confirm.disabled = cleanLine(input.value) !== cleanLine(name); } },
  });
  return (await ask(`Delete “${name}”?`, [
    el('p', { text: 'All its columns, cards and attachments will be deleted. This cannot be undone.' }),
    el('label', { attrs: { for: 'board-name' } }, 'Type ', el('strong', { text: name }), ' to confirm'), input,
  ], confirm, () => name)) !== null;
}

const SHORTCUTS: readonly (readonly [string, string])[] = [
  ['Arrows', 'Go to another card'],
  ['Shift + arrows', 'Move the card, or the column when its name is selected'],
  ['Enter', 'Edit the title, or rename the column'],
  ['N', 'Add a card to this column'],
  ['Delete', 'Archive the card'],
  ['Ctrl + Z, ⌘Z', 'Undo the last move or archive'],
];

export function showShortcuts(): void {
  const dialog = el('dialog', { class: 'shortcuts', attrs: { 'aria-labelledby': 'dialog-title' } },
    el('h2', { text: 'Keyboard shortcuts', attrs: { id: 'dialog-title' } }),
    el('p', { text: 'They work once a card or a column name is selected: press Tab to reach the board.' }),
    el('dl', {}, ...SHORTCUTS.flatMap(([keys, what]) => [el('dt', { text: keys }), el('dd', { text: what })])),
    el('div', { class: 'dialog-buttons' }, el('button', { class: 'button primary', text: 'Close', attrs: { type: 'button', autofocus: true }, on: { click: () => dialog.close() } })));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
