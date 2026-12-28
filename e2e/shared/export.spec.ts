import { addCards, answer, card, createBoard, expectCards, panel, part } from '../fixtures';
import { connected, test } from './extension-fixtures';
import { expect, luca, status } from './fixtures';

test('an admin exports a shared board from the web app, and the extension imports it as a local one', async ({ anna, newBrowser, extension }) => {
  test.slow();
  const { page } = anna;
  await createBoard(page, 'Work');
  await addCards(page, 'To do', 'one');
  const user = await luca(anna, newBrowser, { Work: 'Can edit' });
  await card(user.page, 'one').click();
  await part(user.page, 'Files').getByLabel('Files to add').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('some text') });
  await expect(part(user.page, 'Files').getByText('note.txt')).toBeVisible();
  await user.page.keyboard.press('Escape');
  await expect(status(page, 'Up to date')).toBeVisible();

  // Only the admins find it.
  await user.page.getByRole('heading', { level: 1 }).getByRole('button').click();
  await expect(user.page.getByRole('menuitemradio', { name: 'Work' })).toBeVisible();
  await expect(user.page.getByRole('menuitem', { name: /^Export/ })).toHaveCount(0);

  await page.getByRole('heading', { level: 1 }).getByRole('button').click();
  await page.getByRole('menuitem', { name: /^Export/ }).click();
  await expect(page.getByText('it becomes a local board')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), answer(page, 'Export')]);
  expect(download.suggestedFilename()).toMatch(/^Work .*\.zip$/);

  await connected(extension, anna);
  const local = await extension.open('/board.html');
  const [chooser] = await Promise.all([local.waitForEvent('filechooser'), local.getByRole('button', { name: 'Import a board' }).click()]);
  await chooser.setFiles(await download.path());
  await expectCards(local, 'To do', 'one');
  await card(local, 'one').click();
  await expect(part(local, 'Files').getByText('note.txt')).toBeVisible();
  await local.keyboard.press('Escape');
  await expect(panel(local)).toHaveCount(0);
  await local.getByRole('button', { name: /History/ }).click();
  await expect(local.getByText(/Luca Bianchi ·/).first()).toBeVisible();
  await expect(local.getByText(/Anna Rossi ·/).first()).toBeVisible();
});
