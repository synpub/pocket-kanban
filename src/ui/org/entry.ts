import { messageFor } from '../../errors';
import { t } from '../../i18n';
import type { Me, SetupInfo } from '../../org/answers';
import type { NewPerson, OrgApi } from '../../org/api';
import { OrgError } from '../../org/error';
import { ORG_LIMITS } from '../../org/limits';
import { el } from '../dom';
import { textButton } from '../parts';
import { entryPage, paragraph } from './entry-page';
import { extensionHelp } from './extension-help';
import { choice, form, personFields, textField, type FieldName, type FormField } from './form';
import { nicknameField } from './nickname-field';
import { newPasswordField, ownerOfPassword, passwordField } from './password-field';

type Values = Readonly<Record<FieldName, string>>;
const personIn = ({ firstName, lastName, nickname, password }: Values): NewPerson => ({ firstName, lastName, nickname, password });

/** A nickname and the password that goes with it, which must not contain it. */
function newSignIn(): readonly [FormField, FormField] {
  const nickname = nicknameField();
  const password = newPasswordField(t.org.form.password, () => nickname.input.value);
  nickname.input.addEventListener('input', password.look);
  return [nickname, password];
}

/** The pages before the boards. Each ends with the person who has come in. */
export class Entry {
  readonly #root: Element;
  readonly #api: OrgApi;
  readonly #in = Promise.withResolvers<Me>();

  constructor(root: Element, api: OrgApi) {
    this.#root = root;
    this.#api = api;
  }

  /** `waiting` if something of the last person is still here. */
  async run(page: string, secret: string, waiting: () => Promise<boolean>): Promise<Me> {
    this.#show(entryPage(t.org.entry.loading));
    await this.attempt(async () => {
      switch (page) {
        case 'setup': return this.#setUp(secret, await this.#api.lookAtSetup(secret));
        case 'invite': return this.#join(secret);
        case 'reset': return this.#reset(secret);
        // Somebody has opened the code instead of pasting it. It is still good.
        case 'connect':
          // It must not stay in the history of the browser.
          history.replaceState(null, '', '/connect');
          return this.#show(entryPage(t.org.extension.isCode, paragraph(t.org.extension.isCodeText), el('div', { class: 'row' }, textButton(t.org.extension.later, () => location.assign('/'), 'primary'))));
        default: return this.#signIn(waiting);
      }
    });
    return this.#in.promise;
  }

