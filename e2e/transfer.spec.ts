import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { addCards, answer, card, chooseInMenu, createBoard, expect, expectCards, panel, part, test } from './fixtures';

const message = (page: Page) => page.getByRole('region', { name: 'Messages' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

async function save(page: Page, start: () => Promise<void>): Promise<{ path: string; name: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), start()]);
  return { path: await download.path(), name: download.suggestedFilename() };
}
async function choose(page: Page, start: () => Promise<void>, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), start()]);
  await chooser.setFiles(file);
}

test('exports a board and imports it, attachments and history included', async ({ page, context, address }, info) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await card(page, 'one').click();
  await part(page, 'Files').getByLabel('Files to add').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('PK\u0003\u0004 inside') });
  await expect(part(page, 'Files')).toContainText('note.txt');
  await page.keyboard.press('Escape');
  await chooseInMenu(page, 'Work', 'Export board…');
  await expect(page.locator('.modal')).toContainText('comments that were deleted');
  const { path, name } = await save(page, () => answer(page, 'Export'));
  expect(name).toMatch(/^Work \d{4}-\d\d-\d\d\.zip$/);
  await expect(message(page)).toContainText('“Work” exported.');
  // Other programs can open it.
  expect(execFileSync('unzip', ['-t', path]).toString()).toContain('No errors detected');

  await choose(page, () => chooseInMenu(page, 'Work', 'Import a board…'), path);
  await expect(message(page)).toContainText('“Work” imported.');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Work' })).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expectCards(page, 'To do', 'one', 'two');
  await card(page, 'one').click();
  const file = await save(page, () => part(page, 'Files').getByRole('button', { name: 'Download note.txt' }).click());
  expect(await readFile(file.path, 'utf8')).toBe('PK\u0003\u0004 inside');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await page.locator('.column-name').first().focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(message(page)).toContainText('Undone');

  // In a new browser there is nothing yet.
  const copy = info.outputPath('board.zip');
  await writeFile(copy, await readFile(path));
  await page.evaluate(() => { indexedDB.deleteDatabase('pocket-kanban'); });
  const fresh = await context.newPage();
  await page.close();
  await fresh.goto(address);
  await choose(fresh, () => fresh.getByRole('button', { name: 'Import a board' }).click(), copy);
  await expect(heading(fresh)).toHaveText('Work');
  await expectCards(fresh, 'To do', 'one', 'two');
});

test('says why a file cannot be imported, and changes nothing', async ({ page }) => {
  await createBoard(page);
  const start = () => chooseInMenu(page, 'Work', 'Import a board…');
  await choose(page, start, { name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('hello') });
  await expect(message(page)).toContainText('This file is not a board exported from Pocket Kanban.');
  await expect(heading(page)).toHaveText('Work');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(1);
});

test('offers a copy before deleting a board', async ({ page }) => {
  await createBoard(page);
  await chooseInMenu(page, 'Work', 'Delete board…');
  await page.locator('.modal').getByRole('button', { name: 'Export it first' }).click();
  await save(page, () => answer(page, 'Export'));
  await expect(heading(page)).toHaveText('Work');
  await chooseInMenu(page, 'Work', 'Delete board…');
  await page.getByLabel('Type Work to confirm').fill('Work');
  await answer(page, 'Delete forever');
  await expect(page.getByRole('button', { name: 'Create a board' })).toBeVisible();
});
