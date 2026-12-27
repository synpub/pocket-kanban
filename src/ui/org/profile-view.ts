import { formatMoment } from '../../board/dates';
import { t } from '../../i18n';
import type { Me, Session } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import type { BoardDialogContent } from '../board-dialog';
import { el } from '../dom';
import { KeyedList, type ItemView } from '../keyed';
import { hint, part, textButton } from '../parts';
import { emptyPasswords, form, nicknameField, passwordField, personFields } from './form';

interface ProfileContext {
  readonly api: OrgApi;
  readonly me: Me;
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly show: (text: string) => void;
  readonly onChange: (me: Me) => void;
  readonly leave: (password: string) => Promise<void>;
}

/** What a person can change of themselves. */
export class ProfileView implements BoardDialogContent {
  readonly element: HTMLElement;
  readonly #context: ProfileContext;
  readonly #sessions: KeyedList<Session>;

  constructor(context: ProfileContext) {
    this.#context = context;
    this.#sessions = new KeyedList(el('ul', { class: 'file-list' }), (session) => this.#sessionView(session), () => this.#sessions.element.querySelector('button') ?? this.element);
    this.element = el('div', { class: 'settings', attrs: { tabindex: -1 } }, this.#name(), this.#nickname(), this.#password(), part(t.org.profile.sessions, this.#sessions.element), this.#leave());
    void context.attempt(() => this.#look());
  }

  /** The board has nothing to do with it. */
  update(): void {}

  async #look(): Promise<void> {
    this.#sessions.render(await this.#context.api.sessions());
  }

  #name(): HTMLElement {
    const { api, me, onChange, show } = this.#context;
    return part(t.org.profile.name, hint(t.org.profile.nameHint), form({
      fields: personFields(me), submit: t.buttons.save,
      run: async ({ firstName, lastName }) => {
        onChange(await api.changeProfile({ firstName, lastName }));
        show(t.org.form.saved);
      },
    }));
  }

  #nickname(): HTMLElement {
    const { api, me, onChange, show } = this.#context;
    const now = hint(t.org.profile.nicknameNow(me.nickname));
    const box = form({
      fields: [nicknameField(), passwordField('current', t.org.form.currentPassword, 'current-password')], submit: t.org.profile.change,
      run: async ({ nickname, current }) => {
        const changed = await api.changeNickname(nickname, current);
        onChange(changed);
        now.textContent = t.org.profile.nicknameNow(changed.nickname);
        box.reset();
        show(t.org.form.saved);
      },
    });
    return part(t.org.profile.nickname, now, box);
  }

  #password(): HTMLElement {
    const { api, show } = this.#context;
    const box = form({
      fields: [passwordField('current', t.org.form.currentPassword, 'current-password'), passwordField('password', t.org.form.newPassword, 'new-password')], submit: t.org.profile.change,
      run: async ({ current, password }) => {
        await api.changePassword(current, password);
        emptyPasswords(box);
        show(t.org.form.saved);
        // The password has been changed, whatever happens now.
        void this.#context.attempt(() => this.#look());
      },
    });
    return part(t.org.profile.password, hint(t.org.profile.passwordHint), box);
  }

  #sessionView({ id, browser, current }: Session): ItemView<Session> {
    const { api, attempt, show } = this.#context;
    const when = el('span', { class: 'when' });
    const end = textButton(t.org.profile.end, () => void attempt(async () => {
      await api.endSession(id);
      show(t.org.profile.ended(browser));
      await this.#look();
    }), 'small');
    end.setAttribute('aria-label', t.org.profile.endNamed(browser));
    return {
      element: el('li', {}, el('div', { class: 'file-name' }, el('span', { text: browser }), when), ...(current ? [el('strong', { text: t.org.profile.here })] : [end])),
      update: ({ usedAt }) => { when.textContent = t.org.profile.lastUsed(formatMoment(usedAt)); },
    };
  }

  #leave(): HTMLElement {
    const box = form({
      fields: [passwordField('current', t.org.form.currentPassword, 'current-password')], submit: t.org.profile.leaveButton, danger: true,
      run: ({ current }) => this.#context.leave(current),
    });
    return part(t.org.profile.leave, hint(t.org.profile.leaveText), box);
  }
}
