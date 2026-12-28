import AxeBuilder from '@axe-core/playwright';
import { addCards, answer, card, chooseInMenu, createBoard, expect, panel, part, test } from './fixtures';

const background = (color: string): RegExp => new RegExp(color.replace(/[()]/g, '\\$&'));
const TEAL = 'rgb(142, 220, 210)';

test('a card has a color of its own, on its stripe and on its note', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await card(page, 'one').click();
  const colors = part(page, 'Color');
  await expect(colors.getByRole('radio', { name: 'No color' })).toBeChecked();
  await expect(colors.getByRole('radio')).toHaveCount(11);
  await colors.getByRole('radio', { name: 'teal' }).check();
  await expect(part(page, 'Timeline')).toContainText('Set the color to teal');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();

  // Only the stripe: the rest of the card is like the others.
  await expect(card(page, 'one')).toHaveCSS('background-image', background(TEAL));
  await expect(card(page, 'two')).toHaveCSS('background-image', 'none');
  const plain = await card(page, 'two').evaluate((box) => getComputedStyle(box).backgroundColor);
  await expect(card(page, 'one')).toHaveCSS('background-color', plain);
  await expect(card(page, 'one')).toHaveAccessibleName(/color teal/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await chooseInMenu(page, 'View: ', 'New whiteboard…');
  await page.locator('.modal').getByRole('textbox').fill('Plan');
  await answer(page, 'Create whiteboard');
  const note = page.locator('.note').filter({ hasText: 'one' });
  await expect(note).toHaveCSS('background-color', TEAL);
  await expect(note).toHaveAccessibleName(/color teal/);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card(page, 'one')).toHaveCSS('background-image', 'none');
});

test('the color of the card wins over that of its first label', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await part(page, 'Labels').getByRole('button', { name: 'Edit labels' }).click();
  await part(page, 'Labels').getByRole('textbox').fill('Bug');
  await page.keyboard.press('Enter');
  await part(page, 'Color').getByRole('radio', { name: 'blue' }).check();
  await page.keyboard.press('Escape');
  await chooseInMenu(page, 'View: ', 'New whiteboard…');
  await page.locator('.modal').getByRole('textbox').fill('Plan');
  await answer(page, 'Create whiteboard');
  const note = page.locator('.note');
  await expect(note).toHaveAttribute('data-color', 'blue');
  await note.click();
  await part(page, 'Color').getByRole('radio', { name: 'No color' }).check();
  await page.keyboard.press('Escape');
  await expect(note).toHaveAttribute('data-color', 'red');
});

test('going through the colors with the arrows is one change', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await part(page, 'Color').getByRole('radio', { name: 'No color' }).focus();
  for (let n = 0; n < 4; n += 1) await page.keyboard.press('ArrowRight');
  await expect(part(page, 'Color').getByRole('radio', { name: 'green' })).toBeChecked();
  // Closing the card at once does not lose it.
  await page.keyboard.press('Escape');
  await expect(card(page, 'one')).toHaveAttribute('data-color', 'green');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card(page, 'one')).not.toHaveAttribute('data-color');
});
