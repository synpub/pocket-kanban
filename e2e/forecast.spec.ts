import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, answer, card, chooseDay, chooseInMenu, createBoard, expect, panel, part, test } from './fixtures';

/** A Monday, at ten. */
const MONDAY = new Date(2027, 0, 4, 10);
const bar = (page: Page, title: string): Locator => page.locator('.bar').filter({ has: page.getByText(title, { exact: true }) });
const group = (page: Page, name: string): Locator => page.getByRole('main', { name: 'Forecast' }).getByRole('region', { name, exact: true });
const inGroup = (page: Page, name: string, ...titles: string[]): Promise<void> => expect(group(page, name).locator('.forecast-name')).toHaveText(titles);
const show = (page: Page, name: string): Promise<void> => chooseInMenu(page, 'View: ', name);
const estimates = (page: Page): Locator => part(page, 'Estimate').getByRole('combobox');
const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);

async function close(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
}

interface Wanted { readonly estimate?: string; readonly person?: string; readonly due?: string; readonly needs?: string }
async function set(page: Page, title: string, { estimate, person, due, needs }: Wanted): Promise<void> {
  await card(page, title).click();
  if (estimate) await estimates(page).selectOption(estimate);
  if (due) await chooseDay(page, due);
  if (person) {
    await part(page, 'Assigned to').getByRole('button', { name: 'Edit' }).click();
    const known = part(page, 'Assigned to').getByRole('checkbox', { name: person });
    if (await known.count()) await known.check();
    else {
      await part(page, 'Assigned to').getByRole('textbox').fill(person);
      await page.keyboard.press('Enter');
      await expect(known).toBeChecked();
    }
  }
  if (needs) {
    await part(page, 'Depends on').getByRole('button', { name: 'Edit the dependencies' }).click();
    await part(page, 'Depends on').getByRole('searchbox').fill(needs);
    await part(page, 'Depends on').locator('.candidate').filter({ hasText: needs }).click();
    await expect(part(page, 'Depends on').locator('button.need-title').filter({ hasText: needs })).toBeVisible();
  }
  await close(page);
}

test('a card has an estimate, among those that its board offers', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await expect(estimates(page).locator('option')).toHaveCount(17);
  await expect(estimates(page)).toHaveValue('');
  await estimates(page).selectOption('1h 30m');
  await part(page, 'Timeline').getByText('Estimated: 1h 30m').waitFor();
  await close(page);
  await expect(card(page, 'one').locator('.badge.estimate')).toHaveText('1h 30m');
  await expect(card(page, 'one')).toHaveAccessibleName(/Estimated: 1 hour 30 minutes/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card(page, 'one').locator('.badge.estimate')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await expect(card(page, 'one').locator('.badge.estimate')).toHaveText('1h 30m');
});

test('the rules of the board decide what is offered, and leave the cards as they are', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await set(page, 'one', { estimate: '4h' });
  await chooseInMenu(page, 'Work', 'Estimates and working hours…');
  const dialog = page.locator('.modal');
  await dialog.getByLabel('Estimates go by').selectOption('45m');
  await expect(dialog.getByLabel('A card without an estimate counts as')).toHaveValue('135');
  await expect(dialog.getByRole('status')).toHaveText('It was 2h, which is not offered any more.');
  // Trying something else and going back changes nothing.
  await dialog.getByLabel('Estimates go by').selectOption('30m');
  await expect(dialog.getByLabel('A card without an estimate counts as')).toHaveValue('120');
  await expect(dialog.getByRole('status')).toBeEmpty();
  await dialog.getByLabel('Estimates go by').selectOption('45m');
  await dialog.getByLabel('Longest estimate').selectOption('2h');
  await expect(dialog.getByLabel('A card without an estimate counts as')).toHaveValue('120');
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) await dialog.getByRole('checkbox', { name: day }).uncheck();
  await expect(dialog.getByRole('alert')).toHaveText('Choose at least one day.');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Sunday' }).check();
  // The end goes after the beginning.
  await dialog.getByRole('combobox', { name: 'From', exact: true }).selectOption(String(18 * 60));
  await expect(dialog.getByRole('combobox', { name: 'To', exact: true })).toHaveValue(String(18.5 * 60));
  await answer(page, 'Save');

  await card(page, 'one').click();
  await expect(estimates(page).locator('option')).toHaveText(['None (counts as 2h)', '45m', '1h 30m', '2h', '4h']);
  await expect(estimates(page)).toHaveValue('240');
  const over = part(page, 'Estimate').getByText('Over 2h, the longest estimate of this board.');
  await expect(over).toBeVisible();
  await estimates(page).selectOption('45m');
  await expect(over).toBeHidden();
  await close(page);
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('dialog')).toContainText('Changed the estimates and the working hours of the board');
});

