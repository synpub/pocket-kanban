import { addCards, answer, createBoard, expectCards } from '../fixtures';
import { expect, field, fillPerson, invite, join, luca, manage, openPerson, PASSWORD, setUp, signIn, status, test, toBoards } from './fixtures';

const NEW = 'quiet-Harbor-77';

test('the server says what is missing before it is set up, and lets an admin back in after', async ({ server, newBrowser }) => {
  const { page } = await newBrowser();
  await page.goto(server.origin);
  await expect(page.getByRole('heading', { name: 'This server is not ready yet' })).toBeVisible();
  await page.goto(`${server.origin}/setup#${'x'.repeat(43)}`);
  await expect(page.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
  await setUp(page, await server.setupLink());

  const again = await newBrowser();
  await again.page.goto(await server.setupLink());
  await expect(again.page.getByRole('heading', { name: 'Go back to managing Acme' })).toBeVisible();
  await again.page.getByLabel('Who are you?').selectOption({ label: 'Anna Rossi (anna)' });
  await expect(field(again.page, 'First name')).toBeHidden();
  // The nickname is that of who has been chosen.
  await field(again.page, 'New password').fill('my-anna-password');
  await expect(again.page.getByRole('listitem').filter({ hasText: 'Without your nickname' })).toContainText('(not respected)');
  await field(again.page, 'New password').fill(NEW);
  await again.page.getByRole('button', { name: 'Save and enter' }).click();
  await expect(again.page.getByRole('heading', { name: 'Your first shared board' })).toBeVisible();
  // The old password, and the sessions made with it, are over.
  await page.reload();
  await signIn(page, 'anna');
  await expect(page.getByText('The nickname or the password is wrong.')).toBeVisible();
});

test('says what is wrong next to where it is, and keeps what was written', async ({ anna, newBrowser }) => {
  const link = await invite(anna.page, 'Luca', 'Bianchi');
  const { page } = await newBrowser();
  await page.goto(link);
  await fillPerson(page, 'Luca', 'Bianchi');
  await field(page, 'Nickname').fill('anna');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(field(page, 'Nickname')).toBeFocused();
  await expect(field(page, 'Nickname')).toHaveAccessibleDescription(/Somebody already has this nickname/);
  await field(page, 'Nickname').fill('luca');
  await field(page, 'Password').fill('short');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(field(page, 'Password')).toHaveAccessibleDescription(/too short/);
  await expect(field(page, 'Nickname')).not.toHaveAccessibleDescription(/already/);
  await field(page, 'Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join' }).click();
  await toBoards(page);
  await expect(page.getByRole('heading', { name: 'No boards yet' })).toBeVisible();
});

test('the extension is recommended after joining, and connected with a code', async ({ anna, server, newBrowser }) => {
  const { page } = anna;
  await openPerson(page, 'Browser extension…');
  const box = page.getByRole('dialog', { name: 'The browser extension' });
  await expect(box.getByRole('link', { name: 'Get the extension' })).toBeVisible();
  await box.getByRole('button', { name: 'Create a code' }).click();
  const code = await box.getByRole('textbox', { name: 'Connection code' }).inputValue();
  expect(code).toMatch(new RegExp(`^${server.origin}/connect#[\\w-]{43}$`));
  // Opened by mistake, it says what to do, and is not used up.
  const other = await newBrowser();
  await other.page.goto(code);
  await expect(other.page.getByRole('heading', { name: 'This is a connection code' })).toBeVisible();
  const origin = `chrome-extension://${'a'.repeat(32)}`;
  const response = await fetch(`${server.origin}/api/connect`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ secret: code.split('#')[1] }) });
  expect(response.status).toBe(200);
  await page.keyboard.press('Escape');
  await openPerson(page, 'Your profile…');
  await expect(page.getByRole('listitem').filter({ hasText: 'Extension in' })).toBeVisible();
});

