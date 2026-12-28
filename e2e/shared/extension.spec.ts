import type { Page } from '@playwright/test';
import { addCards, answer, card, createBoard, expectCards } from '../fixtures';
import { connected, newCode, paste, test, type Extension } from './extension-fixtures';
import { expect, expectAccessible, expectToFit, openPerson, status } from './fixtures';

const boardButton = (page: Page, name: string) => page.getByRole('heading', { level: 1 }).getByRole('button', { name });
const upToDate = (page: Page) => expect(status(page, 'Up to date')).toBeVisible();
/** How many rows the extension has of its servers. */
const kept = (page: Page) => page.evaluate(async () => {
  const database = await new Promise<IDBDatabase>((resolve) => { const open = indexedDB.open('pocket-kanban'); open.onsuccess = () => resolve(open.result); });
  const names = ['servers', 'shared', 'outbox', 'lost'];
  const tx = database.transaction(names);
  const counts = await Promise.all(names.map((name) => new Promise<number>((resolve) => { const count = tx.objectStore(name).count(); count.onsuccess = () => resolve(count.result); })));
  database.close();
  return counts;
});

test('connects to a server, and shows its boards after the local ones', async ({ anna, extension }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await extension.open('/board.html');
  await createBoard(page, 'Mine');
  await boardButton(page, 'Mine').click();
  await page.getByRole('menuitem', { name: 'Connect to a server…' }).click();
  await paste(page, 'https://kanban.example/connect');
  await expect(page.getByLabel('Connection code')).toHaveAccessibleDescription(/not a connection code/);
  const code = await newCode(anna);
  await paste(page, code);
  await expectCards(page, 'To do', 'one');
  await addCards(page, 'To do', 'from the extension');
  await expectCards(anna.page, 'To do', 'one', 'from the extension');

  await boardButton(page, 'Work').click();
  await expect(page.getByRole('group', { name: 'On this computer' }).getByRole('menuitemradio')).toHaveText(['Mine']);
  await expect(page.getByRole('group', { name: 'Acme' }).getByRole('menuitemradio', { name: 'Work' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'Mine' }).click();
  await expect(boardButton(page, 'Mine')).toBeVisible();
  await boardButton(page, 'Mine').click();
  await page.getByRole('menuitemradio', { name: 'Work' }).click();
  await expectCards(page, 'To do', 'one', 'from the extension');

  // The same code does not work twice, and the person sees where they are connected.
  const again = await extension.open('/shared.html?connect');
  await paste(again, code);
  await expect(again.getByLabel('Connection code')).toHaveAccessibleDescription(/already used/);
  await openPerson(anna.page, 'Your profile…');
  await expect(anna.page.getByRole('listitem').filter({ hasText: 'Extension in' })).toBeVisible();
});

test('opens the shared boards without a connection, and sends later what was done', async ({ anna, extension }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await connected(extension, anna);
  await expectCards(page, 'To do', 'one');
  await upToDate(page);
  await extension.context.setOffline(true);
  await page.reload();
  await expectCards(page, 'To do', 'one');
  await addCards(page, 'To do', 'on the train');
  await expect(status(page, 'Offline')).toBeVisible();
  await expectCards(anna.page, 'To do', 'one');
  await extension.context.setOffline(false);
  await expectCards(anna.page, 'To do', 'one', 'on the train');
});

test('when its session is ended from the web app, what was not sent waits for the same person', async ({ anna, extension }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await connected(extension, anna);
  await expectCards(page, 'To do', 'one');
  await upToDate(page);
  await extension.context.setOffline(true);
  await addCards(page, 'To do', 'not sent');
  await openPerson(anna.page, 'Your profile…');
  await anna.page.getByRole('button', { name: /^Sign out from Extension in/ }).click();
  await expect(anna.page.getByRole('listitem').filter({ hasText: 'Extension in' })).toHaveCount(0);
  await anna.page.keyboard.press('Escape');
  await extension.context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Acme is no longer connected' })).toBeVisible();
  await expect(card(page, 'one')).toHaveCount(0);
  await paste(page, await newCode(anna));
  await expectCards(page, 'To do', 'one', 'not sent');
  await expectCards(anna.page, 'To do', 'one', 'not sent');
});

test('disconnecting asks first, and leaves nothing', async ({ anna, extension }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await connected(extension, anna);
  await upToDate(page);
  const other = await extension.open('/shared.html?connect');
  await other.goto(page.url());
  await expectCards(other, 'To do', 'one');
  expect(await kept(page)).toEqual([1, 1, 0, 0]);
  await openPerson(page, 'Disconnect…');
  await expect(page.getByText('On the server nothing changes')).toBeVisible();
  await answer(page, 'Disconnect');
  for (const one of [page, other]) await expect(one).toHaveURL(`${extension.origin}/board.html`);
  expect(await kept(page)).toEqual([0, 0, 0, 0]);
  await openPerson(anna.page, 'Your profile…');
  await expect(anna.page.getByText('This browser')).toBeVisible();
  await expect(anna.page.getByRole('listitem').filter({ hasText: 'Extension in' })).toHaveCount(0);
});

const popupOf = async (extension: Extension): Promise<Page> => {
  const popup = await extension.open('/popup.html');
  await expect(popup.getByLabel('Title')).toBeFocused();
  return popup;
};

test('the popup adds cards to the shared boards, also to those never opened here', async ({ anna, extension }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await connected(extension, anna);
  await expectCards(page, 'To do', 'one');
  await upToDate(page);
  await boardButton(anna.page, 'Work').click();
  await anna.page.getByRole('menuitem', { name: 'New board…' }).click();
  await anna.page.getByRole('textbox', { name: 'Name', exact: true }).fill('Never opened');
  await answer(anna.page, 'Create board');
  await expect(boardButton(anna.page, 'Never opened')).toBeVisible();
  await page.reload();
  await upToDate(page);
  await page.goto(`${extension.origin}/board.html`);
  await createBoard(page, 'Mine');

  const popup = await popupOf(extension);
  await expect(popup.locator('optgroup')).toHaveCount(2);
  await popup.getByLabel('Board').selectOption('Work');
  await popup.getByLabel('Column').selectOption('To do');
  await popup.getByLabel('Title').fill('from the popup');
  await Promise.all([popup.waitForEvent('close'), popup.keyboard.press('Enter')]);

  const again = await popupOf(extension);
  await expect(again.getByLabel('Board').locator('option:checked')).toHaveText('Work');
  await again.getByLabel('Board').selectOption('Never opened');
  await again.getByLabel('Column').selectOption('Doing');
  await again.getByLabel('Title').fill('the first');
  await Promise.all([again.waitForEvent('close'), again.getByRole('button', { name: 'Add card' }).click()]);
  await expectCards(anna.page, 'Doing', 'the first');
  await boardButton(anna.page, 'Never opened').click();
  await anna.page.getByRole('menuitemradio', { name: 'Work' }).click();
  await expectCards(anna.page, 'To do', 'one', 'from the popup');
});

test('without a connection the card of the popup waits, and the service worker sends it with no page open', async ({ anna, server, extension }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await connected(extension, anna);
  await upToDate(page);
  await page.goto('about:blank');
  const worker = extension.context.serviceWorkers()[0]!;
  // The connection of the service worker is not that of the pages.
  await worker.evaluate((origin) => {
    const real = fetch;
    Object.assign(globalThis, { real, fetch: (address: string, init: RequestInit) => (String(address).startsWith(origin) ? Promise.reject(new TypeError('offline')) : real(address, init)) });
  }, server.origin);
  const popup = await popupOf(extension);
  await popup.getByLabel('Title').fill('later');
  await popup.keyboard.press('Enter');
  await expect(popup.getByRole('alert')).toContainText('will be sent later');
  await expect(popup.getByRole('button', { name: 'Add card' })).toHaveCount(0);
  await Promise.all([popup.waitForEvent('close'), popup.getByRole('button', { name: 'Close' }).click()]);
  await expectCards(anna.page, 'To do', 'one');
  await worker.evaluate(async () => {
    Object.assign(globalThis, { fetch: (globalThis as unknown as { real: typeof fetch }).real });
    const { alarms } = (globalThis as unknown as { chrome: { alarms: { get(name: string): Promise<unknown>; create(name: string, how: object): Promise<void> } } }).chrome;
    if (!await alarms.get('outbox')) throw new Error('nothing scheduled');
    await alarms.create('outbox', { when: Date.now() });
  });
  await expectCards(anna.page, 'To do', 'one', 'later');
});

test('the pages of the local boards cannot connect to anything', async ({ server, extension }) => {
  const reaches = (page: Page) => page.evaluate((origin) => fetch(`${origin}/api/server`).then(({ ok }) => ok, () => false), server.origin);
  const connects = (page: Page) => page.evaluate((origin) => { try { new WebSocket(origin.replace('http', 'ws')); return true; } catch { return false; } }, server.origin);
  const refused: string[] = [];
  extension.context.on('console', (message) => { if (/Content Security Policy/.test(message.text())) refused.push(message.text()); });
  for (const path of ['/board.html', '/popup.html']) {
    const page = await extension.context.newPage();
    page.removeAllListeners('console');
    await page.goto(extension.origin + path);
    expect(await reaches(page), path).toBe(false);
  }
  expect(refused.length).toBeGreaterThan(0);
  const shared = await extension.open('/shared.html?connect');
  expect([await reaches(shared), await connects(shared)]).toEqual([true, true]);
});

test('its pages are accessible, and fit in a narrow window', async ({ anna, extension }) => {
  test.slow();
  const check = async (page: Page): Promise<void> => {
    await expectAccessible(page);
    await expectToFit(page);
  };
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const page = await extension.open('/shared.html?connect');
  await check(page);
  await paste(page, await newCode(anna));
  await expectCards(page, 'To do', 'one');
  await upToDate(page);
  const local = await extension.open('/board.html');
  await expect(local.getByRole('button', { name: 'Boards of Acme' })).toBeVisible();
  await expectAccessible(local);
  await createBoard(local, 'Mine');
  await boardButton(local, 'Mine').click();
  await expect(local.getByRole('group', { name: 'Acme' })).toBeVisible();
  await expectAccessible(local);
  await expectAccessible(await popupOf(extension));
  await openPerson(anna.page, 'Your profile…');
  await anna.page.getByRole('button', { name: /^Sign out from Extension in/ }).click();
  await expect(page.getByRole('heading', { name: 'Acme is no longer connected' })).toBeVisible();
  await check(page);
});
