import { cleanLine } from '../board/text';
import { t } from '../i18n';
import { BACKGROUNDS, LIMITS } from '../model/limits';
import type { Background } from '../model/types';
import { ask, submit } from './dialogs';
import { el } from './dom';
import { backgroundOf } from './whiteboard-background';

export interface NewWhiteboard {
  readonly name: string;
  readonly background: Background;
}

/** The name, and the background: this is the only time when it can be chosen (F1-111). Null if the user goes back. */
export async function askWhiteboard(): Promise<NewWhiteboard | null> {
  let background: Background = 'blank';
  const words = t.whiteboards;
  const confirm = submit(words.create);
  confirm.disabled = true;
  const name = el('input', {
    attrs: { id: 'whiteboard-name', type: 'text', maxlength: LIMITS.name, autocomplete: 'off', autofocus: true },
    on: { input: () => { confirm.disabled = !cleanLine(name.value); } },
  });
  const choices = BACKGROUNDS.map((one) => {
    const picture = backgroundOf(one);
    // Its name is next to it.
    picture.setAttribute('aria-hidden', 'true');
    const input = el('input', { attrs: { type: 'radio', name: 'background', value: one }, on: { change: () => { background = one; } } });
    input.checked = one === background;
    return el('label', { class: 'background-choice' }, picture, el('span', {}, input, words.backgrounds[one]));
  });
  const answer = await ask(words.newTitle, [
    el('label', { text: t.boards.name, attrs: { for: 'whiteboard-name' } }), name,
    el('fieldset', { class: 'background-choices', attrs: { 'aria-describedby': 'background-hint' } }, el('legend', { text: words.background }), ...choices),
    el('p', { class: 'hint', text: words.backgroundHint, attrs: { id: 'background-hint' } }),
  ], confirm, () => cleanLine(name.value));
  return answer ? { name: answer, background } : null;
}
