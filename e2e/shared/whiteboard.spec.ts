import type { Locator, Page } from '@playwright/test';
import { addCards, answer, chooseInMenu, createBoard } from '../fixtures';
import { expect, giveRights, luca, test } from './fixtures';

const note = (page: Page, title: string): Locator => page.locator('.note').filter({ hasText: title });
const spot = (page: Page, title: string): Promise<string> => note(page, title).evaluate((box) => `${box.style.getPropertyValue('--x')} ${box.style.getPropertyValue('--y')}`);

test('a whiteboard is the same for everybody, and who can only read moves nothing on it', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one', 'two');
  const { page } = await luca(anna, newBrowser, { Work: 'Can edit' });
  await chooseInMenu(anna.page, 'View: ', 'New whiteboard…');
  await anna.page.locator('.modal').getByRole('textbox').fill('Plan');
  await anna.page.getByRole('radio', { name: 'Business Model Canvas' }).check();
  await answer(anna.page, 'Create whiteboard');
  await expect.poll(async () => {
    await page.locator('.view-button').click();
    const there = await page.getByRole('menuitemradio', { name: 'Plan' }).count();
    await page.keyboard.press('Escape');
    return there;
  }).toBe(1);
  await chooseInMenu(page, 'View: ', 'Plan');
  await expect(page.getByRole('img', { name: 'Business Model Canvas' })).toBeVisible();

  await note(anna.page, 'one').dragTo(anna.page.locator('.wall'), { targetPosition: { x: 400, y: 300 } });
  await expect(anna.page.locator('.wall .note')).toHaveCount(1);
  const placed = await spot(anna.page, 'one');
  await expect.poll(() => spot(page, 'one')).toBe(placed);
  await note(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowDown');
  const [x, y] = placed.split(' ').map(Number) as [number, number];
  await expect.poll(() => spot(anna.page, 'one')).toBe(`${x} ${y + 20}`);

  await giveRights(anna.page, 'Work', 'Luca Bianchi', 'Can read');
  await expect(page.getByRole('status')).toContainText('only read');
  await note(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Delete');
  await note(page, 'two').dragTo(page.locator('.wall'), { targetPosition: { x: 200, y: 200 } });
  await expect(page.locator('.wall .note')).toHaveCount(1);
  expect(await spot(page, 'one')).toBe(`${x} ${y + 20}`);
  await page.locator('.view-button').click();
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Whoever is looking at it goes back to the columns.
  await chooseInMenu(anna.page, 'View: ', 'Delete whiteboard…');
  await answer(anna.page, 'Delete');
  await expect(page.locator('.view-button')).toHaveAccessibleName('View: Columns');
});