test('everybody finds the extension in the bar at the top, not only the admins', async ({ anna, newBrowser }) => {
  const user = await luca(anna, newBrowser);
  for (const { page } of [anna, user]) {
    await page.getByRole('banner').getByRole('button', { name: 'Get the extension' }).click();
    const box = page.getByRole('dialog', { name: 'The browser extension' });
    await expect(box.getByRole('link', { name: 'Get the extension' })).toHaveAttribute('href', /^https:\/\/chromewebstore\.google\.com\/detail\/pocket-kanban\/[a-p]{32}$/);
    await expect(box.getByRole('link', { name: 'Source code on GitHub' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
  }
  // With its words, and still with room for the name of the board.
  await createBoard(anna.page, 'The plan of the whole year');
  for (const width of [1920, 1761, 1440, 1280, 1101]) {
    await anna.page.setViewportSize({ width, height: 800 });
    expect((await anna.page.getByRole('banner').getByText('Get the extension').boundingBox())!.width).toBeGreaterThan(80);
    const { scroll, client, name } = await anna.page.getByRole('banner').evaluate((bar) => ({ scroll: bar.scrollWidth, client: bar.clientWidth, name: bar.querySelector('h1, .board-button')?.getBoundingClientRect().width ?? 0 }));
    expect(scroll).toBeLessThanOrEqual(client);
    expect(name).toBeGreaterThan(150);
  }
  // A phone cannot have it, and has little room.
  await user.page.setViewportSize({ width: 390, height: 800 });
  await expect(user.page.getByRole('button', { name: 'Get the extension' })).toBeHidden();
  await openPerson(user.page, 'Browser extension…');
  await expect(user.page.getByRole('dialog', { name: 'The browser extension' })).toBeVisible();
});

test('signing out leaves nothing in the browser', async ({ anna, server }) => {
  const { page, context } = anna;
  await createBoard(page, 'Work');
  await addCards(page, 'To do', 'a secret plan');
  await expect(status(page, 'Up to date')).toBeVisible();
  const other = await context.newPage();
  await other.goto(server.origin);
  await expectCards(other, 'To do', 'a secret plan');
  await openPerson(page, 'Sign out');
  for (const one of [page, other]) await expect(one.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const kept = await page.evaluate(async () => {
    const all: unknown[] = [];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error!);
      });
      for (const store of db.objectStoreNames) {
        all.push(...await new Promise<unknown[]>((resolve) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
        }));
      }
      db.close();
    }
    return JSON.stringify([all, { ...localStorage }, { ...sessionStorage }]);
  });
  expect(kept).not.toContain('secret plan');
  expect(kept).not.toContain('Work');
  expect(kept).not.toContain('Anna');
  await signIn(page, 'anna');
  await expectCards(page, 'To do', 'a secret plan');
});

