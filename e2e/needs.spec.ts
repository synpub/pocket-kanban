import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, answer, archiveColumn, card, chooseInMenu, column, createBoard, expect, panel, part, test } from './fixtures';

const needs = (page: Page): Locator => part(page, 'Depends on');
const lines = (page: Page): Locator => page.getByRole('button', { name: 'Dependencies', exact: true });
/** How many lines are drawn. */
const drawn = (page: Page, kind = ''): Promise<number> => page.locator(`.need-lines g${kind} .curve`)
  .evaluateAll((paths) => paths.map((path) => path.getAttribute('d') ?? '').join('').split('M').length - 1);

async function dependOn(page: Page, title: string, ...others: readonly string[]): Promise<void> {
  await card(page, title).click();
  await needs(page).getByRole('button', { name: 'Edit the dependencies' }).click();
  for (const other of others) {
    await needs(page).getByRole('searchbox').fill(other);
    await needs(page).locator('.candidate').filter({ hasText: other }).click();
    await expect(needs(page).locator('button.need-title').filter({ hasText: other })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
}

test('counts the cards that a card depends on, and those completed', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await dependOn(page, 'one', 'two', 'three');
  await expect(card(page, 'one').locator('.badge.needs')).toHaveText('0/2');
  await card(page, 'two').dragTo(column(page, 'Done'));
  await expect(card(page, 'one').locator('.badge.needs')).toHaveText('1/2');
  await expect(card(page, 'one')).toHaveAccessibleName(/1 of 2 dependencies completed/);
  await card(page, 'one').click();
  await expect(needs(page)).toContainText('1/2 completed');
  await expect(needs(page).locator('.completed')).toContainText('two');
  // It would close a circle.
  await needs(page).getByRole('button', { name: 'two, Completed' }).click();
  await expect(panel(page)).toHaveAccessibleName('two');
  await needs(page).getByRole('button', { name: 'Edit the dependencies' }).click();
  await expect(needs(page).locator('.candidate')).toHaveText(['threeTo do']);
  await needs(page).getByRole('searchbox').fill('one');
  await expect(needs(page)).toContainText('No card that can be added has these words.');
  await page.keyboard.press('Escape');

  await card(page, 'one').click();
  await needs(page).getByRole('button', { name: 'Remove the dependency on three' }).click();
  await expect(needs(page)).toContainText('1/1 completed');
  await expect(needs(page).getByRole('button', { name: 'Edit the dependencies' })).toBeVisible();
  await part(page, 'Timeline').getByText('No longer depends on “three”').waitFor();
});

test('goes back and forward through the cards opened one from another', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await dependOn(page, 'two', 'three');
  await dependOn(page, 'one', 'two');
  await card(page, 'one').click();
  const steps = page.getByRole('group', { name: 'Cards already seen' });
  const [back, forward] = [steps.getByRole('button', { name: /^Back/ }), steps.getByRole('button', { name: /^Forward/ })];
  await expect(steps).toBeHidden();
  await needs(page).getByRole('button', { name: 'two', exact: true }).click();
  await expect(panel(page)).toHaveAccessibleName('two');
  await needs(page).getByRole('button', { name: 'three', exact: true }).click();
  await expect(panel(page)).toHaveAccessibleName('three');
  await expect(forward).toHaveAttribute('aria-disabled', 'true');
  await back.click();
  await expect(panel(page)).toHaveAccessibleName('two');
  await expect(forward).toHaveAccessibleName('Forward: three');
  // From the keyboard, the focus stays where it can go on.
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toHaveAccessibleName('one');
  await expect(forward).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(panel(page)).toHaveAccessibleName('two');
  // What is archived from here is no longer on the way.
  await forward.click();
  await panel(page).getByRole('button', { name: 'Archive', exact: true }).click();
  await answer(page, 'Archive');
  await expect(panel(page)).toHaveCount(0);
  // It starts again from the next card.
  await card(page, 'two').click();
  await expect(steps).toBeHidden();
});

test('still counts what is archived, and forgets what is deleted forever', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await addCards(page, 'Done', 'two');
  await dependOn(page, 'one', 'two');
  await archiveColumn(page, 'Done');
  await expect(card(page, 'one').locator('.badge.needs')).toHaveText('1/1');
  await card(page, 'one').click();
  await expect(needs(page).locator('li')).toContainText('Done · Archived');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: /Delete forever/ }).first().click();
  await answer(page, 'Delete forever');
  await page.keyboard.press('Escape');
  await expect(card(page, 'one').locator('.badge.needs')).toHaveCount(0);
});

test('draws a line to each of them, on the columns and on the whiteboards', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await lines(page).click();
  await expect(page.getByRole('region', { name: 'Messages' })).toContainText('No card shown here depends on another one.');
  await dependOn(page, 'one', 'two', 'three');
  await expect.poll(() => drawn(page)).toBe(2);
  await card(page, 'three').dragTo(column(page, 'Done'));
  await expect.poll(() => drawn(page, '.done')).toBe(1);

  // It ends where the card is.
  const gap = (): Promise<number> => page.evaluate(() => {
    const target = [...document.querySelectorAll('.card')].find((one) => one.textContent!.includes('three'))!.getBoundingClientRect();
    const arrow = [...document.querySelectorAll('.need-lines .done .arrow')].map((path) => path.getBoundingClientRect()).find(({ width }) => width > 0)!;
    return Math.abs(arrow.right - target.left) + Math.abs((arrow.top + arrow.bottom) / 2 - (target.top + target.bottom) / 2);
  });
  await expect.poll(gap).toBeLessThan(3);

  await card(page, 'three').focus();
  await expect.poll(() => drawn(page, '.strong')).toBe(1);
  await page.reload();
  await expect.poll(() => drawn(page)).toBe(2);
  await page.keyboard.press('f');
  await page.keyboard.type('o');
  await page.keyboard.press('Enter');
  await expect.poll(() => drawn(page)).toBe(1);
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);

  await chooseInMenu(page, 'View: ', 'New whiteboard…');
  await page.locator('.modal').getByRole('textbox').fill('Plan');
  await answer(page, 'Create whiteboard');
  await expect.poll(() => drawn(page)).toBe(2);
  await lines(page).click();
  await expect(page.locator('.need-lines')).toBeHidden();
});

test('puts those responsible for a card in order', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  const people = part(page, 'Assigned to');
  await people.getByRole('button', { name: 'Edit assigned to' }).click();
  for (const name of ['Anna', 'Bruno', 'Carla']) {
    await people.getByRole('textbox').fill(name);
    await page.keyboard.press('Enter');
    await expect(people.locator('.assignee').filter({ hasText: name })).toBeVisible();
  }
  const order = (...names: string[]) => expect(people.locator('.assignee .face')).toContainText(names);
  await order('Anna', 'Bruno', 'Carla');
  await expect(people.getByText('Main responsible').first()).toBeVisible();
  await people.locator('.assignee').filter({ hasText: 'Carla' }).getByRole('button').dragTo(people.locator('.assignee').first(), { targetPosition: { x: 4, y: 10 } });
  await order('Carla', 'Anna', 'Bruno');
  await expect(people.locator('.drop-line')).toHaveCount(0);
  const handle = people.getByRole('button', { name: 'Move Bruno: up and down arrows' });
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  await order('Carla', 'Bruno', 'Anna');
  await expect(handle).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('Bruno: place 2 of 3');
  expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(card(page, 'one').locator('.person')).toHaveText(['C', 'B', 'A']);
});
