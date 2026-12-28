import { messageFor } from '../../errors';
import { t } from '../../i18n';
import { NICKNAME, normalNickname } from '../../org/nicknames';
import { ORG_LIMITS } from '../../org/limits';
import { el } from '../dom';
import { icon, type IconName } from '../icons';
import { fieldOf, textField, type FormField } from './form';

/** The server is asked when the person stops writing for a moment. */
const PAUSE = 300;

export const nicknameField = (hint = t.org.form.nicknameHint): FormField =>
  textField('nickname', t.org.form.nickname, { hint, maxLength: ORG_LIMITS.nickname, autocomplete: 'username' });

/** `unknown`: the server has not answered. */
type State = 'current' | 'invalid' | 'checking' | 'free' | 'taken' | 'unknown';
const ICONS: Readonly<Record<State, IconName>> = { current: 'person', invalid: 'alert', checking: 'open', free: 'done', taken: 'alert', unknown: 'alert' };
/** With these there is no point in sending the form. */
const USELESS: ReadonlySet<State> = new Set(['current', 'invalid', 'taken']);

export interface OwnNicknameField extends FormField {
  /** After it has been changed. */
  setCurrent(nickname: string): void;
}

/** Starts from the one that the person has, and says at once whether another one can be had. */
export function ownNicknameField(nickname: string, isFree: (nickname: string) => Promise<boolean>): OwnNicknameField {
  const status = el('p', { class: 'field-status', attrs: { 'aria-live': 'polite' } });
  const input = el('input', { attrs: { type: 'text', maxlength: ORG_LIMITS.nickname, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true } });
  const made = fieldOf('nickname', t.org.form.nickname, input, { hint: t.org.form.nicknameHint, about: status });
  let current = nickname;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (state: State, text: string): void => {
    status.hidden = false;
    input.setCustomValidity(USELESS.has(state) ? text : '');
    // Otherwise it would be read aloud at every letter.
    if (status.dataset.state === state && status.textContent === text) return;
    status.dataset.state = state;
    status.replaceChildren(icon(ICONS[state]), el('span', { text }));
  };
  const ask = async (wanted: string): Promise<void> => {
    const answer = await isFree(wanted).then((free) => (free ? 'free' : 'taken'), (error: unknown) => messageFor(error));
    // Meanwhile something else may have been written.
    if (wanted !== normalNickname(input.value) || wanted === current) return;
    if (answer === 'free' || answer === 'taken') show(answer, t.org.form.nicknameIs[answer]);
    else show('unknown', answer);
  };
  const look = (): void => {
    clearTimeout(timer);
    made.complain(null);
    const wanted = normalNickname(input.value);
    if (wanted === current) return show('current', t.org.form.nicknameIs.current);
    if (!NICKNAME.test(wanted)) return show('invalid', t.org.wrongNickname);
    show('checking', t.org.form.nicknameIs.checking);
    timer = setTimeout(() => void ask(wanted), PAUSE);
  };
  const setCurrent = (changed: string): void => {
    current = changed;
    // Also what it goes back to when the form is emptied.
    input.defaultValue = changed;
    input.value = changed;
    look();
  };
  input.addEventListener('input', look);
  setCurrent(nickname);
  return {
    ...made, setCurrent,
    // What the server says when the form is sent counts more than what it said before.
    complain: (text) => {
      made.complain(text);
      status.hidden = text !== null;
    },
  };
}