test('what was not sent waits for the person who wrote it, and only for them', async ({ anna, server, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  const { page, context } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await expect(status(page, 'Up to date')).toBeVisible();
  await context.setOffline(true);
  await expect(status(page, 'Offline')).toBeVisible();
  await addCards(page, 'To do', 'only here');
  await context.clearCookies();
  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('What you had not sent yet is still here')).toBeVisible();

  await signIn(page, 'anna');
  await expect(page.getByRole('heading', { name: 'Somebody else has used this browser' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'luca');
  await expectCards(page, 'To do', 'only here');
  await expectCards(anna.page, 'To do', 'only here');
  expect(new URL(page.url()).origin).toBe(server.origin);
});

test('a person changes their name, nickname and password', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  const { page } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await addCards(page, 'To do', 'one');
  await expectCards(anna.page, 'To do', 'one');
  await openPerson(page, 'Your profile…');
  const profile = page.getByRole('dialog', { name: 'Your profile' });
  await field(page, 'Last name').fill('Verdi');
  await profile.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  const nickname = profile.getByRole('region', { name: 'Nickname' });
  const own = nickname.getByLabel('Nickname', { exact: true });
  await expect(own).toHaveValue('luca');
  await expect(own).toHaveAccessibleDescription(/This is your nickname now/);
  await own.fill('anna');
  await expect(nickname.getByText('Taken: somebody already has it.')).toBeVisible();
  await own.fill('verdi');
  await expect(nickname.getByText('Free: you can have it.')).toBeVisible();
  await nickname.getByLabel('Current password').fill('wrong-Password-1');
  await nickname.getByRole('button', { name: 'Change' }).click();
  await expect(nickname.getByText('The current password is wrong.')).toBeVisible();
  await nickname.getByLabel('Current password').fill(PASSWORD);
  await nickname.getByRole('button', { name: 'Change' }).click();
  await expect(own).toHaveValue('verdi');
  await expect(nickname.getByText('This is your nickname now.')).toBeVisible();
  await expect(nickname.getByLabel('Current password')).toHaveValue('');

  const second = await newBrowser();
  await second.page.goto(page.url());
  await signIn(second.page, 'verdi');
  await expectCards(second.page, 'To do', 'one');
  const password = profile.getByRole('region', { name: 'Password', exact: true });
  await password.getByLabel('Current password').fill(PASSWORD);
  // For the password managers.
  await expect(password.locator('[autocomplete=username]')).toHaveValue('verdi');
  const chosen = password.getByLabel('New password');
  await chosen.fill('my-verdi-password');
  await expect(password.getByRole('listitem').filter({ hasText: 'Without your nickname' })).toContainText('(not respected)');
  await chosen.fill(NEW);
  await expect(password.getByRole('listitem').filter({ hasText: '(respected)' })).toHaveCount(4);
  await chosen.locator('xpath=..').getByRole('button', { name: 'Show password' }).click();
  await expect(chosen).toHaveAttribute('type', 'text');
  await password.getByRole('button', { name: 'Change' }).click();
  await expect(chosen).toHaveValue('');
  await expect(chosen).toHaveAttribute('type', 'password');
  await expect(second.page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
  await signIn(second.page, 'verdi', NEW);
  await expectCards(second.page, 'To do', 'one');

  // The others see the new name on what was done before too.
  await anna.page.getByRole('button', { name: 'History' }).click();
  await expect(anna.page.locator('.history > li').first()).toContainText('Luca Verdi');
});

test('an admin helps who has forgotten the password, and removes who leaves', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  const { page, context } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await addCards(page, 'To do', 'one');
  await expectCards(anna.page, 'To do', 'one');
  await manage(anna.page, 'Luca Bianchi', 'Link for a new password');
  const link = await anna.page.getByRole('textbox', { name: 'The link for Luca Bianchi' }).inputValue();
  const second = await newBrowser();
  await second.page.goto(link);
  await expect(second.page.getByText('Hello Luca. Your nickname is still “luca”.')).toBeVisible();
  await field(second.page, 'New password').fill(NEW);
  await second.page.getByRole('button', { name: 'Save and enter' }).click();
  await expectCards(second.page, 'To do', 'one');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
  await context.close();

  await anna.page.keyboard.press('Escape');
  await manage(anna.page, 'Luca Bianchi', 'Remove…');
  await anna.page.getByLabel('Also replace their name with “Former member”, everywhere').check();
  await answer(anna.page, 'Remove');
  await expect(anna.page.getByRole('button', { name: 'Manage Luca Bianchi' })).toHaveCount(0);
  await anna.page.keyboard.press('Escape');
  await expect(second.page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
  await anna.page.getByRole('button', { name: 'History' }).click();
  await expect(anna.page.locator('.history > li').filter({ hasText: 'Added “one”' })).toContainText('Former member');
  await expect(anna.page.locator('.history')).not.toContainText('Luca');
});

test('there is always an admin', async ({ anna, newBrowser }) => {
  await openPerson(anna.page, 'Your profile…');
  const leave = anna.page.getByRole('region', { name: 'Leave the organization' });
  await leave.getByLabel('Current password').fill(PASSWORD);
  await leave.getByRole('button', { name: 'Leave…' }).click();
  await answer(anna.page, 'Leave');
  await expect(leave.getByText('There must be at least one admin.')).toBeVisible();
  await anna.page.keyboard.press('Escape');

  const { page } = await luca(anna, newBrowser);
  await manage(anna.page, 'Luca Bianchi', 'Make an admin');
  await expect(anna.page.getByText('luca · Admin')).toBeVisible();
  await page.getByRole('button', { name: 'Look again' }).click();
  await openPerson(page, 'Administration…');
  await expect(page.getByRole('dialog', { name: 'Administration' })).toBeVisible();
});

test('who gets another link in the same tab sees that one', async ({ anna, newBrowser }) => {
  const first = await invite(anna.page, 'Luca', 'Bianchi');
  const second = await invite(anna.page, 'Marta', 'Neri');
  const { page } = await newBrowser();
  await page.goto(first);
  await expect(field(page, 'First name')).toHaveValue('Luca');
  await page.goto(second);
  await expect(field(page, 'First name')).toHaveValue('Marta');
  await join(page, second, 'Marta', 'Neri');
  await expect(page.getByRole('heading', { name: 'No boards yet' })).toBeVisible();
});
