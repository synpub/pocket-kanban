import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, card, chooseDay, chooseInMenu, column, createBoard, expect, expectCards, panel, part, test } from './fixtures';

const button = (page: Page): Locator => page.getByRole('button', { name: /^Filter/ });
const box = (page: Page): Locator => page.getByRole('dialog', { name: 'Filters' });
const active = (page: Page): Locator => page.getByRole('region', { name: 'Active filters' });
const clear = (page: Page): Locator => active(page).getByRole('button', { name: 'Clear filters' });
const message = (page: Page): Locator => page.getByRole('region', { name: 'Messages' });
const search = async (page: Page, text: string): Promise<void> => {
  await button(page).click();
  await box(page).getByRole('searchbox').fill(text);
  await page.keyboard.press('Enter');
  await expect(box(page)).toBeHidden();
};

test('finds cards by their text, and keeps their number', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'alpha', 'beta', 'gamma', 'alphabet');
  await expect(clear(page)).toBeHidden();
  await button(page).click();
  await expect(box(page).getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('ALPHA');
  // The board follows while typing, behind the box.
  await expectCards(page, 'To do', 'alpha', 'alphabet');
  await expect(column(page, 'To do').locator('.number')).toHaveText(['1', '4']);
  await expect(column(page, 'To do').locator('.count')).toHaveText('2 / 4');
  await expect(column(page, 'Doing').locator('.count')).toHaveText('0');
  await expect(button(page)).toHaveAccessibleName('Filter 1 on');
  await expect(page.getByRole('status')).toContainText('2 of 4 cards shown');
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeFocused();

  await page.reload();
  await expectCards(page, 'To do', 'alpha', 'alphabet');
  await clear(page).click();
  await expectCards(page, 'To do', 'alpha', 'beta', 'gamma', 'alphabet');
  await expect(button(page)).toBeFocused();
  await page.reload();
  await expect(clear(page)).toBeHidden();
});

test('filters by label, person, date and column', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await addCards(page, 'Done', 'three');
  await card(page, 'one').click();
  await part(page, 'Labels').getByRole('button').first().click();
  await part(page, 'Labels').getByRole('textbox', { name: 'Label name' }).fill('Bug');
  await page.keyboard.press('Enter');
  await chooseDay(page, '2020-01-01');
  await expect(panel(page)).toContainText('Overdue');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);

  await page.locator('.column-name').first().focus();
  await page.keyboard.press('f');
  await box(page).getByRole('checkbox', { name: 'Bug' }).check();
  await expect(page.locator('.card-title')).toHaveText(['one']);
  await box(page).getByRole('checkbox', { name: 'No label' }).check();
  await expect(page.locator('.card-title')).toHaveText(['one', 'two', 'three']);
  await box(page).getByRole('checkbox', { name: 'Not completed' }).check();
  await expect(page.locator('.card-title')).toHaveText(['one', 'two']);
  await box(page).getByRole('checkbox', { name: 'Overdue' }).check();
  await expect(box(page)).toContainText('No people yet.');
  await expect(page.locator('.card-title')).toHaveText(['one']);
  await expect(button(page)).toHaveAccessibleName('Filter 4 on');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  await box(page).getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.card-title')).toHaveText(['one', 'two', 'three']);
  await expect(box(page).getByRole('searchbox')).toBeFocused();
});

