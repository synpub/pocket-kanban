import type { Page } from '@playwright/test';
import { addCards, answer, card, chooseInMenu, column, createBoard, expectCards, panel, part } from '../fixtures';
import { connected, test, type Extension } from './extension-fixtures';
import { expect, expectAccessible, expectToFit, luca, status } from './fixtures';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const boardButton = (page: Page, name: string) => page.getByRole('heading', { level: 1 }).getByRole('button', { name });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** A local board with a card on a whiteboard, another one that it depends on, a person typed in by hand, a file, and a deleted comment. */
async function localBoard(extension: Extension): Promise<Page> {
  const page = await extension.open('/board.html');
  await createBoard(page, 'Mine');
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await part(page, 'Files').getByLabel('Files to add').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('some text') });
  await expect(part(page, 'Files').getByText('note.txt')).toBeVisible();
  const people = part(page, 'Assigned to');
  await people.getByRole('button', { name: 'Edit assigned to' }).click();
  await people.getByRole('textbox').fill('Luca Bianchi');
  await page.keyboard.press('Enter');
  await expect(people.getByRole('checkbox')).toHaveCount(1);
  await page.keyboard.press('Escape');
  if (await panel(page).count()) await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await addCards(page, 'Done', 'two');
  await card(page, 'one').click();
  await part(page, 'Depends on').getByRole('button', { name: 'Edit the dependencies' }).click();
  await part(page, 'Depends on').getByRole('button', { name: /^two/ }).click();
  await expect(part(page, 'Depends on')).toContainText('1/1 completed');
  await page.keyboard.press('Escape');
  await chooseInMenu(page, 'View: ', 'New whiteboard…');
  await page.locator('.modal').getByRole('textbox').fill('Plan');
  await answer(page, 'Create whiteboard');
  await page.locator('.note').filter({ has: page.locator('.note-title', { hasText: 'one' }) }).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('.wall .note')).toHaveText(/one/);
  await chooseInMenu(page, 'View: ', 'Columns');
  return page;
}

async function toCopy(page: Page): Promise<void> {
  await boardButton(page, 'Mine').click();
  await page.getByRole('menuitem', { name: 'Copy to Acme…' }).click();
  await expect(heading(page, 'Copy “Mine” to Acme')).toBeVisible();
}

test('copies a local board to a server, matches its people, and deletes it here', async ({ anna, newBrowser, extension }) => {
  test.slow();
  await createBoard(anna.page, 'Work');
  const reader = await luca(anna, newBrowser, { Work: 'Can read' });
  await connected(extension, anna);
  const page = await localBoard(extension);
  await toCopy(page);
  await expect(page.getByText('the comments that were deleted')).toBeVisible();
  await expectAccessible(page);
  await expectToFit(page);
  await page.getByRole('combobox', { name: /Luca Bianchi/ }).selectOption({ label: 'Can edit' });
  await button(page, 'Copy').click();

  await expect(heading(page, 'Is anybody already here?')).toBeFocused();
  await expect(page.getByLabel('Luca Bianchi').locator('option:checked')).toHaveText('Luca Bianchi');
  await expectAccessible(page);
  await expectToFit(page);
  await button(page, 'Next').click();

  await expect(heading(page, '“Mine” is now on Acme')).toBeVisible();
  await expectAccessible(page);
  await expectToFit(page);
  await button(page, 'Delete the local board').click();
  await expect(page).toHaveURL(/shared\.html\?server=/);
  await expectCards(page, 'To do', 'one');
  await expect(status(page, 'Up to date')).toBeVisible();
  await boardButton(page, 'Mine').click();
  await expect(page.getByRole('group', { name: 'On this computer' }).getByRole('menuitemradio')).toHaveCount(0);

  // Luca has it, and is on the card with the account.
  await reader.page.reload();
  await boardButton(reader.page, 'Work').click();
  await reader.page.getByRole('menuitemradio', { name: 'Mine' }).click();
  await expect(card(reader.page, 'one').locator('.badge.needs')).toHaveText('1/1');
  await chooseInMenu(reader.page, 'View: ', 'Plan');
  await expect(reader.page.locator('.wall .note')).toHaveText(/one/);
  await chooseInMenu(reader.page, 'View: ', 'Columns');
  await card(reader.page, 'one').click();
  await expect(part(reader.page, 'Assigned to')).toContainText('Luca Bianchi');
  const [download] = await Promise.all([reader.page.waitForEvent('download'), part(reader.page, 'Files').getByRole('button', { name: /note\.txt/ }).first().click()]);
  expect(await new Response(await download.createReadStream() as unknown as BodyInit).text()).toBe('some text');
});

