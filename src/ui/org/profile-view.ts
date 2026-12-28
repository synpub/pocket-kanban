import { formatMoment } from '../../board/dates';
import { t } from '../../i18n';
import type { Me, Session } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import type { BoardDialogContent } from '../board-dialog';
import { el } from '../dom';
import { KeyedList, type ItemView } from '../keyed';
import { hint, part, textButton } from '../parts';
import { form, personFields } from './form';
import { ownNicknameField } from './nickname-field';
import { currentPasswordField, newPasswordField, ownerOfPassword, type NewPasswordField } from './password-field';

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
  readonly #newPassword: NewPasswordField;
  /** Holds the nickname, which can change while this is open. */
  readonly #owner: HTMLInputElement;

  constructor(context: ProfileContext) {
    this.#context = context;
    this.#owner = ownerOfPassword(context.me.nickname);
    this.#newPassword = newPasswordField(t.org.form.newPassword, () => this.#owner.value);
    this.#sessions = new KeyedList(el('ul', { class: 'file-list' }), (session) => this.#sessionView(session), () => this.#sessions.element.querySelector('button') ?? this.element);
    this.element = el('div', { class: 'settings profile', attrs: { tabindex: -1 } }, this.#name(), this.#nickname(), this.#password(), part(t.org.profile.sessions, this.#sessions.element), this.#leave());
    void context.attempt(() => this.#look());
  }

  /** The board has nothing to do with it. */
  update(): void {}

  async #look(): Promise<void> {
    this.#sessions.render(await this.#context.api.sessions());
  }

  #name(): HTMLElement {
    const { api, me, onChange, show } = this.#context;
    const box = form({
      fields: personFields(me), submit: t.buttons.save,
      run: async ({ firstName, lastName }) => {
        onChange(await api.changeProfile({ firstName, lastName }));
        show(t.org.form.saved);
      },
    });
    box.classList.add('pair');
    return part(t.org.profile.name, hint(t.org.profile.nameHint), box);
  }

  #nickname(): HTMLElement {
    const { api, me, onChange, show } = this.#context;
    const field = ownNicknameField(me.nickname, (wanted) => api.isNicknameFree(wanted));
    const box = form({
      fields: [field, currentPasswordField()], submit: t.org.profile.change,
      run: async ({ nickname, current }) => {
        const changed = await api.changeNickname(nickname, current);
        onChange(changed);
        this.#owner.defaultValue = changed.nickname;
        field.setCurrent(changed.nickname);
        box.reset();
        this.#newPassword.look();
        show(t.org.form.saved);
      },
    });
    return part(t.org.profile.nickname, box);
  }

  #password(): HTMLElement {
    const { api, show } = this.#context;
    const box = form({
      fields: [this.#owner, currentPasswordField(), this.#newPassword], submit: t.org.profile.change,
      run: async ({ current, password }) => {
        await api.changePassword(current, password);
        box.reset();
        show(t.org.form.saved);
        // The password has been changed, whatever happens now.
        void this.#context.attempt(() => this.#look());
      },
    });
    return part(t.org.profile.password, hint(t.org.profile.passwordHint), box);
  }

  #sessionView({ id, browser: name, current, extension }: Session): ItemView<Session> {
    const { api, attempt, show } = this.#context;
    const browser = extension ? t.org.profile.extensionIn(name) : name;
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
      fields: [currentPasswordField()], submit: t.org.profile.leaveButton, danger: true,
      run: ({ current }) => this.#context.leave(current),
    });
    return part(t.org.profile.leave, hint(t.org.profile.leaveText), box);
  }
}
