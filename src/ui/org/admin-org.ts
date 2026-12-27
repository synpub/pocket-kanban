import { t } from '../../i18n';
import { ORG_LIMITS } from '../../org/limits';
import { el } from '../dom';
import { hint } from '../parts';
import type { AdminContext, AdminPart } from './admin-view';
import { form, textField } from './form';

/** The name of the Org, and what it says of itself. */
export class AdminOrg implements AdminPart {
  readonly element: HTMLElement = el('div', { class: 'settings' });
  readonly #context: AdminContext;

  constructor(context: AdminContext) {
    this.#context = context;
  }

  async load(): Promise<void> {
    const { api, show } = this.#context;
    // What is being written there stays.
    if (this.element.childElementCount) return;
    const org = await api.org();
    this.element.replaceChildren(form({
      fields: [
        textField('name', t.org.form.orgName, { value: org.name, maxLength: ORG_LIMITS.orgName }),
        textField('description', t.org.form.description, { value: org.description, maxLength: ORG_LIMITS.description, rows: 3 }), hint(t.org.admin.orgHint),
      ],
      submit: t.buttons.save,
      run: async ({ name, description }) => {
        await api.changeOrg({ name, description });
        show(t.org.form.saved);
      },
    }));
  }
}
