import { t } from '../../i18n';
import type { BoardRights, Rights, Role, SharedBoardInfo } from '../../org/answers';
import type { NewInvitation } from '../../org/api';
import { el } from '../dom';
import { rightsChoice } from './admin-boards';
import { choice, form, personFields } from './form';

/** Who to invite, as what, and to which boards. */
export function inviteForm(boards: readonly SharedBoardInfo[], invite: (invitation: NewInvitation) => Promise<void>): HTMLElement {
  const { roles, roleHints } = t.org.admin;
  const about = el('p', { class: 'hint', text: roleHints.user });
  const rights = boards.map((board) => ({ board, select: rightsChoice(board.name, 'none') }));
  const given = el('fieldset', { class: 'choices' }, el('legend', { class: 'visually-hidden', text: t.org.admin.tabs.boards }),
    ...rights.map(({ board, select }) => el('div', { class: 'given' }, el('span', { text: board.name }), select)));
  given.hidden = !boards.length;
  const role = choice<Role>('role', t.org.form.role, { user: roles.user, admin: roles.admin }, 'user', (next) => {
    about.textContent = roleHints[next];
    given.hidden = next === 'admin' || !boards.length;
  });
  const chosen = (): readonly BoardRights[] => rights.filter(({ select }) => select.value !== 'none').map(({ board, select }) => ({ id: board.id, rights: select.value as Rights }));
  return form({
    fields: [...personFields(), role, about, given], submit: t.org.admin.inviteButton,
    run: ({ firstName, lastName, role: as }) => invite({ firstName, lastName, ...(as === 'admin' ? { role: 'admin' } : { role: 'user', boards: chosen() }) }),
  });
}