test('the forecast shows who does what and when, and what will be late', async ({ page }) => {
  await page.clock.setFixedTime(MONDAY);
  await page.reload();
  await createBoard(page);
  await addCards(page, 'To do', 'Paint', 'Sand', 'Sweep', 'Dream');
  await addCards(page, 'Doing', 'Buy');
  await set(page, 'Buy', { person: 'Anna', estimate: '6h' });
  await set(page, 'Sand', { person: 'Luca', estimate: '8h', due: '2027-01-04' });
  await set(page, 'Paint', { person: 'Anna', estimate: '3h', needs: 'Sand' });
  await set(page, 'Sweep', { person: 'Anna' });
  await show(page, 'Forecast');
  // The one that waits comes after the next one that can begin.
  await inGroup(page, 'Anna', 'Buy', 'Sweep', 'Paint');
  await inGroup(page, 'Luca', 'Sand');
  await inGroup(page, 'Not assigned', 'Dream');
  await expect(bar(page, 'Buy')).toHaveAccessibleName('Buy, Anna, from Mon Jan 4, 10:00 AM to Mon Jan 4, 4:00 PM, Estimated: 6 hours');
  await expect(bar(page, 'Sweep')).toHaveAccessibleName('Sweep, Anna, from Mon Jan 4, 4:00 PM to Tue Jan 5, 10:00 AM, No estimate: counts as 2 hours');
  await expect(bar(page, 'Paint')).toHaveAccessibleName(/from Tue Jan 5, 10:00 AM to Tue Jan 5, 1:00 PM/);
  await expect(bar(page, 'Sand')).toHaveAccessibleName(/Due Jan 4, 2027, late by 1 hour$/);
  await expect(page.locator('.forecast-end')).toHaveText('All done by Tue Jan 5, 1:00 PM');
  await expect(group(page, 'Luca')).toContainText('late by 1h');
  await page.getByRole('button', { name: '1 late card' }).click();
  await expect(bar(page, 'Sand')).toBeFocused();

  // A column that is not planned.
  await show(page, 'Columns');
  await chooseInMenu(page, 'Column menu: Doing', 'Cards here are not planned');
  await show(page, 'Forecast');
  await inGroup(page, 'Anna', 'Sweep', 'Paint');
  await expect(page.locator('.forecast-head')).toContainText('1 card not planned');
  await page.reload();
  await inGroup(page, 'Anna', 'Sweep', 'Paint');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await inGroup(page, 'Anna', 'Buy', 'Sweep', 'Paint');
});

test('works with the keyboard only, and filters change nothing but what is shown', async ({ page }) => {
  await page.clock.setFixedTime(MONDAY);
  await page.reload();
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await set(page, 'three', { person: 'Anna', needs: 'one' });
  await show(page, 'Forecast');
  await bar(page, 'three').focus();
  await page.keyboard.press('ArrowDown');
  await expect(bar(page, 'one')).toBeFocused();
  await page.keyboard.press('End');
  await expect(bar(page, 'two')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(panel(page)).toHaveAccessibleName('one');
  await close(page);
  await expect(bar(page, 'one')).toBeFocused();

  const before = await bar(page, 'two').getAttribute('aria-label');
  await page.keyboard.press('f');
  await page.getByRole('searchbox').fill('two');
  await page.keyboard.press('Escape');
  await inGroup(page, 'Not assigned', 'two');
  await expect(bar(page, 'two')).toHaveAccessibleName(before!);
  await expect(group(page, 'Anna')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).first().click();

  // Closed, its bars are on one row, and the lines still reach them.
  await page.getByRole('button', { name: 'Dependencies', exact: true }).click();
  const line = page.locator('.need-lines g.open .curve').first();
  await expect(line).toHaveAttribute('d', /M/);
  const open = await line.getAttribute('d');
  await page.getByRole('button', { name: /^Not assigned/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Not assigned/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(group(page, 'Not assigned').locator('.forecast-name').first()).toBeHidden();
  await expect(bar(page, 'two')).toBeVisible();
  const [one, two] = [await bar(page, 'one').boundingBox(), await bar(page, 'two').boundingBox()];
  expect(one!.y).toBe(two!.y);
  await expect.poll(() => line.getAttribute('d')).not.toBe(open);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Not assigned/ })).toHaveAttribute('aria-expanded', 'false');
});

