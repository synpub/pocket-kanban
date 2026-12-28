import { formatMoment } from '../../board/dates';
import { t } from '../../i18n';
import type { Invitation, Member } from '../../org/answers';
import type { NewInvitation } from '../../org/api';
import { ask, confirmAction, submit } from '../dialogs';
import { el } from '../dom';
import { icon } from '../icons';
import { KeyedList, type ItemView } from '../keyed';
import { openMenu } from '../menu';
import { iconButton, part, textButton } from '../parts';
import { fullName } from './admin-boards';
import type { AdminContext, AdminPart } from './admin-view';
import { inviteForm } from './invite-form';
import { linkBox } from './link-box';

/** Who is in the Org, who has been invited, and who is no longer here. */
export class AdminPeople implements AdminPart {
  readonly element: HTMLElement;
  readonly #context: AdminContext;
  readonly #link = el('div');
  readonly #invite = el('div');
  readonly #invitations = this.#list<Invitation>((invitation) => this.#invitationView(invitation));
  readonly #members = this.#list<Member>((member) => this.#memberView(member));
  readonly #former = this.#list<Member>((member) => this.#formerView(member));
  readonly #invitationsPart: HTMLElement;
  readonly #formerPart: HTMLElement;

  constructor(context: AdminContext) {
    this.#context = context;
    const { admin } = t.org;
    this.#invitationsPart = part(admin.invitations, this.#invitations.element);
    this.#formerPart = part(admin.former, this.#former.element);
    this.element = el('div', { class: 'settings', attrs: { tabindex: -1 } }, this.#link, part(admin.members, this.#members.element), this.#invitationsPart, part(admin.invite, this.#invite), this.#formerPart);
  }

  async load(): Promise<void> {
    const { api } = this.#context;
    const [members, invitations] = await Promise.all([api.members(), api.invitations(), this.#prepareInvite()]);
    this.#members.render(members.filter(({ removedAt }) => removedAt === null));
    this.#invitations.render(invitations);
    this.#invitationsPart.hidden = !invitations.length;
    const former = members.filter(({ removedAt, erased }) => removedAt !== null && !erased);
    this.#former.render(former);
    this.#formerPart.hidden = !former.length;
  }

  #list<T extends { readonly id: string }>(view: (item: T) => ItemView<T>): KeyedList<T> {
    return new KeyedList(el('ul', { class: 'file-list' }), view, () => this.element);
  }

  /** A new one each time that it has been used: what is being written there stays. */
  async #prepareInvite(again = false): Promise<void> {
    if (this.#invite.childElementCount && !again) return;
    const boards = await this.#context.api.boards();
    this.#invite.replaceChildren(inviteForm(boards, (invitation) => this.#send(invitation)));
  }

  async #send(invitation: NewInvitation): Promise<void> {
    this.#showLink(fullName(invitation), await this.#context.api.invite(invitation));
    // The link is the only copy: a problem now is no reason to say that the invitation failed.
    void this.#context.attempt(async () => {
      await this.#prepareInvite(true);
      await this.load();
    });
  }

  #showLink(name: string, link: Parameters<typeof linkBox>[1]): void {
    const box = linkBox(name, link, this.#context.show);
    this.#link.replaceChildren(box);
    box.scrollIntoView({ block: 'center' });
    box.querySelector('button')?.focus();
  }

  /** Does something, and shows how things are now. */
  #do(work: () => Promise<unknown>, done?: string): void {
    void this.#context.attempt(async () => {
      try {
        await work();
        if (done) this.#context.show(done);
      } finally {
        await this.load();
      }
    });
  }

  #invitationView(first: Invitation): ItemView<Invitation> {
    const { api } = this.#context;
    const { id } = first;
    const name = fullName(first);
    const { admin } = t.org;
    const when = el('span', { class: 'when' });
    const renew = textButton(admin.newLink, () => this.#do(async () => this.#showLink(name, await api.renewInvitation(id))), 'small');
    renew.setAttribute('aria-label', admin.newLinkFor(name));
    const cancel = iconButton('close', admin.cancelInvitation(name), () => this.#do(() => api.cancelInvitation(id), admin.invitationCancelled(name)));
    return {
      element: el('li', {}, el('div', { class: 'file-name' }, el('span', { text: name }), when), renew, cancel),
      update: ({ role, expired, expiresAt }) => { when.textContent = `${admin.roles[role]} · ${expired ? admin.expired : admin.expires(formatMoment(expiresAt))}`; },
    };
  }

  #memberView({ id }: Member): ItemView<Member> {
    const { admin } = t.org;
    const [name, about, reset] = [el('span'), el('span', { class: 'when' }), el('span', { class: 'when' })];
    let member: Member;
    const manage = el('button', {
      class: 'icon-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, on: { click: () => this.#manage(manage, member) },
    }, icon('more'));
    return {
      element: el('li', {}, el('div', { class: 'file-name' }, name, about, reset), ...(id === this.#context.me ? [] : [manage])),
      update: (next) => {
        member = next;
        const full = fullName(next);
        name.textContent = full;
        about.textContent = [next.nickname ?? '', admin.roles[next.role], ...(id === this.#context.me ? [admin.you] : [])].join(' · ');
        reset.textContent = !next.reset ? '' : next.reset.usedAt !== null ? admin.resetUsed(formatMoment(next.reset.usedAt)) : admin.resetOpen(formatMoment(next.reset.expiresAt));
        reset.hidden = !next.reset;
        for (const attribute of ['aria-label', 'title']) manage.setAttribute(attribute, admin.manage(full));
      },
    };
  }

  #manage(button: HTMLElement, member: Member): void {
    const { api } = this.#context;
    const { admin } = t.org;
    const { id, role, reset } = member;
    const name = fullName(member);
    openMenu(button, admin.manage(name), [
      role === 'admin' ? { label: admin.makeUser, icon: 'person', run: () => this.#do(async () => {
        if (await confirmAction(admin.makeUserQuestion(name), admin.makeUserText, admin.makeUserButton)) await api.changeRole(id, 'user');
      }) } : { label: admin.makeAdmin, icon: 'shield', run: () => this.#do(() => api.changeRole(id, 'admin')) },
      { label: admin.resetLink, icon: 'link', run: () => this.#do(async () => this.#showLink(name, await api.newReset(id))) },
      ...(reset && reset.usedAt === null ? [{ label: admin.cancelReset, icon: 'close' as const, run: () => this.#do(() => api.cancelReset(id), admin.resetCancelled) }] : []),
      'separator',
      { label: admin.remove, icon: 'trash', danger: true, run: () => this.#do(() => this.#remove(id, name)) },
    ]);
  }

  async #remove(id: string, name: string): Promise<void> {
    const { admin } = t.org;
    const erase = el('input', { attrs: { type: 'checkbox' } });
    const answer = await ask(admin.removeQuestion(name), [
      el('p', { text: admin.removeText }), el('label', { class: 'check-field' }, erase, el('span', { text: admin.eraseToo })), el('p', { class: 'hint', text: admin.eraseHint }),
    ], submit(admin.removeButton, true), () => name);
    if (answer === null) return;
    await this.#context.api.removeUser(id, erase.checked);
    this.#context.show(admin.removed(name));
  }

  #formerView(member: Member): ItemView<Member> {
    const { admin } = t.org;
    const name = fullName(member);
    const erase = textButton(admin.erase, () => this.#do(async () => {
      if (!await confirmAction(admin.eraseQuestion(name), admin.eraseHint, admin.erase)) return;
      await this.#context.api.removeUser(member.id, true);
      this.#context.show(admin.erased);
    }), 'small');
    erase.setAttribute('aria-label', admin.eraseNamed(name));
    return { element: el('li', {}, el('div', { class: 'file-name' }, el('span', { text: name })), erase), update: () => undefined };
  }
}
