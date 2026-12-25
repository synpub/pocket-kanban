import { browser } from 'wxt/browser';
import { t } from '../i18n';
import { el } from './dom';

const HOME = 'https://github.com/synpub/pocket-kanban';

const section = (title: string, content: readonly HTMLElement[], open = false): HTMLElement =>
  el('details', { attrs: { open } }, el('summary', {}, el('h3', { text: title })), ...content);

const link = (text: string, href: string): HTMLElement => el('a', { text, attrs: { href, target: '_blank', rel: 'noreferrer' } });

/** How everything works. The titles are all in sight, and Chrome's own search opens the right one. */
export class HelpView {
  readonly element: HTMLElement;

  constructor() {
    const paragraphs = (texts: readonly string[]): readonly HTMLElement[] => texts.map((text) => el('p', { text }));
    // As a plain web page there is no version to tell.
    const version = browser?.runtime?.getManifest().version;
    this.element = el('div', { class: 'help' },
      ...Object.entries(t.help.sections).map(([name, { title, text }]) => section(title, paragraphs(text), name === 'start')),
      section(t.shortcuts.title, [el('p', { text: t.shortcuts.text }), el('dl', {}, ...t.shortcuts.keys.flatMap(([keys, what]) => [el('dt', { text: keys }), el('dd', { text: what })]))]),
      section(t.help.questions, [el('p', { text: t.help.questionsText }), el('p', {}, link(t.help.ask, `${HOME}/issues`)), el('p', {}, link(t.help.privacy, `${HOME}/blob/main/PRIVACY.md`))]),
      ...(version ? [el('p', { class: 'hint', text: t.help.version(version) })] : []));
  }

  update(): void {}
}