test('keeps the place when a card leaves, and is not stretched by a due date far away', async ({ page }) => {
  await page.clock.setFixedTime(MONDAY);
  await page.reload();
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await set(page, 'three', { due: '2028-01-04' });
  await set(page, 'one', { due: '2027-01-03' });
  await show(page, 'Forecast');
  expect(await page.locator('.forecast-scroller').evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)).toBe(0);
  await expect(bar(page, 'three')).toHaveAccessibleName(/Due Jan 4, 2028/);
  await bar(page, 'two').focus();
  await page.keyboard.press('Enter');
  await chooseInMenu(page, 'Column: To do', 'Done');
  await close(page);
  await expect(bar(page, 'two')).toHaveCount(0);
  await expect(bar(page, 'three')).toBeFocused();
  // The button leads only to what is shown.
  await expect(page.getByRole('button', { name: '1 late card' })).toBeVisible();
  await page.keyboard.press('f');
  await page.getByRole('searchbox').fill('three');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '1 late card' })).toBeHidden();
});

test('can be seen by hours, days or weeks', async ({ page }) => {
  await page.clock.setFixedTime(MONDAY);
  await page.reload();
  await createBoard(page);
  await addCards(page, 'To do', ...Array.from({ length: 12 }, (_, n) => `card ${n + 1}`));
  await show(page, 'Forecast');
  const ticks = (row: number): Locator => page.locator('.ticks').nth(row).locator('.tick');
  await expect(ticks(0).first()).toHaveText('January 2027');
  await expect(ticks(1).first()).toHaveText('Mon 4');
  await page.getByRole('radio', { name: 'Hours' }).check();
  await expect(ticks(0).first()).toHaveText('Mon Jan 4');
  await expect(ticks(1).first()).toHaveText('9:00 AM');
  // Far on the right the times are written too, and the way back is short.
  await bar(page, 'card 12').focus();
  await expect(bar(page, 'card 12')).toBeInViewport();
  const scroller = page.locator('.forecast-scroller');
  expect(await scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(500);
  await expect(ticks(0).filter({ hasText: 'Thu Jan 7' })).toBeVisible();
  await page.getByRole('button', { name: 'Today' }).click();
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(0);
  await page.getByRole('radio', { name: 'Weeks' }).check();
  await expect(ticks(1).first()).toHaveText('Jan 4');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Weeks' })).toBeChecked();
});

test('goes on with the time', async ({ page }) => {
  await page.clock.install({ time: MONDAY });
  await page.reload();
  await createBoard(page);
  await show(page, 'Forecast');
  await expect(page.getByRole('main', { name: 'Forecast' })).toContainText('Nothing to plan');
  await show(page, 'Columns');
  await addCards(page, 'To do', 'one');
  await show(page, 'Forecast');
  await expect(bar(page, 'one')).toHaveAccessibleName(/from Mon Jan 4, 10:(00|15) AM/);
  await page.clock.fastForward('01:00:00');
  await expect(bar(page, 'one')).toHaveAccessibleName(/from Mon Jan 4, 11:(00|15) AM/);
});

test('can be used by everybody', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await set(page, 'one', { person: 'Anna', estimate: '30m', due: '2026-01-02' });
  await show(page, 'Forecast');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page), colorScheme).toEqual([]);
  }
  await page.getByRole('button', { name: 'Estimates and working hours…' }).click();
  expect(await violations(page)).toEqual([]);
  await answer(page, 'Cancel');
  await page.setViewportSize({ width: 360, height: 640 });
  expect(await violations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
