import type { Page } from '@playwright/test';
import { addCards, answer, card, chooseInMenu, createBoard, panel, part } from '../fixtures';
import { expect, giveRights, luca, test } from './fixtures';

const guessed = (page: Page) => page.locator('.forecast-head').getByText(/without an estimate/);

test('the forecast is the same for everybody, and whoever can edit the board can change its rules', async ({ anna, newBrowser }) => {
  await createBoard(anna.page, 'Work');
  await addCards(anna.page, 'To do', 'one', 'two');
  const { page } = await luca(anna, newBrowser, { Work: 'Can edit' });
  for (const one of [anna.page, page]) await chooseInMenu(one, 'View: ', 'Forecast');
  await expect(guessed(page)).toHaveText('2 cards without an estimate, 2h each');
  await page.locator('.board-button').click();
  await page.getByRole('menuitem', { name: 'Estimates and working hours…' }).click();
  await page.locator('.modal').getByLabel('A card without an estimate counts as').selectOption('4h');
  await answer(page, 'Save');
  await expect(guessed(anna.page)).toHaveText('2 cards without an estimate, 4h each');
  await anna.page.locator('.bar').first().click();
  await part(anna.page, 'Estimate').getByRole('combobox').selectOption('30m');
  await anna.page.keyboard.press('Escape');
  await expect(guessed(page)).toHaveText('1 card without an estimate, 4h each');

  await giveRights(anna.page, 'Work', 'Luca Bianchi', 'Can read');
  await expect(page.getByRole('status')).toContainText('only read');
  await expect(page.getByRole('button', { name: 'Estimates and working hours…' })).toBeHidden();
  await page.locator('.board-button').click();
  await expect(page.getByRole('menuitem', { name: 'Estimates and working hours…' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.locator('.bar').first().click();
  await expect(panel(page)).toBeVisible();
  await expect(part(page, 'Estimate')).toContainText('30m');
  await expect(part(page, 'Estimate').getByRole('combobox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await chooseInMenu(page, 'View: ', 'Columns');
  await expect(card(page, 'one')).toBeVisible();
});
