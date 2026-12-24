import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, addChecklist, answer, archiveColumn, card, createBoard, expect, expectCards, expectColumns, openCard, panel, part, test, undoInMessage } from './fixtures';

const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');
const redo = (page: Page) => page.keyboard.press('ControlOrMeta+Shift+z');
const message = (page: Page): Locator => page.getByRole('region', { name: 'Messages' });
const top = (page: Page, name: 'Undo' | 'Redo'): Locator => page.getByRole('banner').getByRole('button', { name });
/** What was done, from the last action. */
const actions = (box: Locator): Locator => box.locator('.history > li');
const timeline = (page: Page): Locator => part(page, 'Timeline');
const history = (page: Page): Locator => page.getByRole('dialog', { name: 'History' });

test('undoes and redoes one step at a time, also after a reload', async ({ page }) => {
  await createBoard(page);
  await expect(top(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
  await addCards(page, 'To do', 'one', 'two');
  await card(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'one');
  await undo(page);
  await expectCards(page, 'To do', 'one', 'two');
  await expect(card(page, 'one')).toBeFocused();
  await expect(message(page)).toContainText('Undone: Moved “one” from “To do” to “Doing”.');
  await undo(page);
  await expectCards(page, 'To do', 'one');
  await expect(message(page)).toContainText('It is now in the archive.');

  await page.reload();
  await expectCards(page, 'To do', 'one');
  await redo(page);
  await expectCards(page, 'To do', 'one', 'two');
  await top(page, 'Redo').click();
  await expectCards(page, 'Doing', 'one');
  await expect(top(page, 'Redo')).toHaveAttribute('aria-disabled', 'true');
  // It keeps the focus, and says why nothing happens.
  await expect(top(page, 'Redo')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(message(page)).toContainText('There is nothing to redo.');

  await undo(page);
  await message(page).getByRole('button', { name: 'Redo' }).click();
  await expectCards(page, 'Doing', 'one');
  await addCards(page, 'Done', 'three');
  await expect(top(page, 'Redo')).toHaveAttribute('aria-disabled', 'true');
});

test('quick presses add up', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'a', 'b', 'c', 'd');
  await page.locator('.column-name').first().focus();
  for (let n = 0; n < 4; n += 1) await undo(page);
  await expectCards(page, 'To do');
  for (let n = 0; n < 4; n += 1) await page.keyboard.press('Control+y');
  await expectCards(page, 'To do', 'a', 'b', 'c', 'd');
});

test('the button of a message undoes only that action', async ({ page, context, address }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await archiveColumn(page, 'Doing');
  const other = await context.newPage();
  await other.goto(address);
  await addCards(other, 'To do', 'two');
  await expect(card(page, 'two')).toBeVisible();
  await undoInMessage(page).click();
  await expect(message(page)).toContainText('Something else was done since');
  await expectColumns(page, 'To do', 'Done');
  await expectCards(page, 'To do', 'one', 'two');
});

test('the history tells what was done, and follows undo and redo', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'one');
  await page.getByRole('button', { name: 'History' }).click();
  const items = actions(history(page));
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText('Moved “one” from “To do” to “Doing”');
  await expect(items.nth(0)).toContainText('You · ');
  await expect(items.nth(1)).toContainText('Added “one” to “To do”');
  await expect(items.nth(2).locator('p')).toHaveText(['Named the board “Work”', 'Added the column “To do”', 'Added the column “Doing”', 'Added the column “Done”', /You · /]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await history(page).getByRole('button', { name: 'Undo' }).first().click();
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText('Moved “one” from “Doing” to “To do”');
  await expect(items.nth(0).locator('.step')).toHaveText('Undo');
  await redo(page);
  await expect(items.nth(0).locator('.step')).toHaveText('Redo');
  await page.keyboard.press('Escape');
  await expect(history(page)).toHaveCount(0);
  await expectCards(page, 'Doing', 'one');
  await expect(page.getByRole('button', { name: 'History' })).toBeFocused();
  // Messages are back where they can be reached.
  await undo(page);
  await expect(message(page)).toContainText('Undone');
});

test('older actions are loaded a few at a time', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', ...Array.from({ length: 20 }, (_, n) => `card ${n}`));
  await page.getByRole('button', { name: 'History' }).click();
  await expect(actions(history(page))).toHaveCount(15);
  await history(page).getByRole('button', { name: 'Show older' }).click();
  await expect(actions(history(page))).toHaveCount(21);
  await expect(actions(history(page)).nth(15)).toBeFocused();
  await expect(history(page).getByRole('button', { name: 'Show older' })).toBeHidden();
});

