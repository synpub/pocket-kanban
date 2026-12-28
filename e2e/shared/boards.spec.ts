import { readFileSync } from 'node:fs';
import { addCards, answer, card, chooseInMenu, column, createBoard, expectCards, expectColumns, panel } from '../fixtures';
import { expect, giveRights, invite, join, luca, openPerson, status, test } from './fixtures';

test('two people work on the same board, from the setup link on', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  await expectColumns(anna.page, 'To do', 'Doing', 'Done');
  await addCards(anna.page, 'To do', 'one');
  const link = await invite(anna.page, 'Luca', 'Bianchi', { Work: 'Can edit' });
  const { page } = await newBrowser();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Join Acme' })).toBeVisible();
  await expect(page.locator('.names').getByRole('listitem')).toHaveText('Work');
  await join(page, link, 'Luca', 'Bianchi');
  // The secret does not stay in the address.
  await expect(page).toHaveURL(/\/#[A-Za-z0-9]{16}$/);
  await expectCards(page, 'To do', 'one');
  await addCards(page, 'To do', 'two');
  await expectCards(anna.page, 'To do', 'one', 'two');
  await expect(page.getByRole('button', { name: 'Up to date' })).toBeVisible();
  // Each one takes back only what they did.
  await anna.page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectCards(page, 'To do', 'two');
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.locator('.history > li').first()).toContainText('Anna Rossi');
});

test('who can only read sees everything and changes nothing', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  await card(anna.page, 'one').click();
  await anna.page.getByRole('radio', { name: 'teal' }).check();
  await anna.page.keyboard.press('Escape');
  const { page } = await luca(anna, newBrowser, { Work: 'Can read' });
  await expectCards(page, 'To do', 'one');
  await expect(status(page, 'Read-only')).toBeVisible();
  for (const name of ['Add a card', 'Add a column', 'Undo', 'Edit title: one']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  await card(page, 'one').click();
  await expect(panel(page)).toContainText('No description.');
  await expect(panel(page).getByRole('region', { name: 'Color' })).toHaveText(/teal$/);
  await expect(panel(page).locator('input:visible:not([readonly]), textarea:visible:not([readonly]), [contenteditable=true]:visible')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await giveRights(anna.page, 'Work', 'Luca Bianchi', 'Can edit');
  await expect(page.getByRole('status')).toHaveText('Now you can change this board.');
  await addCards(page, 'To do', 'two');
  await expectCards(anna.page, 'To do', 'one', 'two');

  // What was being written is not lost with the right to write it.
  await column(page, 'To do').getByRole('button', { name: 'Add a card' }).click();
  await page.keyboard.type('not yet');
  await giveRights(anna.page, 'Work', 'Luca Bianchi', 'Can read');
  const kept = page.getByRole('group', { name: 'Now you can only read this board. This was not saved:' });
  await expect(kept).toContainText('not yet');
  await expect(page.getByRole('region', { name: 'Messages' })).toBeEmpty();

  await giveRights(anna.page, 'Work', 'Luca Bianchi', 'Does not see it');
  await expect(page.getByRole('heading', { name: 'No boards yet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Messages' })).toContainText('“Work” was deleted, or you can no longer see it.');
});

test('the work goes on without a connection', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  const { page, context } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await expect(status(page, 'Up to date')).toBeVisible();
  await context.setOffline(true);
  await expect(status(page, 'Offline')).toBeVisible();
  await addCards(page, 'To do', 'from Luca');
  await addCards(anna.page, 'To do', 'from Anna');
  await status(page, 'Offline').click();
  await expect(page.getByRole('status')).toContainText('1 change not sent yet: kept in this browser.');
  await context.setOffline(false);
  await expect(status(page, 'Up to date')).toBeVisible({ timeout: 20_000 });
  await expect(column(page, 'To do').locator('.card')).toHaveCount(2);
  await expect(card(anna.page, 'from Luca')).toBeVisible();
  const order = await column(page, 'To do').locator('.card-title').allTextContents();
  await expectCards(anna.page, 'To do', ...order);
});

