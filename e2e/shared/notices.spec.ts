import type { Page } from '@playwright/test';
import { addCards, card, chooseInMenu, createBoard, panel, part } from '../fixtures';
import { connected, test } from './extension-fixtures';
import { expect, expectAccessible, expectToFit, luca, signIn, status, type Someone } from './fixtures';

const bell = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Notifications/ });
const box = (page: Page) => page.getByRole('dialog', { name: 'Notifications' });
const expectUnread = (page: Page, n: number) => expect(bell(page)).toHaveAccessibleName(n ? `Notifications: ${n} unread` : 'Notifications', { timeout: 15_000 });

async function close(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
}

async function assign(page: Page, title: string, person: string): Promise<void> {
  await card(page, title).click();
  const people = part(page, 'Assigned to');
  await people.getByRole('button', { name: 'Edit assigned to' }).click();
  await people.getByRole('checkbox', { name: person }).check();
  await panel(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
}

/** Anna has two boards, and is on the first one; Luca is on the other one. */
async function two(anna: Someone, newBrowser: Parameters<typeof luca>[1]): Promise<Page> {
  const { page } = anna;
  await createBoard(page, 'Home');
  await addCards(page, 'To do', 'Pay the bills', 'Clean');
  await chooseInMenu(page, 'Home', 'New board…');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Work');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Work');
  const { page: his } = await luca(anna, newBrowser, { Home: 'Can edit', Work: 'Can edit' });
  if (await his.getByRole('heading', { level: 1 }).textContent() !== 'Work') await chooseInMenu(his, 'Home', 'Work');
  await expect(his).toHaveTitle(/^Work/);
  await chooseInMenu(page, 'Work', 'Home');
  await expect(card(page, 'Clean')).toBeVisible();
  return his;
}

test('whoever is assigned a card is told at once, and finds it with a click', async ({ anna, newBrowser }) => {
  const { page } = anna;
  const his = await two(anna, newBrowser);
  await expectUnread(his, 0);
  await bell(his).click();
  await expect(box(his)).toContainText('Nothing yet.');
  await close(his);

  await assign(page, 'Pay the bills', 'Luca Bianchi');
  await expectUnread(his, 1);
  // Nobody is told about what they do themselves.
  await expectUnread(page, 0);

  await bell(his).click();
  const notice = box(his).getByRole('button', { name: 'Anna Rossi assigned “Pay the bills” to you' });
  await expect(notice).toHaveAccessibleName(/^Unread/);
  await expect(notice).toContainText('Home');
  await expectToFit(his);
  await expectAccessible(his);
  // What arrives meanwhile is added.
  await assign(page, 'Clean', 'Luca Bianchi');
  await expect(box(his).getByRole('listitem')).toHaveCount(2, { timeout: 15_000 });
  await notice.click();
  await expect(his.getByRole('dialog', { name: 'Pay the bills' })).toBeVisible();
  await expect(his).toHaveTitle(/^Home/);
  await expectUnread(his, 1);
  await close(his);

  await bell(his).click();
  await box(his).getByRole('button', { name: 'Mark all as read' }).click();
  await expect(box(his).getByRole('button', { name: 'Mark all as read' })).toBeHidden();
  await close(his);
  await his.reload();
  await expectUnread(his, 0);

  // A card that is no longer there.
  await card(page, 'Clean').click();
  await panel(page).getByRole('button', { name: 'Archive', exact: true }).click();
  await page.locator('.modal').getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(card(page, 'Clean')).toHaveCount(0);
  await expect(card(his, 'Clean')).toHaveCount(0);
  await bell(his).click();
  await box(his).getByRole('button', { name: /Clean/ }).click();
  await expect(his.getByRole('region', { name: 'Messages' })).toContainText('This card is no longer on the board.');
});