  #show(page: HTMLElement): void {
    this.#root.replaceChildren(page);
    page.querySelector<HTMLElement>('input, select')?.focus();
  }

  /** The page is no longer needed: a second click must not do it all again. */
  #enter(me: Me): void {
    this.#show(entryPage(t.org.entry.loading));
    this.#in.resolve(me);
  }

  /** The first time, what the extension adds is explained (F2-240). */
  #welcome(me: Me): void {
    // The link has been used: loading the page again must not say that it does not work.
    history.replaceState(null, '', '/');
    this.#show(entryPage(t.org.extension.title, extensionHelp(this.#api), el('div', { class: 'row' }, textButton(t.org.extension.later, () => this.#enter(me), 'primary'))));
  }

  /** If it fails there is nothing to show but why, and a way to try again. */
  async attempt(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      const gone = error instanceof OrgError && (error.code === 'no-such-link' || error.code === 'invalid');
      const text = gone ? t.org.problems['no-such-link'] : messageFor(error);
      this.#show(entryPage(gone ? t.org.entry.linkFailed : t.errors.unknown, paragraph(text),
        el('div', { class: 'row' }, gone ? textButton(t.org.entry.toSignIn, () => location.assign('/'), 'primary') : textButton(t.org.entry.retry, () => location.reload(), 'primary'))));
    }
  }

  /** Before somebody else's work is deleted from this browser (F2-263). Done only if it can be. */
  async askAboutOthers(left: number): Promise<void> {
    const signOut = async (): Promise<void> => {
      await this.#api.signOut();
      location.assign('/');
    };
    const problem = paragraph('', 'problem');
    problem.role = 'alert';
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#show(entryPage(t.org.entry.others, paragraph(t.org.entry.othersText(left)), problem, el('div', { class: 'row' },
      textButton(t.org.entry.othersButton, resolve, 'danger'),
      textButton(t.org.menu.signOut, () => void signOut().catch((error: unknown) => { problem.textContent = messageFor(error); })))));
    return promise;
  }

  async #signIn(waiting: () => Promise<boolean>): Promise<void> {
    try {
      return this.#enter(await this.#api.me());
    } catch (error) {
      if (!(error instanceof OrgError) || error.code !== 'signed-out') throw error;
    }
    if (!(await this.#api.server()).ready) return this.#show(entryPage(t.org.entry.notReady, paragraph(t.org.entry.notReadyText)));
    this.#show(entryPage(t.org.entry.signIn, ...(await waiting() ? [paragraph(t.org.entry.waiting, 'notice')] : []),
      form({
        fields: [nicknameField(''), passwordField()], submit: t.org.entry.signIn,
        run: async ({ nickname, password }) => this.#enter(await this.#api.signIn(nickname, password)),
      }), paragraph(t.org.entry.forgotten, 'hint')));
  }

  #setUp(token: string, { org, admins }: SetupInfo): void {
    if (org) return this.#backIn(token, org.name, admins);
    this.#show(entryPage(t.org.entry.setup, paragraph(t.org.entry.setupText), form({
      fields: [
        el('h2', { text: t.org.entry.yourself }), ...personFields(), ...newSignIn(),
        el('h2', { text: t.org.entry.organization }), textField('name', t.org.form.orgName, { maxLength: ORG_LIMITS.orgName, autocomplete: 'organization' }),
        textField('description', t.org.form.description, { maxLength: ORG_LIMITS.description, rows: 3 }),
      ],
      submit: t.org.entry.start,
      run: async (values) => this.#welcome(await this.#api.setUp(token, personIn(values), { name: values.name, description: values.description })),
    })));
  }

  /** On a server already in use: for an admin who is locked out, or for a new one. */
  #backIn(token: string, org: string, admins: SetupInfo['admins']): void {
    const nickname = nicknameField();
    const forNew = [...personFields(), nickname];
    const show = (who: string): void => {
      forNew.forEach(({ element, input }) => {
        element.hidden = who !== '';
        (input as HTMLInputElement).required = who === '';
      });
      password.look();
    };
    const who = choice('role', t.org.entry.whoAreYou, { '': t.org.entry.newAdmin, ...Object.fromEntries(admins.map(({ id, firstName, lastName, nickname }) => [id, `${firstName} ${lastName} (${nickname})`])) }, '', show);
    const password = newPasswordField(t.org.form.newPassword, () => admins.find(({ id }) => id === who.input.value)?.nickname ?? nickname.input.value);
    nickname.input.addEventListener('input', password.look);
    this.#show(entryPage(t.org.entry.back(org), paragraph(t.org.entry.backText), form({
      fields: [who, ...forNew, password], submit: t.org.entry.resetButton,
      run: async (values) => this.#enter(values.role ? await this.#api.setUpPassword(token, values.role, values.password) : await this.#api.setUp(token, personIn(values))),
    })));
  }

  async #join(secret: string): Promise<void> {
    const { org, firstName, lastName, role, boards } = await this.#api.lookAtInvitation(secret);
    const about = role === 'admin' ? [paragraph(t.org.entry.joinAsAdmin)]
      : boards.length ? [paragraph(t.org.entry.joinBoards), el('ul', { class: 'names' }, ...boards.map((name) => el('li', { text: name })))] : [paragraph(t.org.entry.joinNoBoards)];
    this.#show(entryPage(t.org.entry.join(org.name), ...(org.description ? [paragraph(org.description, 'org-description')] : []), ...about, paragraph(t.org.entry.joinText), form({
      fields: [...personFields({ firstName, lastName }), ...newSignIn(), paragraph(t.org.entry.notPrivate, 'notice')],
      submit: t.org.entry.joinButton,
      run: async (values) => this.#welcome(await this.#api.acceptInvitation(secret, personIn(values))),
    })));
  }

  async #reset(secret: string): Promise<void> {
    const { firstName, nickname } = await this.#api.lookAtReset(secret);
    const password = newPasswordField(t.org.form.newPassword, () => nickname);
    this.#show(entryPage(t.org.entry.reset, paragraph(t.org.entry.resetText(firstName, nickname)), form({
      fields: [ownerOfPassword(nickname), password, paragraph(t.org.entry.resetElsewhere, 'hint')], submit: t.org.entry.resetButton,
      run: async (values) => this.#enter(await this.#api.useReset(secret, values.password)),
    })));
    password.input.focus();
  }
}