test('an attachment reaches the others', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one');
  const { page } = await luca(anna, newBrowser, { Work: 'Can read' });
  await card(anna.page, 'one').click();
  await panel(anna.page).locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello from Anna') });
  await card(page, 'one').click();
  await expect(panel(page)).toContainText('notes.txt');
  const download = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: /notes\.txt/ }).first().click();
  expect(readFileSync(await (await download).path(), 'utf8')).toBe('hello from Anna');
});

test('a board can be described, renamed, and deleted for everybody', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  const { page } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await chooseInMenu(anna.page, 'Work', 'Board description…');
  await anna.page.locator('.modal textarea').fill('What we do\nand why');
  await answer(anna.page, 'Save');
  await expect(async () => {
    await page.keyboard.press('Escape');
    await chooseInMenu(page, 'Work', 'About this board…');
  }).toPass();
  await expect(page.getByRole('dialog', { name: 'Work' })).toContainText('What we do');
  await page.keyboard.press('Escape');
  await chooseInMenu(anna.page, 'Work', 'Rename board…');
  await anna.page.getByRole('textbox', { name: 'Name', exact: true }).fill('Plans');
  await answer(anna.page, 'Rename');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plans');
  await chooseInMenu(anna.page, 'Plans', 'Delete board…');
  await anna.page.locator('.modal').getByRole('textbox').fill('Plans');
  await answer(anna.page, 'Delete forever');
  await expect(anna.page.getByRole('heading', { name: 'Your first shared board' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No boards yet' })).toBeVisible();
});

test('what is done on a board just before going to another one is not left behind', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  const { page } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await expect(status(page, 'Up to date')).toBeVisible();
  await addCards(anna.page, 'To do', 'one');
  await expectCards(page, 'To do', 'one');
  await chooseInMenu(anna.page, 'Work', 'New board…');
  await anna.page.getByRole('textbox', { name: 'Name', exact: true }).fill('Home');
  await answer(anna.page, 'Create board');
  await expect(anna.page.getByRole('heading', { level: 1 })).toHaveText('Home');
  await chooseInMenu(anna.page, 'Home', 'Work');
  await addCards(anna.page, 'To do', 'in a hurry');
  await chooseInMenu(anna.page, 'Work', 'Home');
  await expect(anna.page.getByRole('heading', { level: 1 })).toHaveText('Home');
  await expectCards(page, 'To do', 'one', 'in a hurry');
});

test('what could not be sent is shown, also if the board was taken away while it was closed', async ({ anna, newBrowser, server }) => {
  await createBoard(anna.page, 'Work');
  const { page, context } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await expect(status(page, 'Up to date')).toBeVisible();
  await context.setOffline(true);
  await addCards(page, 'To do', 'my long idea');
  await page.close();
  await giveRights(anna.page, 'Work', 'Luca Bianchi', 'Does not see it');
  await context.setOffline(false);
  const again = await context.newPage();
  await again.goto(server.origin);
  await expect(again.getByRole('heading', { name: 'No boards yet' })).toBeVisible();
  const kept = again.getByRole('group', { name: '“Work” was deleted, or you can no longer see it. This was not sent:' });
  await expect(kept).toContainText('my long idea');
  await again.getByRole('region', { name: 'Not saved' }).getByRole('button', { name: 'Close' }).click();
  // Reloading in that very instant would show it again: better twice than never.
  await expect.poll(() => again.evaluate(async () => {
    const [{ name }] = await indexedDB.databases() as [{ name: string }];
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error!);
    });
    const count = await new Promise<number>((resolve) => {
      const request = db.transaction('lost').objectStore('lost').count();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return count;
  })).toBe(0);
  await again.reload();
  await expect(again.getByRole('heading', { name: 'No boards yet' })).toBeVisible();
  await expect(kept).toHaveCount(0);
});

test('signing out asks about what is still being typed', async ({ anna: { page } }) => {
  await createBoard(page, 'Work');
  await expect(status(page, 'Up to date')).toBeVisible();
  await column(page, 'To do').getByRole('button', { name: 'Add a card' }).click();
  await page.keyboard.type('half a thought');
  await openPerson(page, 'Sign out');
  await expect(page.getByRole('dialog', { name: 'Sign out?' })).toContainText('1 change or text has not reached the server.');
  await answer(page, 'Cancel');
  await expect(column(page, 'To do').getByRole('textbox')).toHaveValue('half a thought');
});
