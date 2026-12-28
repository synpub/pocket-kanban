import { t } from '../../i18n';
import { normalNickname } from '../../org/nicknames';
import { judgePassword, type PasswordQuality, type PasswordRule, type RuleState } from '../../org/password-quality';
import { el } from '../dom';
import { icon, type IconName } from '../icons';
import { fieldOf, type FormField } from './form';

interface PasswordOptions {
  readonly autocomplete: 'current-password' | 'new-password';
  readonly placeholder?: string;
  readonly hint?: string;
  readonly about?: HTMLElement;
}

function field(name: 'password' | 'current', label: string, { autocomplete, placeholder = '', ...around }: PasswordOptions): FormField {
  // While it is visible, it is a text like the others for keyboards and spelling checkers, which can also send it elsewhere.
  const input = el('input', { attrs: { type: 'password', autocomplete, placeholder, required: true, spellcheck: 'false', autocapitalize: 'none', autocorrect: 'off' } });
  const eye = el('button', { class: 'icon-button eye', attrs: { type: 'button' }, on: {
    click: () => show(input.type === 'password'),
    // The person goes on writing where they were.
    mousedown: (event) => event.preventDefault(),
  } });
  const show = (on: boolean): void => {
    input.type = on ? 'text' : 'password';
    eye.title = on ? t.org.form.hide : t.org.form.show;
    eye.setAttribute('aria-label', eye.title);
    eye.replaceChildren(icon(on ? 'eyeOff' : 'eye'));
  };
  show(false);
  return { ...fieldOf(name, label, input, { ...around, box: el('div', { class: 'with-eye' }, input, eye) }), reset: () => show(false) };
}

/** So that the browser knows whose password it is saving, where the nickname is not in the form. */
export const ownerOfPassword = (nickname: string): HTMLInputElement =>
  el('input', { attrs: { type: 'text', autocomplete: 'username', value: nickname, readonly: true, hidden: true } });

/** To sign in. */
export const passwordField = (): FormField => field('password', t.org.form.password, { autocomplete: 'current-password' });
/** To confirm who is there. It starts empty: nobody knows it, not even the server, which keeps only a hash. */
export const currentPasswordField = (): FormField =>
  field('current', t.org.form.currentPassword, { autocomplete: 'current-password', placeholder: t.org.form.toConfirm });

const RULE_ICONS: Readonly<Record<RuleState, IconName>> = { waiting: 'open', met: 'done', broken: 'alert' };
const RULES: readonly PasswordRule[] = ['length', 'varied', 'common', 'nickname'];

/** The rules, each with whether it is respected, and how strong the password is. */
function qualityView(): { readonly element: HTMLElement; readonly show: (quality: PasswordQuality) => void } {
  const rules = RULES.map((rule) => {
    const [mark, state] = [el('span', { class: 'mark' }), el('span', { class: 'visually-hidden' })];
    return { rule, mark, state, element: el('li', {}, mark, el('span', { text: t.org.form.rules[rule] }), state) };
  });
  const name = el('span', { class: 'strength-name', attrs: { 'aria-live': 'polite' } });
  const bar = el('span', { class: 'strength-bar', attrs: { 'aria-hidden': 'true' } }, ...Array.from({ length: 4 }, () => el('span')));
  const element = el('div', { class: 'quality' }, el('div', { class: 'strength' }, bar, name), el('ul', { class: 'rules' }, ...rules.map((each) => each.element)));
  return {
    element,
    show: (quality) => {
      const strength = quality.strength ?? 'none';
      // Otherwise it would be read aloud at every letter.
      if (element.dataset.strength !== strength) {
        element.dataset.strength = strength;
        name.textContent = strength === 'none' ? '' : t.org.form.strengths[strength];
      }
      for (const { rule, mark, state, element: row } of rules) {
        const now = quality.rules[rule];
        if (row.dataset.state === now) continue;
        row.dataset.state = now;
        mark.replaceChildren(icon(RULE_ICONS[now]));
        state.textContent = ` (${t.org.form.ruleStates[now]})`;
      }
    },
  };
}

export interface NewPasswordField extends FormField {
  /** To be called when the nickname changes: the password must not contain it. */
  look(): void;
}

/** To choose one: it says how good it is while it is being written. The last word is that of the server. */
export function newPasswordField(label: string, nickname: () => string): NewPasswordField {
  const quality = qualityView();
  const made = field('password', label, { autocomplete: 'new-password', hint: t.org.form.passwordHint, about: quality.element });
  let looks = 0;
  const look = async (): Promise<void> => {
    looks += 1;
    const mine = looks;
    const found = await judgePassword(made.input.value, normalNickname(nickname()));
    // Another letter may have arrived meanwhile.
    if (mine === looks) quality.show(found);
  };
  made.input.addEventListener('input', () => {
    made.complain(null);
    void look();
  });
  void look();
  return {
    ...made, look: () => void look(),
    reset: () => {
      made.reset?.();
      queueMicrotask(() => void look());
    },
  };
}
