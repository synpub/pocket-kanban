import { t } from '../i18n';
import { el } from './dom';

export const HOME = 'https://github.com/synpub/pocket-kanban';
export const STORE = 'https://chromewebstore.google.com/detail/pocket-kanban/pdgopdcljohpnhobognbaabbbpfmloaj';

const section = (title: string, content: readonly HTMLElement[], open = false): HTMLElement =>
  el('details', { attrs: { open } }, el('summary', {}, el('h3', { text: title })), ...content);

/** To another site, in a tab of its own. */
export const link = (text: string, href: string, kind = ''): HTMLElement => el('a', { class: kind, text, attrs: { href, target: '_blank', rel: 'noreferrer' } });

export interface HelpOptions {
  readonly version?: string;
  readonly sections: Readonly<Record<string, { readonly title: string; readonly text: readonly string[] }>>;
}

/** How everything works. The titles are all in sight, and Chrome's own search opens the right one. */
export class HelpView {
  readonly element: HTMLElement;

  constructor({ version, sections }: HelpOptions) {
    const paragraphs = (texts: readonly string[]): readonly HTMLElement[] => texts.map((text) => el('p', { text }));
    this.element = el('div', { class: 'help' },
      ...Object.entries(sections).map(([name, { title, text }]) => section(title, paragraphs(text), name === 'start')),
      section(t.shortcuts.title, [el('p', { text: t.shortcuts.text }), el('dl', {}, ...t.shortcuts.keys.flatMap(([keys, what]) => [el('dt', { text: keys }), el('dd', { text: what })]))]),
      section(t.help.questions, [el('p', { text: t.help.questionsText }), el('p', {}, link(t.help.ask, `${HOME}/issues`)), el('p', {}, link(t.help.privacy, `${HOME}/blob/main/PRIVACY.md`))]),
      ...(version ? [el('p', { class: 'hint', text: t.help.version(version) })] : []));
  }

  update(): void {}
}