test('the timeline of a card tells all that happened to it, and nothing else', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'other', 'one');
  await card(page, 'one').click();
  const items = actions(timeline(page));
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Created in “To do”');
  await addChecklist(page, 'Plan', 'step');
  await part(page, 'Plan').getByRole('checkbox', { name: 'step' }).click();
  await expect(items.first()).toContainText('Ticked “step”');
  await expect(items).toHaveCount(4);
  await panel(page).getByRole('button', { name: /^Column/ }).click();
  await page.getByRole('menu').getByText('Done', { exact: true }).click();
  await expect(items.first()).toContainText('Moved from “To do” to “Done”');
  await expect(items.first()).toContainText('You · ');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // The last thing in the card.
  await expect(panel(page).locator('.panel-body > section').last()).toHaveAttribute('aria-label', 'Timeline');
});

test('a description written with pauses is one action, with its two versions', async ({ page }) => {
  await openCard(page);
  const items = actions(timeline(page));
  await part(page, 'Description').getByRole('button').first().click();
  await page.keyboard.type('First');
  await expect(items).toHaveCount(2);
  await page.keyboard.type(' and second');
  await panel(page).getByRole('button', { name: 'Close' }).focus();
  await expect(part(page, 'Description')).toContainText('First and second');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Wrote the description');
  // The second save takes the place of the first in the list: a click just before that is lost.
  await expect(async () => {
    await items.first().locator('details').evaluate((details: HTMLDetailsElement) => { details.open = true; });
    await expect(items.first().locator('.version')).toHaveText(['BeforeEmpty', 'AfterFirst and second'], { timeout: 500 });
  }).toPass({ timeout: 5000 });
  await undo(page);
  await expect(part(page, 'Description')).not.toContainText('First');
  await expect(items.first().locator('.step')).toHaveText('Undo');
});

test('comments and files can come back', async ({ page }) => {
  await openCard(page);
  await part(page, 'Comments').getByRole('textbox', { name: 'Write a comment' }).click();
  await page.keyboard.type('Hello');
  await page.keyboard.press('ControlOrMeta+Enter');
  const comments = part(page, 'Comments').locator('.comment-list > li');
  await expect(comments).toHaveCount(1);
  await comments.getByRole('button', { name: 'Delete' }).click();
  await answer(page, 'Delete');
  await expect(comments).toHaveCount(0);
  await undoInMessage(page).click();
  await expect(comments).toHaveCount(1);
  await expect(comments).not.toContainText('edited');

  await part(page, 'Files').locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
  await part(page, 'Files').getByRole('button', { name: 'Remove notes.txt' }).click();
  await answer(page, 'Remove');
  await expect(part(page, 'Files').locator('.file-list > li')).toHaveCount(0);
  await undoInMessage(page).click();
  const [download] = await Promise.all([page.waitForEvent('download'), part(page, 'Files').getByRole('button', { name: 'Download notes.txt' }).click()]);
  expect(await readFile(await download.path(), 'utf8')).toBe('hi');
});

test('the button of a message leaves the focus in the card, and gives back only what it undoes', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'Plan', 'step');
  await part(page, 'Plan').getByRole('textbox', { name: 'Add an item' }).fill('half');
  await part(page, 'Plan').getByRole('button', { name: 'Remove the checklist Plan' }).click();
  await answer(page, 'Remove');
  await panel(page).getByRole('button', { name: /^Column/ }).click();
  await page.getByRole('menu').getByText('Done', { exact: true }).click();
  await expect(actions(timeline(page)).first()).toContainText('Moved from');
  await undoInMessage(page).click();
  await expect(message(page)).toContainText('Something else was done since');
  await expect(page.getByRole('region', { name: 'Texts not saved' })).not.toContainText('half');
  await expect(panel(page).getByRole('button', { name: 'Close' })).toBeFocused();
});

test('undoing the creation of the open card closes it, and says so', async ({ page }) => {
  await openCard(page);
  await undo(page);
  await expect(panel(page)).toHaveCount(0);
  await expectCards(page, 'To do');
  await expect(message(page)).toContainText('Undone: Added “one” to “To do”. It is now in the archive.');
  await redo(page);
  await expectCards(page, 'To do', 'one');
});

test('a label deleted by mistake comes back on its cards', async ({ page }) => {
  await openCard(page);
  await part(page, 'Labels').getByRole('button', { name: 'Edit labels' }).click();
  await page.keyboard.type('Bug');
  await page.keyboard.press('Enter');
  await expect(part(page, 'Labels').locator('.chosen .label')).toHaveText('Bug');
  await part(page, 'Labels').getByRole('button', { name: 'Edit Bug' }).click();
  await part(page, 'Labels').getByRole('button', { name: 'Delete' }).click();
  await answer(page, 'Delete');
  await expect(part(page, 'Labels').locator('.chosen .label')).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Close' }).focus();
  await undo(page);
  await expect(part(page, 'Labels').locator('.chosen .label')).toHaveText('Bug');
});
