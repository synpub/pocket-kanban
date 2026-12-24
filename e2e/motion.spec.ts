import type { Locator, Page } from '@playwright/test';
import { addCards, answer, card, column, createBoard, expect, expectCards, openCard, panel, test } from './fixtures';

const numbers = (page: Page, col: string): Locator => column(page, col).locator('.card .number');

interface Seen { readonly flying: string[]; readonly making: string[]; readonly longest: number; readonly from: { x: number; y: number } | null }

/** Presses a key on the selected card and tells what was moving just after. */
const press = (page: Page, key: string): Promise<Seen> => page.evaluate((name) => new Promise<Seen>((resolve) => {
  const observer = new MutationObserver(() => {
    const animations = document.getAnimations().filter(({ effect }) => (effect as KeyframeEffect).getKeyframes().some((frame) => 'transform' in frame));
    if (!animations.length) return;
    observer.disconnect();
    const titles = (cards: boolean): string[] => animations.map(({ effect }) => (effect as KeyframeEffect).target!)
      .filter((element) => element.matches('.card') === cards).map((element) => element.querySelector('.card-title')!.textContent!);
    const box = document.querySelector('.ghost')?.getBoundingClientRect();
    resolve({ flying: titles(false), making: titles(true).sort(), longest: Math.max(...animations.map(({ effect }) => Number(effect!.getComputedTiming().endTime))), from: box ? { x: box.x, y: box.y } : null });
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey: true, bubbles: true }));
}), key);
const still = (page: Page): Promise<void> => expect.poll(() => page.evaluate(() => document.getAnimations().length + document.querySelectorAll('.ghost').length)).toBe(0);

test('numbers the cards of each column from the top, always right', async ({ page, context }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await expect(numbers(page, 'To do')).toHaveText(['1', '2', '3']);
  await expect(card(page, 'two')).toHaveAttribute('aria-label', /number 2 of 3/);
  const other = await context.newPage();
  await other.goto(page.url());
  await card(page, 'three').focus();
  await page.keyboard.press('Shift+ArrowUp');
  await expectCards(other, 'To do', 'one', 'three', 'two');
  await expect(numbers(other, 'To do')).toHaveText(['1', '2', '3']);
  await expect(card(other, 'two').locator('.number')).toHaveText('3');
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'three');
  await expect(numbers(page, 'Doing')).toHaveText(['1']);
  await expect(numbers(page, 'To do')).toHaveText(['1', '2']);
  await expect(card(page, 'one')).toHaveAttribute('aria-label', /number 1 of 2/);
  await card(page, 'one').focus();
  await page.keyboard.press('Delete');
  await answer(page, 'Archive');
  await expect(card(page, 'two').locator('.number')).toHaveText('1');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'two').locator('.number')).toHaveText('2');
});

test('shows where a card goes, and how the others make room', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await card(page, 'one').focus();
  const start = (await card(page, 'one').boundingBox())!;
  const across = await press(page, 'ArrowRight');
  expect(across).toMatchObject({ flying: ['one'], making: ['three', 'two'] });
  expect(across.longest).toBeLessThan(300);
  expect(Math.abs(across.from!.x - start.x) + Math.abs(across.from!.y - start.y)).toBeLessThan(40);
  await still(page);
  await expect(card(page, 'one')).toBeFocused();
  await card(page, 'three').focus();
  expect(await press(page, 'ArrowUp')).toMatchObject({ flying: [], making: ['three', 'two'] });
  await still(page);
});

test('never delays the next action', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three', 'four');
  await card(page, 'one').focus();
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowDown']) await page.keyboard.press(`Shift+${key}`);
  await expectCards(page, 'To do', 'two', 'one', 'three', 'four');
  await expect(card(page, 'one')).toBeFocused();
  await still(page);
  // In its place, with nothing left of the flights.
  await expect(card(page, 'one')).toHaveCSS('opacity', '1');
  await expect(card(page, 'one')).toHaveCSS('transform', 'none');
  await expect(page.locator('.roomy')).toHaveCount(0);
});

test('starts from where the card is dropped', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      const ghost = document.querySelector('.ghost');
      if (!ghost) return;
      observer.disconnect();
      const { x, y } = ghost.getBoundingClientRect();
      document.body.dataset['start'] = JSON.stringify([x, y]);
    }).observe(document.body, { childList: true });
  });
  const target = (await column(page, 'Doing').boundingBox())!;
  await card(page, 'one').dragTo(column(page, 'Doing'), { sourcePosition: { x: 20, y: 10 }, targetPosition: { x: 150, y: 90 } });
  await expectCards(page, 'Doing', 'one');
  const [x, y] = JSON.parse((await page.locator('body').getAttribute('data-start'))!) as [number, number];
  expect(Math.abs(x - (target.x + 130))).toBeLessThan(30);
  expect(Math.abs(y - (target.y + 80))).toBeLessThan(30);
  await still(page);
});

test('only highlights the card for those who want less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await card(page, 'one').press('Shift+ArrowDown');
  await expectCards(page, 'To do', 'two', 'one');
  const seen = await page.evaluate(() => document.getAnimations().map(({ effect }) => {
    const { target } = effect as KeyframeEffect;
    return [target!.querySelector('.card-title')?.textContent, (effect as KeyframeEffect).getKeyframes().some((frame) => 'transform' in frame)];
  }));
  expect(seen).toEqual([['one', false]]);
  await still(page);
});

test('nothing moves when only the text of a card changes', async ({ page }) => {
  await openCard(page);
  await panel(page).getByRole('textbox', { name: 'Title' }).fill('A title long enough to need more than one line on the board');
  await page.keyboard.press('Escape');
  await expect(page.locator('.card-title')).toContainText('long enough');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('keeps the card in sight when it moves again before the others have landed', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'a', 'b', 'c', 'd', 'e', 'f', 'last');
  await addCards(page, 'Doing', 'one', 'two', 'three', 'four', 'five', 'six');
  const list = column(page, 'Doing').locator('.cards');
  // Just high enough for the six cards.
  const room = await column(page, 'Doing').evaluate((element) => element.getBoundingClientRect().bottom);
  await page.setViewportSize({ width: 1280, height: Math.ceil(room) + 17 });
  expect(await list.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
  await card(page, 'one').focus();
  await page.evaluate(() => {
    const press = (key: string): boolean => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true }));
    const cardOf = (title: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('.card')].find((box) => box.querySelector('.card-title')!.textContent === title)!;
    return new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.roomy')) return;
        observer.disconnect();
        cardOf('last').focus();
        press('ArrowRight');
        resolve();
      });
      observer.observe(document.body, { subtree: true, attributes: true });
      press('ArrowDown');
    });
  });
  await expectCards(page, 'To do', 'a', 'b', 'c', 'd', 'e', 'f');
  await still(page);
  await expect(card(page, 'last')).toBeFocused();
  const [box, around] = [(await card(page, 'last').boundingBox())!, (await list.boundingBox())!];
  expect(box.y + box.height).toBeLessThanOrEqual(around.y + around.height + 1);
});

test('numbers for screen readers stay right while the title is being edited', async ({ page, context }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  const other = await context.newPage();
  await other.goto(page.url());
  const box = page.locator('.card').nth(1);
  await box.press('F2');
  const editing = page.locator('.card').filter({ has: page.getByRole('textbox') });
  await card(other, 'one').press('Shift+ArrowRight');
  await expect(editing).toHaveAttribute('aria-label', /number 1 of 1/);
  await expect(editing.getByRole('textbox')).toBeFocused();
});
