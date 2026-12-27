// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/i18n';
import { OrgError } from '../src/org/error';
import type { Lost } from '../src/sync/copies';
import type { Status } from '../src/sync/status';
import { emptyPasswords, form, nicknameField, passwordField, textField } from '../src/ui/org/form';
import { showLost } from '../src/ui/org/lost-changes';
import { isEnding, spaceBar } from '../src/ui/org/space-bar';
import { StatusButton } from '../src/ui/org/status-button';
import { BOARD, id, USER } from './helpers';

const settle = () => new Promise((resolve) => { setTimeout(resolve); });
beforeEach(() => { document.body.replaceChildren(); });

describe('a form', () => {
  const make = (run: (values: Readonly<Record<string, string>>) => Promise<void>) => {
    const fields = [nicknameField(), passwordField('password', 'Password', 'new-password'), textField('firstName', 'First name')];
    const box = form({ fields, submit: 'Go', run });
    document.body.append(box);
    const submit = () => box.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    return { fields, box, submit, problem: () => box.querySelector('[role=alert]')!.textContent };
  };

  it('is sent once, with what was written', async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const run = vi.fn(() => promise);
    const { fields, submit } = make(run);
    fields[0]!.input.value = 'anna';
    submit();
    submit();
    expect(run).toHaveBeenCalledExactlyOnceWith({ nickname: 'anna', password: '', firstName: '' });
    resolve();
    await settle();
    submit();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([['nickname-taken', undefined, 0], ['weak-password', undefined, 1], ['invalid', 'person.firstName', 2]] as const)('shows %s where it is', async (code, field, n) => {
    const { fields, submit, problem } = make(() => Promise.reject(new OrgError(code, field)));
    submit();
    await settle();
    expect(fields.map(({ input }) => input.hasAttribute('aria-invalid'))).toEqual([0, 1, 2].map((one) => one === n));
    expect(document.activeElement).toBe(fields[n]!.input);
    expect(problem()).toBe('');
  });

  it('shows the rest under it', async () => {
    const { submit, problem } = make(() => Promise.reject(new OrgError('offline')));
    submit();
    await settle();
    expect(problem()).toBe(t.org.problems.offline);
  });

  it('hides the passwords again when it is emptied', () => {
    const { fields, box } = make(() => Promise.resolve());
    const [password, show] = [fields[1]!.input as HTMLInputElement, box.querySelector<HTMLInputElement>('[type=checkbox]')!];
    show.checked = true;
    show.dispatchEvent(new Event('change'));
    expect(password.type).toBe('text');
    box.reset();
    box.dispatchEvent(new Event('reset'));
    expect(password.type).toBe('password');
  });

  it('can forget the passwords, and only them', () => {
    const { fields, box } = make(() => Promise.resolve());
    fields.forEach(({ input }) => { input.value = 'something'; });
    emptyPasswords(box);
    expect(fields.map(({ input }) => input.value)).toEqual(['something', '', 'something']);
  });
});

describe('the state of the board', () => {
  it('says something only when there is something to say, and explains it with a click', () => {
    const [show, reload] = [vi.fn(), vi.fn()];
    const button = new StatusButton(show, reload);
    expect(button.element.hidden).toBe(true);
    button.update({ kind: 'synced' });
    expect([button.element.hidden, button.element.textContent, button.element.getAttribute('aria-label')]).toEqual([false, '', 'Up to date']);
    button.update({ kind: 'offline', pending: 2 });
    expect(button.element.textContent).toBe('Offline');
    button.element.click();
    expect(show.mock.lastCall![0]).toContain('2 changes not sent yet');
    button.update({ kind: 'daily-limit', pending: 0, until: Date.UTC(2027, 0, 2) } satisfies Status);
    button.element.click();
    expect(show.mock.lastCall![0]).toMatch(/it starts again on .*2027/);
    button.update({ kind: 'outdated', pending: 0 });
    button.element.click();
    show.mock.lastCall![1].run();
    expect(reload).toHaveBeenCalledOnce();
    button.update(null);
    expect(button.element.hidden).toBe(true);
  });
});

it('the space is shown as ending from 80%', () => {
  expect([79, 80, 120].map((used) => isEnding({ used, limit: 100 }))).toEqual([false, true, true]);
  const bar = spaceBar('Work', { used: 1_200, limit: 1_000 });
  expect(bar.className).toBe('space ending');
  expect(bar.querySelector('progress')!.value).toBe(100);
  expect(bar.textContent).toContain('100%');
});

describe('the changes that did not arrive', () => {
  const lost = (over: Partial<Lost>): Lost => ({ server: '', user: USER, board: BOARD, n: 1, at: 1, name: 'Work', batch: { id: id('batch'), kind: 'do', ops: [] }, ...over });
  const written = { id: id('batch'), kind: 'do', ops: [{ t: 'card.set', id: id('card'), desc: 'My words' }] } as const;
  const tell = (...all: readonly Lost[]) => {
    const page = { keep: vi.fn(), show: vi.fn(), attempt: vi.fn((work: () => Promise<void>) => work()) };
    showLost(all, page);
    return page;
  };

  it('are kept in sight if the person wrote something', () => {
    const page = tell(lost({ batch: written, why: 'ended' }));
    expect(page.keep.mock.lastCall!.slice(0, 2)).toEqual([t.org.said.endedUnsaved('Work'), ['My words']]);
    // Until they are closed.
    expect(page.attempt).not.toHaveBeenCalled();
    page.keep.mock.lastCall![2]();
    expect(page.attempt).toHaveBeenCalledOnce();
    expect(tell(lost({ batch: written, why: 'full' })).keep.mock.lastCall![0]).toBe(t.org.said.lostFull('Work'));
    expect(tell(lost({ batch: written, refused: [{ n: 0, why: 'missing' }], name: '' })).keep.mock.lastCall![0]).toBe(t.org.said.lost('This board'));
  });

  it('are only mentioned if there is nothing to copy, and not twice if the board is gone', () => {
    const page = tell(lost({ refused: [{ n: 0, why: 'missing' }] }));
    expect(page.keep).not.toHaveBeenCalled();
    expect(page.show).toHaveBeenCalledExactlyOnceWith(t.org.said.lostSimple('Work'));
    expect(page.attempt).toHaveBeenCalledOnce();
    expect(tell(lost({ why: 'ended' })).show).toHaveBeenCalledExactlyOnceWith(t.org.said.ended('Work'));
    const told = { keep: vi.fn(), show: vi.fn(), attempt: vi.fn((work: () => Promise<void>) => work()) };
    showLost([lost({ why: 'ended' })], told, true);
    expect(told.show).not.toHaveBeenCalled();
  });
});
