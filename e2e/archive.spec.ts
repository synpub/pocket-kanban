import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, answer, archiveColumn, card, createBoard, expect, expectCards, expectColumns, test, undoInMessage } from './fixtures';

const archive = (page: Page): Locator => page.getByRole('dialog', { name: 'Archive' });
const rows = (page: Page): Locator => archive(page).locator('.file-name > span:first-child');
const message = (page: Page): Locator => page.getByRole('region', { name: 'Messages' });
const open = (page: Page) => page.getByRole('button', { name: 'Archive', exact: true }).click();

async function archiveCard(page: Page, title: string): Promise<void> {
  await card(page, title).focus();
  await page.keyboard.press('Delete');
  await answer(page, 'Archive');
  await expect(card(page, title)).toHaveCount(0);
}

test('gives back cards and columns', async ({ page }) => {
  await createBoard(page);
  await open(page);
  await expect(archive(page)).toContainText('The archive is empty.');
  await page.keyboard.press('Escape');
  await addCards(page, 'To do', 'one', 'two', 'three');
  await archiveCard(page, 'two');
  await open(page);
  await expect(rows(page)).toHaveText(['two']);
  await archive(page).getByRole('button', { name: 'Restore two' }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(message(page)).toContainText('“two” restored to “To do”');
  await undoInMessage(page).click();
  await expect(rows(page)).toHaveText(['two']);
  await archive(page).getByRole('button', { name: 'Restore two' }).click();
  await page.keyboard.press('Escape');
  await expectCards(page, 'To do', 'one', 'two', 'three');

  await archiveColumn(page, 'To do');
  await open(page);
  await expect(archive(page).getByRole('region', { name: 'Archived columns' })).toContainText('3 cards');
  await archive(page).getByRole('button', { name: 'Restore To do' }).click();
  await page.keyboard.press('Escape');
  await expectColumns(page, 'To do', 'Doing', 'Done');
  await expectCards(page, 'To do', 'one', 'two', 'three');
});

test('gives back a card whose column is in the archive too', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await archiveCard(page, 'one');
  await archiveColumn(page, 'To do');
  await open(page);
  await expect(archive(page)).toContainText('From “To do”, which is in the archive too');
  await archive(page).getByRole('button', { name: 'Restore one' }).click();
  await expect(message(page)).toContainText('“one” restored to “Doing”');
  await undoInMessage(page).click();
  await expect(rows(page)).toHaveText(['To do', 'one']);
  await archive(page).getByRole('button', { name: 'Restore one' }).click();
  await page.keyboard.press('Escape');
  await expectCards(page, 'Doing', 'one');
});

test('deletes forever, after asking', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'secret', 'other');
  await archiveCard(page, 'secret');
  await open(page);
  await archive(page).getByRole('button', { name: 'Delete forever secret' }).click();
  await expect(page.locator('.modal')).toContainText('This cannot be undone.');
  await answer(page, 'Cancel');
  await expect(archive(page)).toBeVisible();
  await expect(rows(page)).toHaveText(['secret']);
  await archive(page).getByRole('button', { name: 'Delete forever secret' }).click();
  await answer(page, 'Delete forever');
  await expect(message(page)).toContainText('“secret” deleted forever.');
  await expect(undoInMessage(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('dialog', { name: 'History' }).locator('.history')).toContainText('other');
  await expect(page.getByRole('dialog', { name: 'History' }).locator('.history')).not.toContainText('secret');
  await page.keyboard.press('Escape');

  await archiveColumn(page, 'To do');
  await open(page);
  await archive(page).getByRole('button', { name: 'Delete forever To do' }).click();
  await expect(page.locator('.modal')).toContainText('It will be deleted with its 1 card');
  await answer(page, 'Delete forever');
  await expect(rows(page)).toHaveCount(0);
  await page.reload();
  await expectColumns(page, 'Doing', 'Done');
});

test('is searched, and follows the other tabs', async ({ page, context }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'Call the printer', 'Backup');
  await archiveCard(page, 'Call the printer');
  await archiveCard(page, 'Backup');
  await open(page);
  const search = archive(page).getByRole('searchbox');
  await search.fill('PRINTER call');
  await expect(rows(page)).toHaveText(['Call the printer']);
  await search.fill('nothing');
  await expect(archive(page)).toContainText('Nothing in the archive has these words.');
  await search.fill('');
  await expect(rows(page)).toHaveCount(2);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  const other = await context.newPage();
  await other.goto(page.url());
  await open(other);
  await archive(other).getByRole('button', { name: 'Restore Backup' }).click();
  await expect(rows(page)).toHaveText(['Call the printer']);
});

test('deletes nothing when the board has changed while asking', async ({ page }) => {
  await createBoard(page, 'First');
  await addCards(page, 'To do', 'one');
  await archiveCard(page, 'one');
  const first = page.url();
  await page.getByRole('button', { name: 'First', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New board…' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Second');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Second');
  const second = new URL(page.url()).hash;
  await page.goto(first);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('First');
  await open(page);
  await archive(page).getByRole('button', { name: 'Delete forever one' }).click();
  await page.evaluate((hash) => { location.hash = hash; }, second);
  await expect(page.locator('h1')).toHaveText('Second');
  await answer(page, 'Delete forever');
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(message(page)).not.toContainText('deleted forever');
  await page.goto(first);
  await open(page);
  await expect(rows(page)).toHaveText(['one']);
});