test('goes on from where it was after the connection is lost, and can be given up', async ({ anna, extension }) => {
  test.slow();
  await connected(extension, anna);
  const page = await localBoard(extension);
  await toCopy(page);
  await page.route('**/api/copies/*/files/*', (route) => route.abort());
  await button(page, 'Copy').click();
  await expect(page.getByRole('alert')).toContainText('cannot be reached');
  await expect(page.getByText('already begun')).toBeVisible();
  await expectAccessible(page);
  await expectToFit(page);
  await anna.page.reload();
  await expect(heading(anna.page, 'Your first shared board')).toBeVisible();

  await button(page, 'Give up the copy').click();
  await expect(boardButton(page, 'Mine')).toBeVisible();
  await expectCards(page, 'To do', 'one');
  await toCopy(page);
  await expect(page.getByText('already begun')).toHaveCount(0);
  await button(page, 'Copy').click();
  await expect(page.getByText('already begun')).toBeVisible();
  await page.unroute('**/api/copies/*/files/*');
  await page.reload();
  await button(page, 'Go on').click();
  await button(page, 'Next').click();
  await button(page, 'Keep the local board').click();
  await expectCards(page, 'To do', 'one');

  // From now on they are two boards.
  await addCards(page, 'To do', 'only there');
  await boardButton(page, 'Mine').click();
  await page.getByRole('group', { name: 'On this computer' }).getByRole('menuitemradio', { name: 'Mine' }).click();
  await expect(page).toHaveURL(/board\.html/);
  await expectCards(page, 'To do', 'one');
  await expect(column(page, 'To do')).not.toContainText('only there');
});

test('does not delete a local board that was changed after it was copied', async ({ anna, extension }) => {
  await connected(extension, anna);
  const page = await localBoard(extension);
  const { hash } = new URL(page.url());
  await toCopy(page);
  await button(page, 'Copy').click();
  await button(page, 'Next').click();
  await expect(heading(page, '“Mine” is now on Acme')).toBeVisible();
  const other = await extension.open(`/board.html${hash}`);
  await addCards(other, 'To do', 'later');
  await button(page, 'Delete the local board').click();
  await expect(heading(page, 'The local board was not deleted')).toBeVisible();
  await expectCards(other, 'To do', 'one', 'later');
});

test('does not delete a local board where something is still being written', async ({ anna, extension }) => {
  await connected(extension, anna);
  const page = await localBoard(extension);
  const { hash } = new URL(page.url());
  await toCopy(page);
  await button(page, 'Copy').click();
  await button(page, 'Next').click();
  const other = await extension.open(`/board.html${hash}`);
  await card(other, 'one').click();
  await part(other, 'Comments').getByRole('textbox').first().click();
  await other.keyboard.type('Half a comment');
  await expect.poll(() => other.evaluate(() => Object.values(localStorage).some((value) => String(value).includes('Half a comment')))).toBe(true);
  await button(page, 'Delete the local board').click();
  await expect(heading(page, 'The local board was not deleted')).toBeVisible();
  await expect(part(other, 'Comments').getByText('Half a comment')).toBeVisible();
});

test('only the admins can copy a board to the server', async ({ anna, newBrowser, extension }) => {
  await createBoard(anna.page, 'Work');
  const user = await luca(anna, newBrowser, { Work: 'Can edit' });
  await connected(extension, user);
  const page = await extension.open('/board.html');
  await createBoard(page, 'Mine');
  await boardButton(page, 'Mine').click();
  await expect(page.getByRole('menuitem', { name: /^Export/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Copy to/ })).toHaveCount(0);
});