test('shows how many cards each choice has, and removes the filters one by one', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await addCards(page, 'Done', 'three');
  await button(page).click();
  const pill = (name: string): Locator => box(page).getByRole('checkbox', { name });
  await expect(pill('Not completed')).toHaveAccessibleName('Not completed 2 cards');
  await expect(pill('Overdue')).toHaveAccessibleName('Overdue 0 cards');
  await page.keyboard.type('tw');
  await expect(pill('Not completed')).toHaveAccessibleName('Not completed 1 card');
  await pill('No due date').check();
  await pill('Not completed').check();
  await expect(box(page)).toContainText('1 of 3 cards');
  await page.keyboard.press('Escape');
  await expect(active(page)).toContainText('1 of 3 cards');
  await expect(active(page).getByRole('listitem')).toHaveText(['“tw”', 'No due date', 'Not completed']);
  await active(page).getByRole('button', { name: 'Remove the filter No due date' }).press('Enter');
  await expect(active(page).getByRole('button', { name: 'Remove the filter Not completed' })).toBeFocused();
  await button(page).click();
  await pill('No due date').check();
  await page.keyboard.press('Escape');
  await active(page).getByRole('button', { name: 'Remove the filter “tw”' }).click();
  await expectCards(page, 'To do', 'one', 'two');
  await expect(active(page).getByRole('button', { name: 'Remove the filter No due date' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(active(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await button(page).click();
  await page.keyboard.type(`nothing like this ${'long '.repeat(30)}`);
  // Cut, but it can still be removed.
  const long = active(page).getByRole('listitem').getByRole('button');
  expect(await long.evaluate((cut) => cut.scrollWidth <= cut.clientWidth)).toBe(true);
  await expect(active(page)).toContainText('No card matches');
  await box(page).getByRole('button', { name: 'Clear the search' }).click();
  await expect(box(page).getByRole('searchbox')).toBeFocused();
  await expect(active(page)).toBeHidden();
});

test('moves cards past those that are hidden', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'a1', 'x', 'a2', 'y', 'a3');
  await search(page, 'a');
  await card(page, 'a1').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expectCards(page, 'To do', 'a2', 'a1', 'a3');
  // A card taken while it is still flying to its place would slip away from the pointer.
  await page.waitForFunction(() => !document.getAnimations().length);
  await card(page, 'a3').dragTo(card(page, 'a2'), { targetPosition: { x: 30, y: 3 } });
  await expectCards(page, 'To do', 'a3', 'a2', 'a1');
  await clear(page).click();
  await expectCards(page, 'To do', 'x', 'a3', 'a2', 'a1', 'y');
});

test('says where a card went when the filters hide it', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'first');
  await search(page, 'first');
  await column(page, 'To do').getByRole('button', { name: 'Add a card' }).click();
  await page.keyboard.type('second');
  await page.keyboard.press('Enter');
  await expect(message(page)).toContainText('“second” is in “To do”, but the filters hide it.');
  await message(page).getByRole('button', { name: 'Clear filters' }).click();
  await expectCards(page, 'To do', 'first', 'second');
  await expect(card(page, 'second')).toBeFocused();
});

test('says it also for a card moved from its panel', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await button(page).click();
  await box(page).getByRole('checkbox', { name: 'Not completed' }).check();
  await page.keyboard.press('Escape');
  await card(page, 'one').click();
  await panel(page).getByRole('button', { name: /^Column:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Done' }).click();
  await expect(panel(page).getByRole('button', { name: /^Column:/ })).toContainText('Done');
  await page.keyboard.press('Escape');
  await expect(message(page)).toContainText('“one” is in “Done”, but the filters hide it.');
});

test('does not hide a card while its title is being written', async ({ page, context }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'keep me', 'other');
  await search(page, 'keep');
  await card(page, 'keep me').focus();
  await page.keyboard.press('F2');
  await page.keyboard.type('still writing');
  const tab = await context.newPage();
  await tab.goto(page.url());
  await card(tab, 'keep me').focus();
  await tab.keyboard.press('F2');
  await tab.keyboard.type('changed');
  await tab.keyboard.press('Enter');
  await expect(card(tab, 'changed')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Card title' })).toHaveValue('still writing');
  await page.keyboard.press('Enter');
  await expect(card(tab, 'still writing')).toBeVisible();
  await expectCards(page, 'To do');
});

test('belong to the board and to the tab', async ({ page, context }) => {
  await createBoard(page, 'First');
  await addCards(page, 'To do', 'one', 'two');
  await search(page, 'one');
  const other = await context.newPage();
  await other.goto(page.url());
  await expectCards(other, 'To do', 'one', 'two');
  await chooseInMenu(page, 'First', 'New board…');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Second');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Second');
  await expect(clear(page)).toBeHidden();
  await chooseInMenu(page, 'Second', 'First');
  await expectCards(page, 'To do', 'one');
  await button(page).click();
  await expect(box(page).getByRole('searchbox')).toHaveValue('one');
});

test('fits a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await createBoard(page, 'A board with quite a long name');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  for (const name of ['History', 'Archive', 'Settings', 'Shortcuts']) await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  await button(page).click();
  await expect(box(page)).toBeInViewport({ ratio: 1 });
  for (const name of ['Not completed', 'No due date', 'Overdue']) await box(page).getByRole('checkbox', { name }).check();
  await page.keyboard.press('Escape');
  await expect(clear(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
