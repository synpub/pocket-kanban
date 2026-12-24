import type { Page } from '@playwright/test';
import { addCards, answer, archiveColumn, card, chooseInMenu, column, createBoard, expect, expectCards, expectColumns, test } from './fixtures';

/** The same board in two tabs. */
async function twoTabs(page: Page): Promise<Page> {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expectCards(other, 'To do', 'one', 'two', 'three');
  await page.bringToFront();
  return other;
}
async function press(page: Page, title: string, key: string): Promise<void> {
  await card(page, title).focus();
  await page.keyboard.press(key);
}

test('goes on editing a card while another tab moves the ones around it, or the card itself', async ({ page }) => {
  const other = await twoTabs(page);
  await card(page, 'two').press('F2');
  const editor = page.getByRole('textbox', { name: 'Card title' });
  await page.keyboard.type('half typ');
  await press(other, 'one', 'Shift+ArrowRight');
  await expectCards(page, 'Doing', 'one');
  await expect(editor).toBeFocused();
  await press(other, 'two', 'Shift+ArrowRight');
  await expect(column(page, 'Doing').getByRole('textbox', { name: 'Card title' })).toBeFocused();
  await press(other, 'three', 'Shift+ArrowRight');
  await expectCards(page, 'To do');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('ped');
  await page.keyboard.press('Enter');
  await expect(card(page, 'half typed')).toBeFocused();
});

test('typing goes nowhere dangerous when another tab archives the card being edited', async ({ page }) => {
  const other = await twoTabs(page);
  await card(page, 'two').press('F2');
  await page.keyboard.type('half');
  await press(other, 'two', 'Delete');
  await answer(other, 'Archive');
  await expectCards(page, 'To do', 'one', 'three');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  await expect(page.locator('.column-name', { hasText: 'To do' })).toBeFocused();
  await expectCards(page, 'To do', 'one', 'three');
});

test('an open menu, field and new column name survive columns moved by another tab', async ({ page }) => {
  const other = await twoTabs(page);
  await column(page, 'Done').getByRole('button', { name: 'Add a card' }).click();
  await chooseInMenu(other, 'Column menu: Doing', 'Move left');
  await expectColumns(page, 'Doing', 'To do', 'Done');
  await expect(column(page, 'Done').getByRole('textbox', { name: 'Card title' })).toBeFocused();
  await page.getByRole('button', { name: 'Column menu: To do' }).click();
  await chooseInMenu(other, 'Column menu: Done', 'Move left');
  await expectColumns(page, 'Doing', 'Done', 'To do');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
});

test('shows what was being typed in a column that another tab archives', async ({ page }) => {
  const other = await twoTabs(page);
  await column(page, 'Doing').getByRole('button', { name: 'Add a card' }).click();
  await page.keyboard.type('precious words');
  await archiveColumn(other, 'Doing');
  await expectColumns(page, 'To do', 'Done');
  await expect(page.locator('.toast')).toContainText('precious words');
});

test('undo goes back through what was done in every tab, in order', async ({ page }) => {
  const other = await twoTabs(page);
  await press(page, 'one', 'Shift+ArrowRight');
  await archiveColumn(other, 'To do');
  await expectColumns(page, 'Doing', 'Done');
  await card(page, 'one').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.toast')).toContainText('Undone: Archived the column “To do”.');
  await expectColumns(page, 'To do', 'Doing', 'Done');
  await expectCards(page, 'Doing', 'one');
  await page.keyboard.press('ControlOrMeta+z');
  await expectCards(other, 'Doing');
  await expect(card(other, 'one')).toBeVisible();
});

test('a board created in another tab replaces the welcome page', async ({ page, context, address }) => {
  const other = await context.newPage();
  await other.goto(address);
  await createBoard(other, 'Elsewhere');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Elsewhere');
});
