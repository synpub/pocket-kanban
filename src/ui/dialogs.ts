import { t } from '../i18n';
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
      el('button', { class: 'button', text: t.buttons.cancel, attrs: { type: 'button' }, on: { click: () => dialog.close() } }), confirm));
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
  const answer = ask(title, [el('label', { text: t.boards.name, attrs: { for: 'board-name' } }), input], confirm, () => cleanLine(input.value));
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
  const answer = await ask(t.boards.colorOf(name), [el('div', { class: 'color-choice', attrs: { role: 'radiogroup', 'aria-labelledby': 'dialog-title' } },
    el('label', { class: 'check-field' }, none, el('span', { text: t.boards.colorOfSettings })), el('div', { class: 'swatches' }, ...swatches))], submit(t.buttons.save), () => name);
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
  const button = submit(t.archiving.button);
  button.autofocus = true;
  return confirm(title, text, button);
}

export function showImage(name: string, address: string): void {
  const dialog = el('dialog', { class: 'viewer', attrs: { 'aria-label': name }, on: { click: () => dialog.close() } },
    el('img', { attrs: { src: address, alt: name } }), iconButton('close', t.buttons.close, () => dialog.close()));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** Whoever gets the file can read more than what is on the board. */
export async function confirmExport(name: string): Promise<boolean> {
  const button = submit(t.boards.exportButton);
  button.autofocus = true;
  return (await ask(t.boards.export(name), [
    el('p', { text: t.boards.exportText }),
    el('p', { text: t.boards.exportWarning }),
  ], button, () => name)) !== null;
}

/** Deleting a board cannot be undone, so its name must be typed. Null if the user goes back. */
export function confirmDelete(name: string): Promise<string | null> {
  const confirm = submit(t.buttons.deleteForever, true);
  confirm.disabled = true;
  const input = el('input', {
    attrs: { id: 'board-name', type: 'text', autocomplete: 'off', autofocus: true },
    on: { input: () => { confirm.disabled = cleanLine(input.value) !== cleanLine(name); } },
  });
  let result: 'delete' | 'export' = 'delete';
  const first = el('button', { class: 'button small', text: t.boards.exportFirst, attrs: { type: 'button' }, on: { click: () => {
    result = 'export';
    confirm.disabled = false;
    confirm.form!.requestSubmit();
  } } });
  return ask(t.boards.delete(name), [
    el('p', { text: t.boards.deleteText }),
    el('p', {}, t.boards.copyFirst, first),
    el('label', { attrs: { for: 'board-name' } }, t.boards.typeToConfirm[0], el('strong', { text: name }), t.boards.typeToConfirm[1]), input,
  ], confirm, () => result);
}

export function showShortcuts(): void {
  const dialog = el('dialog', { class: 'modal shortcuts', attrs: { 'aria-labelledby': 'dialog-title' } },
    el('h2', { text: t.shortcuts.title, attrs: { id: 'dialog-title' } }),
    el('p', { text: t.shortcuts.text }),
    el('dl', {}, ...t.shortcuts.keys.flatMap(([keys, what]) => [el('dt', { text: keys }), el('dd', { text: what })])),
    el('div', { class: 'dialog-buttons' }, el('button', { class: 'button primary', text: t.buttons.close, attrs: { type: 'button', autofocus: true }, on: { click: () => dialog.close() } })));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
