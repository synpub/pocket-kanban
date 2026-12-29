// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/i18n';
import { OrgError } from '../src/org/error';
import { HOME, STORE } from '../src/ui/help-view';
import { extensionHelp } from '../src/ui/org/extension-help';

const settle = () => new Promise((resolve) => { setTimeout(resolve); });
const CODE = { code: `https://kanban.example/connect#${'a'.repeat(43)}`, expiresAt: Date.UTC(2027, 0, 2, 10) };
beforeEach(() => { document.body.replaceChildren(); });

describe('the page about the extension', () => {
  const make = (connectionCode: () => Promise<typeof CODE>) => {
    const ask = vi.fn(connectionCode);
    const element = extensionHelp({ connectionCode: ask });
    document.body.append(element);
    const button = (name: string) => [...element.querySelectorAll('button')].find(({ textContent }) => textContent === name)!;
    const said = (role: string) => element.querySelector(`[role=${role}]`)!.textContent;
    return { ask, element, button, said, code: () => element.querySelector('input')?.value };
  };

  it('says what it is for, and makes a code only when it is asked to', async () => {
    const { ask, element, button, code } = make(() => Promise.resolve(CODE));
    expect([...element.querySelectorAll('.names li')].map(({ textContent }) => textContent)).toEqual(t.org.extension.adds);
    expect(ask).not.toHaveBeenCalled();
    button(t.org.extension.make).click();
    button(t.org.extension.make).click();
    await settle();
    expect(ask).toHaveBeenCalledOnce();
    expect(code()).toBe(CODE.code);
    // The one before stops working: only the last one is there.
    button(t.org.extension.make).click();
    await settle();
    expect(element.querySelectorAll('input')).toHaveLength(1);
  });

  it('sends to the store first, and then to the source', () => {
    const { element } = make(() => Promise.resolve(CODE));
    const links = [...element.querySelectorAll('a')];
    expect(links.map(({ textContent, href }) => [textContent, href])).toEqual([[t.org.extension.get, STORE], [t.org.extension.source, HOME]]);
    expect(links.map((link) => link.classList.contains('primary'))).toEqual([true, false]);
    expect(links.every(({ target, rel }) => target === '_blank' && rel === 'noreferrer')).toBe(true);
  });

  it('copies the code, or leaves it ready to be copied by hand', async () => {
    const { element, button, said } = make(() => Promise.resolve(CODE));
    button(t.org.extension.make).click();
    await settle();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce();
    button(t.org.extension.copy).click();
    await settle();
    expect(write).toHaveBeenCalledExactlyOnceWith(CODE.code);
    expect(said('status')).toBe(t.org.extension.copied);
    write.mockRejectedValueOnce(new Error('no'));
    button(t.org.extension.copy).click();
    await settle();
    expect(document.activeElement).toBe(element.querySelector('input'));
  });

  it('says why there is no code, and lets it be asked again', async () => {
    const { button, said, code, ask } = make(() => Promise.reject(new OrgError('offline')));
    button(t.org.extension.make).click();
    await settle();
    expect(said('alert')).toBe(t.org.problems.offline);
    expect(code()).toBeUndefined();
    ask.mockResolvedValueOnce(CODE);
    button(t.org.extension.make).click();
    await settle();
    expect([said('alert'), code()]).toEqual(['', CODE.code]);
  });
});