test('people are mentioned in a comment, choosing them from a list', async ({ anna, newBrowser }) => {
  const { page } = anna;
  const his = await two(anna, newBrowser);
  await card(page, 'Clean').click();
  const field = page.getByRole('textbox', { name: 'Write a comment' });
  await field.click();
  await page.keyboard.type('Hello @');
  const list = page.getByRole('listbox', { name: 'People to mention' });
  await expect(list.getByRole('option')).toHaveCount(1);
  await expect(list.getByRole('option')).toHaveAccessibleName('Luca Bianchi @luca');
  await expectAccessible(page);
  // Escape closes only the list, and it stays closed for this one.
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.type('x');
  await expect(list).toBeHidden();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('@bia');
  await expect(list.getByRole('option', { selected: true })).toHaveAccessibleName('Luca Bianchi @luca');
  await page.keyboard.press('Enter');
  await expect(field).toHaveText('Hello @luca ');
  await page.keyboard.type('look');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(part(page, 'Comments').locator('.comment-list .mention')).toHaveText('@luca');
  await expect(part(page, 'Comments').locator('.comment-list .mention')).toHaveAttribute('title', 'Luca Bianchi');

  await expectUnread(his, 1);
  await bell(his).click();
  await box(his).getByRole('button', { name: 'Anna Rossi mentioned you on “Clean”' }).click();
  await expect(part(his, 'Comments').locator('.mention')).toHaveText('@luca');
  // What happens on the card in front of them is read as it arrives.
  await his.bringToFront();
  await field.click();
  await page.keyboard.type('@luca');
  await list.getByRole('option').click();
  await page.keyboard.type('again');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(part(his, 'Comments').locator('.mention')).toHaveCount(2);
  const read = () => his.evaluate(async () => (await (await fetch('/api/me/notices')).json() as { data: { read: boolean }[] }).data.map((notice) => notice.read));
  await expect.poll(read, { timeout: 15_000 }).toEqual([true, true]);
  await expectUnread(his, 0);
});

test('people are mentioned in a description too, and told only once', async ({ anna, newBrowser }) => {
  const { page } = anna;
  const his = await two(anna, newBrowser);
  await card(page, 'Clean').click();
  await page.getByRole('button', { name: 'Add a description…' }).click();
  await page.keyboard.type('Ask @luca');
  const list = page.getByRole('listbox', { name: 'People to mention' });
  await expect(list).toBeVisible();
  // Longer than the pause after which a text saves itself: whom to mention is still being chosen.
  await page.waitForTimeout(2_500);
  await expectUnread(his, 0);
  await list.getByRole('option').click();
  await expect(page.getByRole('textbox', { name: 'Description' })).toHaveText('Ask @luca ');
  await expectUnread(his, 1);
  // It saves itself again.
  await page.keyboard.type('about it');
  await close(page);
  await card(page, 'Clean').click();
  await expect(part(page, 'Description').locator('.mention')).toHaveText('@luca');
  await bell(his).click();
  await expect(box(his).getByRole('listitem')).toHaveCount(1);
  await box(his).getByRole('button', { name: 'Anna Rossi mentioned you on “Clean”' }).click();
  await expect(part(his, 'Description')).toContainText('Ask @luca about it');
  await expect(part(his, 'Description').locator('.mention')).toHaveAttribute('title', 'Luca Bianchi');
});

test('who is mentioned in a text saved only after a reload is told too', async ({ anna, newBrowser }) => {
  const { page } = anna;
  const his = await two(anna, newBrowser);
  await card(page, 'Clean').click();
  await page.getByRole('button', { name: 'Add a description…' }).click();
  await page.keyboard.type('Ask @luca, please');
  await page.reload();
  await expectUnread(his, 1);
  await expect(card(page, 'Clean')).toBeVisible();
});

test('each one chooses what to be told about, board by board', async ({ anna, newBrowser }) => {
  const { page } = anna;
  const his = await two(anna, newBrowser);
  await bell(his).click();
  await box(his).getByRole('tab', { name: 'What to tell me' }).click();
  // The board in front of them comes first.
  await expect(box(his).getByRole('combobox', { name: 'Board' }).getByRole('option', { selected: true })).toHaveText('Work');
  const [assigned, added] = ['A card is assigned to me', 'A card is added'].map((name) => box(his).getByRole('checkbox', { name })) as [ReturnType<Page['locator']>, ReturnType<Page['locator']>];
  await box(his).getByRole('combobox', { name: 'Board' }).selectOption('Home');
  await expect(assigned).toBeChecked();
  await expect(added).not.toBeChecked();
  await assigned.uncheck();
  await added.check();
  await expectToFit(his);
  await expectAccessible(his);
  await box(his).getByRole('combobox', { name: 'Board' }).selectOption('Work');
  await expect(assigned).toBeChecked();
  await close(his);
  await his.reload();
  await bell(his).click();
  await box(his).getByRole('tab', { name: 'What to tell me' }).click();
  await box(his).getByRole('combobox', { name: 'Board' }).selectOption('Home');
  await expect(assigned).not.toBeChecked();
  await expect(added).toBeChecked();
  await close(his);

  await assign(page, 'Clean', 'Luca Bianchi');
  await addCards(page, 'To do', 'New one');
  await expectUnread(his, 1);
  await bell(his).click();
  await expect(box(his).getByRole('listitem')).toHaveText([/Anna Rossi added “New one”/]);
});

