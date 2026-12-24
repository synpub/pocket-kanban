import type { BrowserContext, Page } from '@playwright/test';
import { addChecklist, answer, card, expect, expectChecks, openCard, panel, part, reopen, test } from './fixtures';

const commentBox = (page: Page) => part(page, 'Comments').getByRole('textbox', { name: 'Write a comment' });
const kept = (page: Page) => page.locator('.kept .toast');

async function secondTab(page: Page, context: BrowserContext): Promise<Page> {
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, 'one').click();
  await expect(panel(other)).toBeVisible();
  return other;
}

async function comment(page: Page, text: string): Promise<void> {
  await commentBox(page).fill(text);
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(part(page, 'Comments').getByText(text)).toBeVisible();
}

test('two tabs on the same card do not mix what is being typed', async ({ page, context }) => {
  await openCard(page);
  await commentBox(page).fill('typed in A');
  const other = await secondTab(page, context);
  await expect(commentBox(other)).toHaveText('');
  await commentBox(other).fill('typed in B');
  await reopen(page);
  await expect(commentBox(page)).toHaveText('typed in A');
  await expect(commentBox(other)).toHaveText('typed in B');
  // The text of a tab that is closed goes to the one that stays, which already has its own.
  await other.close();
  await expect(kept(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(kept(page)).toContainText('typed in B');
  await card(page, 'one').click();
  await expect(commentBox(page)).toHaveText('typed in A');
});

test('what another tab was typing is found there when that tab is closed', async ({ page, context }) => {
  await openCard(page);
  const other = await secondTab(page, context);
  await commentBox(other).fill('from the closed tab');
  await page.keyboard.press('Escape');
  await other.close();
  await expect(async () => {
    await card(page, 'one').click();
    if (await commentBox(page).innerText() !== 'from the closed tab') await page.keyboard.press('Escape');
    await expect(commentBox(page)).toHaveText('from the closed tab', { timeout: 100 });
  }).toPass();
});

test('removing in one tab shows what the other was typing there', async ({ page, context }) => {
  await openCard(page);
  await addChecklist(page, 'Plan', 'step');
  await comment(page, 'First');
  await part(page, 'Plan').getByRole('textbox', { name: 'Add an item' }).fill('not added yet');
  await part(page, 'Comments').getByRole('button', { name: 'Edit' }).click();
  await part(page, 'Comments').getByRole('textbox', { name: 'Edit comment' }).fill('First, changed');
  const other = await secondTab(page, context);
  await part(other, 'Plan').getByRole('button', { name: 'Remove the checklist Plan' }).click();
  await answer(other, 'Remove');
  await expect(kept(page)).toContainText('not added yet');
  await part(other, 'Comments').getByRole('button', { name: 'Delete' }).click();
  await other.locator('.modal').getByRole('button', { name: 'Delete' }).click();
  await expect(kept(page).last()).toContainText('First, changed');
  await expect(kept(other)).toHaveCount(0);
  // They stay until they are read, and in the same tab, whatever happens to the page.
  await page.reload();
  await expect(kept(page)).toHaveCount(2);
  await page.waitForTimeout(2500);
  await expect(kept(other)).toHaveCount(0);
  for (const _ of [1, 2]) await kept(page).first().getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(card(page, 'one')).toBeVisible();
  await expect(kept(page)).toHaveCount(0);
});

test('never replaces a newer comment without asking', async ({ page, context }) => {
  await openCard(page);
  await comment(page, 'v1');
  const other = await secondTab(page, context);
  const edited = (tab: Page) => part(tab, 'Comments').getByRole('textbox', { name: 'Edit comment' });
  for (const tab of [page, other]) await part(tab, 'Comments').getByRole('button', { name: 'Edit' }).click();
  await edited(other).fill('v2');
  await other.keyboard.press('ControlOrMeta+Enter');
  await expect(part(page, 'Comments').locator('.when')).toContainText('edited');
  // Opened and not touched: there is nothing to save.
  await part(page, 'Comments').getByRole('button', { name: 'Save' }).click();
  await expect(part(page, 'Comments').locator('.written:not([role])')).toHaveText('v2');

  await part(page, 'Comments').getByRole('button', { name: 'Edit' }).click();
  await edited(page).fill('v2 and mine');
  await part(other, 'Comments').getByRole('button', { name: 'Edit' }).click();
  await edited(other).fill('v3');
  await other.keyboard.press('ControlOrMeta+Enter');
  await expect(part(other, 'Comments').locator('.written:not([role])')).toHaveText('v3');
  // Esc would only leave the comment.
  await page.reload();
  await card(page, 'one').click();
  await expect(edited(page)).toHaveText('v2 and mine');
  await part(page, 'Comments').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.modal')).toContainText('v3');
  await page.locator('.modal').getByRole('button', { name: 'Cancel' }).click();
  await expect(edited(page)).toHaveText('v2 and mine');
  await part(page, 'Comments').getByRole('button', { name: 'Save' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Replace' }).click();
  await expect(part(other, 'Comments').locator('.written:not([role])')).toHaveText('v2 and mine');
});

test('undoing the removal of a checklist brings back the item not added yet', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'Plan', 'step');
  await part(page, 'Plan').getByRole('textbox', { name: 'Add an item' }).fill('half');
  await part(page, 'Plan').getByRole('button', { name: 'Remove the checklist Plan' }).click();
  await answer(page, 'Remove');
  await panel(page).getByRole('button', { name: 'Undo' }).click();
  await expectChecks(page, 'Plan', 'step');
  await expect(part(page, 'Plan').getByRole('textbox', { name: 'Add an item' })).toHaveValue('half');
});
