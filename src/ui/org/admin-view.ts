import { t } from '../../i18n';
import type { OrgApi } from '../../org/api';
import type { BoardDialogContent } from '../board-dialog';
import { el } from '../dom';
import type { ToastAction } from '../messages';
import { AdminBoards } from './admin-boards';
import { AdminOrg } from './admin-org';
import { AdminPeople } from './admin-people';
import { AdminSpace } from './admin-space';
import { Tabs, type TabPart } from './tabs';

export type AdminTab = keyof typeof t.org.admin.tabs;

export interface AdminContext {
  readonly api: OrgApi;
  /** The admin who is using it. */
  readonly me: string;
  /** Tells the person if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly show: (text: string, action?: ToastAction) => void;
}

export type AdminPart = TabPart;

/** What only the admins do, all in one place (F2-275). */
export class AdminView implements BoardDialogContent {
  readonly element: HTMLElement;

  constructor(context: AdminContext, tab: AdminTab, board?: string) {
    const { title, tabs: names } = t.org.admin;
    const parts = { org: new AdminOrg(context), people: new AdminPeople(context), boards: new AdminBoards(context, board), space: new AdminSpace(context) };
    this.element = el('div', { class: 'admin' }, new Tabs({ id: 'admin', label: title, names, parts, attempt: context.attempt }, tab).element);
  }

  /** The board has nothing to do with it. */
  update(): void {}
}