test('a push is shown by the web app while it is closed, and leads to the card', async ({ anna, server, newBrowser, extension: { context } }) => {
  await two(anna, newBrowser);
  await context.grantPermissions(['notifications'], { origin: server.origin });
  const his = await context.newPage();
  await his.goto(server.origin);
  await signIn(his, 'luca');
  await expect(bell(his)).toBeVisible();
  await his.evaluate(async () => {
    await navigator.serviceWorker.register('/push.js?lang=it');
    await navigator.serviceWorker.ready;
  });
  await his.close();
  await assign(anna.page, 'Clean', 'Luca Bianchi');

  // Here there is nobody who delivers the messages: the test does it.
  const elsewhere = await context.newPage();
  const cdp = await context.newCDPSession(elsewhere);
  const registration = new Promise<string>((resolve) => { cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => { if (registrations[0]) resolve(registrations[0].registrationId); }); });
  await cdp.send('ServiceWorker.enable');
  // Its server hears about it a moment later.
  await expect.poll(async () => (await (await context.request.get(`${server.origin}/api/me/notices/unread`)).json() as { data: { unread: number } }).data.unread).toBe(1);
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: server.origin, registrationId: await registration, data: '' });
  // A page that has nothing to do with the notices.
  const look = await context.newPage();
  const shown = () => look.evaluate(async () => (await (await navigator.serviceWorker.getRegistration('/'))!.getNotifications()).map(({ title, body, data }) => ({ title, body, hash: (data as { hash: string }).hash })));
  await expect.poll(() => context.serviceWorkers().some((worker) => worker.url().includes('/push.js'))).toBe(true);
  await look.waitForTimeout(500);
  await look.goto(`${server.origin}/connect`);
  await expect.poll(async () => (await shown()).map(({ title, body }) => [title, body])).toEqual([['Home', 'Anna Rossi ti ha assegnato “Clean”']]);
  const [{ hash }] = await shown() as unknown as [{ hash: string }];
  expect(hash).toMatch(/^#[\w-]+\/[\w-]+$/);

  const again = await context.newPage();
  await again.goto(`${server.origin}/${hash}`);
  await expect(again.getByRole('dialog', { name: 'Clean' })).toBeVisible();
  // Once it has been read, there is nothing left to say.
  await expectUnread(again, 0);
  await expect.poll(shown).toEqual([]);
  // The list, from a notification about more than one card. The page stays as it is.
  await again.evaluate(() => { navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { hash: '#/notices' } })); });
  await expect(box(again).getByRole('listitem')).toHaveCount(1);
  await expect(again).toHaveURL(new RegExp(`${hash.split('/')[0]}$`));
});

test('the icon of the extension counts what was not read yet', async ({ anna, extension }) => {
  const { page } = anna;
  await createBoard(page, 'Home');
  await addCards(page, 'To do', 'Pay the bills');
  await expect(status(page, 'Up to date')).toBeVisible();
  const mine = await connected(extension, anna);
  await expect(card(mine, 'Pay the bills')).toBeVisible();
  await expectUnread(mine, 0);
  // The system notifications are asked only here: this browser has not been asked yet.
  await bell(mine).click();
  await box(mine).getByRole('tab', { name: 'What to tell me' }).click();
  await expect(box(mine).getByRole('checkbox', { name: 'Show them on this computer' })).not.toBeChecked();
  await expect(box(mine)).toContainText('within 5 minutes');
  await close(mine);

  const [worker] = extension.context.serviceWorkers();
  const badge = () => worker!.evaluate(() => (globalThis as unknown as { chrome: { action: { getBadgeText(of: object): Promise<string> } } }).chrome.action.getBadgeText({}));
  expect(await badge()).toBe('');
});
