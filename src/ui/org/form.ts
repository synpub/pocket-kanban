import { messageFor } from '../../errors';
import { t } from '../../i18n';
import { OrgError } from '../../org/error';
import { ORG_LIMITS } from '../../org/limits';
import { el } from '../dom';

export type FieldName = 'firstName' | 'lastName' | 'nickname' | 'password' | 'current' | 'name' | 'description' | 'role';
type Input = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export interface FormField {
  readonly name: FieldName;
  readonly element: HTMLElement;
  readonly input: Input;
  /** Shows what is wrong with it, or null. */
  complain(text: string | null): void;
}

let made = 0;

function fieldOf(name: FieldName, label: string, input: Input, hint?: string, ...after: readonly Node[]): FormField {
  made += 1;
  const id = `field-${made}`;
  const problem = el('span', { class: 'problem', attrs: { id: `${id}-problem`, hidden: true } });
  input.id = id;
  input.setAttribute('aria-describedby', `${id}-problem${hint ? ` ${id}-hint` : ''}`);
  return {
    name, input,
    element: el('div', { class: 'form-field' }, el('label', { text: label, attrs: { for: id } }), input,
      ...(hint ? [el('span', { class: 'hint', text: hint, attrs: { id: `${id}-hint` } })] : []), problem, ...after),
    complain: (text) => {
      problem.textContent = text;
      problem.hidden = text === null;
      input.toggleAttribute('aria-invalid', text !== null);
    },
  };
}

interface TextOptions {
  readonly value?: string;
  readonly hint?: string;
  readonly maxLength?: number;
  readonly autocomplete?: AutoFill;
  /** Zero for one line only. */
  readonly rows?: number;
  readonly required?: boolean;
}

export function textField(name: FieldName, label: string, { value = '', hint, maxLength = ORG_LIMITS.personName, autocomplete = 'off', rows = 0, required = rows === 0 }: TextOptions = {}): FormField {
  const attrs = { maxlength: maxLength, autocomplete, required, ...(name === 'nickname' ? { autocapitalize: 'none', spellcheck: 'false' } : {}) };
  const input = rows ? el('textarea', { attrs: { ...attrs, rows } }) : el('input', { attrs: { ...attrs, type: 'text' } });
  input.value = value;
  return fieldOf(name, label, input, hint);
}

/** `new-password` lets the browser suggest one. */
export function passwordField(name: 'password' | 'current', label: string, autocomplete: 'current-password' | 'new-password'): FormField {
  const input = el('input', { attrs: { type: 'password', autocomplete, required: true } });
  const show = el('input', { attrs: { type: 'checkbox' }, on: { change: () => { input.type = show.checked ? 'text' : 'password'; } } });
  return fieldOf(name, label, input, autocomplete === 'new-password' ? t.org.form.passwordHint : undefined, el('label', { class: 'check-field' }, show, el('span', { text: t.org.form.show })));
}

export function choice<T extends string>(name: FieldName, label: string, options: Readonly<Record<T, string>>, value: T, onChange?: (value: T) => void): FormField {
  const input = el('select', { on: { change: () => onChange?.(input.value as T) } }, ...Object.entries<string>(options).map(([key, text]) => el('option', { text, attrs: { value: key } })));
  input.value = value;
  return fieldOf(name, label, input);
}

/** The usual fields of a person. */
export const personFields = (person: { readonly firstName?: string; readonly lastName?: string } = {}): readonly FormField[] => [
  textField('firstName', t.org.form.firstName, { value: person.firstName ?? '', autocomplete: 'given-name' }),
  textField('lastName', t.org.form.lastName, { value: person.lastName ?? '', autocomplete: 'family-name' }),
];
export const nicknameField = (hint = t.org.form.nicknameHint): FormField =>
  textField('nickname', t.org.form.nickname, { hint, maxLength: ORG_LIMITS.nickname, autocomplete: 'username' });

/** Which field a problem is about. */
function guilty({ code, field }: OrgError): string | undefined {
  if (code === 'nickname-taken') return 'nickname';
  if (code === 'wrong-password') return 'current';
  if (code === 'weak-password' || code === 'password-too-long' || code === 'common-password' || code === 'password-has-nickname') return 'password';
  return code === 'invalid' ? field?.split('.').at(-1) : undefined;
}

interface FormOptions {
  readonly fields: readonly (FormField | HTMLElement)[];
  readonly submit: string;
  readonly danger?: boolean;
  /** Gets what was written, by the name of the fields. What it throws is shown in the form. */
  readonly run: (values: Readonly<Record<FieldName, string>>) => Promise<void>;
}

/** A form that says what is wrong next to where it is. */
export function form({ fields, submit, danger = false, run }: FormOptions): HTMLFormElement {
  const inputs = fields.filter((field): field is FormField => !(field instanceof HTMLElement));
  const button = el('button', { class: danger ? 'button danger' : 'button primary', text: submit, attrs: { type: 'submit' } });
  const problem = el('p', { class: 'problem', attrs: { role: 'alert' } });
  const complain = (error: unknown): void => {
    const name = error instanceof OrgError ? guilty(error) : undefined;
    const field = inputs.find((one) => one.name === name && !one.element.hidden);
    if (!field) {
      problem.textContent = messageFor(error);
      return;
    }
    field.complain(messageFor(error));
    field.input.focus();
  };
  const send = async (): Promise<void> => {
    if (button.disabled) return;
    problem.textContent = '';
    inputs.forEach((field) => field.complain(null));
    button.disabled = true;
    try {
      await run(Object.fromEntries(inputs.map(({ name, input }) => [name, input.value])) as Record<FieldName, string>);
    } catch (error) {
      complain(error);
    } finally {
      button.disabled = false;
    }
  };
  // The boxes that show the passwords are empty again: what they do must be undone too.
  const hide = (): void => inputs.forEach(({ name, input }) => { if (name === 'password' || name === 'current') (input as HTMLInputElement).type = 'password'; });
  return el('form', { class: 'org-form', on: { submit: (event) => { event.preventDefault(); void send(); }, reset: hide } },
    ...fields.map((field) => (field instanceof HTMLElement ? field : field.element)), problem, el('div', { class: 'row' }, button));
}

/** Passwords do not stay on the page once they have been used. */
export const emptyPasswords = (box: HTMLElement): void => box.querySelectorAll<HTMLInputElement>('[autocomplete$=password]').forEach((input) => { input.value = ''; });
