// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/i18n';
import { OrgError } from '../src/org/error';
import type { Lost } from '../src/sync/copies';
import type { Status } from '../src/sync/status';
import { form, textField } from '../src/ui/org/form';
import { showLost } from '../src/ui/org/lost-changes';
import { nicknameField, ownNicknameField } from '../src/ui/org/nickname-field';
import { currentPasswordField, newPasswordField } from '../src/ui/org/password-field';
import { isEnding, spaceBar } from '../src/ui/org/space-bar';
import { StatusButton } from '../src/ui/org/status-button';
import { BOARD, id, USER } from './helpers';

const settle = () => new Promise((resolve) => { setTimeout(resolve); });
beforeEach(() => { document.body.replaceChildren(); });

describe('a form', () => {
  const make = (run: (values: Readonly<Record<string, string>>) => Promise<void>) => {
    const fields = [nicknameField(), newPasswordField('Password', () => 'anna'), textField('firstName', 'First name')];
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

  it('shows on the nickname that it is in the password, if the password is not being chosen', async () => {
    const nickname = nicknameField();
    const box = form({ fields: [nickname, currentPasswordField()], submit: 'Go', run: () => Promise.reject(new OrgError('password-has-nickname')) });
    document.body.append(box);
    box.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await settle();
    expect(nickname.element.querySelector('.problem')!.textContent).toBe(t.org.problems['password-has-nickname']);
  });

  it('shows the rest under it', async () => {
    const { submit, problem } = make(() => Promise.reject(new OrgError('offline')));
    submit();
    await settle();
    expect(problem()).toBe(t.org.problems.offline);
  });

  it('hides the passwords again when it is emptied', () => {
    const { fields, box } = make(() => Promise.resolve());
    const [password, eye] = [fields[1]!.input as HTMLInputElement, box.querySelector<HTMLButtonElement>('.eye')!];
    expect([password.type, eye.getAttribute('aria-label'), eye.type]).toEqual(['password', t.org.form.show, 'button']);
    eye.click();
    expect([password.type, eye.getAttribute('aria-label')]).toEqual(['text', t.org.form.hide]);
    eye.click();
    expect(password.type).toBe('password');
    eye.click();
    box.dispatchEvent(new Event('reset'));
    expect([password.type, eye.getAttribute('aria-label')]).toEqual(['password', t.org.form.show]);
  });
});

const write = (input: { value: string; dispatchEvent(event: Event): boolean }, text: string): void => {
  input.value = text;
  input.dispatchEvent(new Event('input'));
};

it('the current password starts empty, and says what it is for', () => {
  const { input } = currentPasswordField();
  expect([input.value, input.getAttribute('placeholder')]).toEqual(['', t.org.form.toConfirm]);
});

describe('a new password', () => {
  const make = (nickname = 'anna') => {
    const now = { nickname };
    const field = newPasswordField('New password', () => now.nickname);
    document.body.append(field.element);
    const quality = field.element.querySelector<HTMLElement>('.quality')!;
    const states = () => [...quality.querySelectorAll('li')].map((rule) => rule.dataset.state);
    return { now, field, quality, states, strength: () => quality.querySelector('.strength-name')!.textContent };
  };

  it('is judged while it is being written', async () => {
    const { field, states, strength } = make();
    await vi.waitFor(() => { expect(states()).toEqual(['waiting', 'waiting', 'waiting', 'waiting']); });
    expect(strength()).toBe('');
    write(field.input, 'plum');
    await vi.waitFor(() => { expect(states()).toEqual(['waiting', 'waiting', 'waiting', 'met']); });
    expect(strength()).toBe(t.org.form.strengths.weak);
    write(field.input, 'Password123');
    await vi.waitFor(() => { expect(states()).toEqual(['met', 'met', 'broken', 'met']); });
    write(field.input, 'plum-Tractor-42');
    await vi.waitFor(() => { expect(states()).toEqual(['met', 'met', 'met', 'met']); });
    expect(strength()).toBe(t.org.form.strengths.good);
  });

  it('is not corrected or sent to a spelling service while it is visible', () => {
    const { input } = make().field;
    expect(['spellcheck', 'autocapitalize', 'autocorrect'].map((name) => input.getAttribute(name))).toEqual(['false', 'none', 'off']);
  });

  it('says how strong it is only when that changes', async () => {
    const { field, quality, strength } = make();
    write(field.input, 'pl');
    await vi.waitFor(() => { expect(strength()).toBe(t.org.form.strengths.weak); });
    const said = quality.querySelector('.strength-name')!.firstChild;
    write(field.input, 'plu');
    await settle();
    expect(quality.querySelector('.strength-name')!.firstChild).toBe(said);
  });

  it('shows only what is about the last letter', async () => {
    const { field, states } = make();
    for (const text of ['Password123', 'plum-Tractor-42', 'Password123', 'plum-Tractor-42']) write(field.input, text);
    await vi.waitFor(() => { expect(states()).toEqual(['met', 'met', 'met', 'met']); });
    await settle();
    expect(states()).toEqual(['met', 'met', 'met', 'met']);
  });

  it('is judged again when the nickname changes', async () => {
    const { now, field, states } = make();
    write(field.input, 'plum-Tractor-42');
    await vi.waitFor(() => { expect(states()[3]).toBe('met'); });
    now.nickname = ' TRACTOR ';
    field.look();
    await vi.waitFor(() => { expect(states()[3]).toBe('broken'); });
  });

  it('no longer shows what the server said about the one before', () => {
    const { field } = make();
    field.complain('Too short');
    expect(field.input.hasAttribute('aria-invalid')).toBe(true);
    write(field.input, 'plum');
    expect(field.input.hasAttribute('aria-invalid')).toBe(false);
  });
});

describe('one’s own nickname', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = (isFree: (nickname: string) => Promise<boolean> = (nickname) => Promise.resolve(nickname !== 'luca')) => {
    const ask = vi.fn(isFree);
    const field = ownNicknameField('anna', ask);
    const status = field.element.querySelector<HTMLElement>('.field-status')!;
    const input = field.input as HTMLInputElement;
    const type = async (text: string) => {
      write(input, text);
      await vi.advanceTimersByTimeAsync(400);
    };
    return { ask, field, input, status, type, state: () => status.dataset.state };
  };

  it('is there from the start, and is not asked about', async () => {
    const { ask, input, status, state, type } = make();
    expect([input.value, state(), status.textContent]).toEqual(['anna', 'current', t.org.form.nicknameIs.current]);
    expect(input.validity.customError).toBe(true);
    await type(' Anna ');
    expect(state()).toBe('current');
    expect(ask).not.toHaveBeenCalled();
  });

  it('says whether another one is free', async () => {
    const { ask, input, state, status, type } = make();
    write(input, 'verdi');
    expect(state()).toBe('checking');
    const said = status.lastChild;
    write(input, 'verdi.');
    expect(status.lastChild).toBe(said);
    await type('Verdi.1');
    expect(ask).toHaveBeenCalledExactlyOnceWith('verdi.1');
    expect([state(), status.textContent, input.validity.customError]).toEqual(['free', t.org.form.nicknameIs.free, false]);
    await type('luca');
    expect([state(), status.textContent, input.validity.customError]).toEqual(['taken', t.org.form.nicknameIs.taken, true]);
    await type('l');
    expect([state(), status.textContent]).toEqual(['invalid', t.org.wrongNickname]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('does not mind late answers', async () => {
    const first = Promise.withResolvers<boolean>();
    const { state, type } = make((nickname) => (nickname === 'slow' ? first.promise : Promise.resolve(true)));
    await type('slow');
    await type('quick');
    expect(state()).toBe('free');
    first.resolve(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe('free');
  });

  it('can be sent anyway if the server does not answer', async () => {
    const { input, state, status, type } = make(() => Promise.reject(new OrgError('offline')));
    await type('verdi');
    expect([state(), status.textContent, input.validity.customError]).toEqual(['unknown', t.org.problems.offline, false]);
  });

  it('becomes the current one, and gives way to what the server says', async () => {
    const { field, input, state, status, type } = make();
    await type('verdi');
    field.complain('Taken');
    expect(status.hidden).toBe(true);
    field.setCurrent('verdi');
    expect([input.value, input.defaultValue, state(), status.hidden, input.hasAttribute('aria-invalid')]).toEqual(['verdi', 'verdi', 'current', false, false]);
    await type('anna');
    expect(state()).toBe('free');
  });
});

describe('the state of the board', () => {
  it('says something only when there is something to say, and explains it with a click', async () => {
    const [show, reload] = [vi.fn(), vi.fn()];
    const button = new StatusButton(show, () => Promise.resolve({ text: 'Too old.', action: { label: 'Reload', run: reload } }));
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
    await settle();
    expect(show.mock.lastCall![0]).toBe('Too old.');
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
