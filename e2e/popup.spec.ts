import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import { addCards, card, column, createBoard, expect, expectCards, panel, test } from './fixtures';

test.skip(({ target }) => target === 'web', 'the popup is only in the extension');

/** The popup in a tab of its own. `front` is what Chrome would say of the page in front. */
async function openPopup(context: BrowserContext, address: string, front?: { title: string; url: string }): Promise<Page> {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 480 });
  if (front) {
    await popup.addInitScript((tab) => {
      (globalThis as unknown as { chrome: { tabs: { query: () => Promise<unknown[]> } } }).chrome.tabs.query = async () => [tab];
    }, front);
  }
  await popup.goto(address.replace('board.html', 'popup.html'));
  await expect(popup.getByRole('heading', { level: 1 })).toBeVisible();
  return popup;
}
const PAGE = { title: 'An article', url: 'https://example.com/a_b_c?x=*1*' };

test('adds a card about the page, which appears at once in the open board', async ({ page, context, address }) => {
  await createBoard(page);
  const popup = await openPopup(context, address, PAGE);
  await expect(popup.getByLabel('Title')).toHaveValue('An article');
  await expect(popup.getByLabel('Title')).toBeFocused();
  await expect(popup.getByLabel('Link')).toHaveValue(PAGE.url);
  await popup.getByLabel('Column').selectOption('Doing');
  await popup.getByLabel('Title').focus();
  const seen = page.evaluate(() => new Promise<number>((resolve) => {
    new MutationObserver((_, observer) => { if (document.querySelector('.card')) { observer.disconnect(); resolve(Date.now()); } }).observe(document.body, { childList: true, subtree: true });
  }));
  await popup.evaluate(() => addEventListener('submit', () => { document.title = String(Date.now()); }, true));
  const pressed = Date.now();
  await Promise.all([popup.waitForEvent('close'), popup.keyboard.press('Enter')]);
  expect(await seen - pressed).toBeLessThan(500);
  await expectCards(page, 'Doing', 'An article');
  await card(page, 'An article').click();
  await expect(panel(page).getByRole('link', { name: PAGE.url })).toHaveAttribute('href', PAGE.url);

  // The next time, the same place.
  const again = await openPopup(context, address, PAGE);
  await expect(again.getByLabel('Column').locator('option:checked')).toHaveText('Doing');
});

test('leaves title and link empty on other pages, and wants a title', async ({ page, context, address }) => {
  await createBoard(page);
  const popup = await openPopup(context, address);
  await expect(popup.getByLabel('Title')).toHaveValue('');
  await expect(popup.getByLabel('Link')).toHaveValue('');
  await popup.keyboard.press('Enter');
  expect(await popup.getByLabel('Title').evaluate((input: HTMLInputElement) => input.validationMessage)).toBe('Write a title.');
  await popup.getByLabel('Title').fill('Note');
  await popup.getByLabel('Link').fill('javascript:alert(1)');
  await popup.keyboard.press('Enter');
  expect(await popup.getByLabel('Link').evaluate((input: HTMLInputElement) => input.validationMessage)).toBe('This is not the address of a web page.');
  await popup.getByLabel('Link').fill('');
  await Promise.all([popup.waitForEvent('close'), popup.getByRole('button', { name: 'Add card' }).click()]);
  await expectCards(page, 'To do', 'Note');
});

test('goes to the tab of the last board, or opens it', async ({ page, context, address }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  const other = await context.newPage();
  await other.goto('about:blank');
  let popup = await openPopup(context, address);
  const count = context.pages().length;
  await Promise.all([popup.waitForEvent('close'), popup.getByRole('button', { name: 'Open board' }).click()]);
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
  expect(context.pages()).toHaveLength(count - 1);

  await page.goto('about:blank');
  popup = await openPopup(context, address);
  const [board] = await Promise.all([context.waitForEvent('page'), popup.getByRole('button', { name: 'Open board' }).click()]);
  await expect(column(board, 'To do').locator('.card-title')).toHaveText(['one']);
});

test('starts from the first board when there is none', async ({ context, address }) => {
  const popup = await openPopup(context, address, PAGE);
  const [board] = await Promise.all([context.waitForEvent('page'), popup.getByRole('button', { name: 'Create a board' }).click()]);
  await expect(board.getByRole('heading', { name: 'Your board, in your pocket' })).toBeVisible();
});

test('is accessible, and says when a board has no columns', async ({ page, context, address }) => {
  await createBoard(page);
  const popup = await openPopup(context, address, PAGE);
  for (const colorScheme of ['light', 'dark'] as const) {
    await popup.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page: popup }).analyze()).violations).toEqual([]);
  }
  await popup.close();
  for (const name of ['To do', 'Doing', 'Done']) {
    await page.getByRole('button', { name: `Column menu: ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Archive column' }).click();
    await page.locator('.modal').getByRole('button', { name: 'Archive' }).click();
    await expect(column(page, name)).toHaveCount(0);
  }
  const empty = await openPopup(context, address, PAGE);
  await expect(empty.getByRole('alert')).toContainText('This board has no columns');
  await expect(empty.getByRole('button', { name: 'Add card' })).toBeDisabled();
});
