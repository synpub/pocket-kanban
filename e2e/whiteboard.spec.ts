import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, answer, archiveColumn, card, chooseInMenu, column, createBoard, expect, expectCards, panel, part, test, undoInMessage } from './fixtures';

const note = (page: Page, title: string): Locator => page.locator('.note').filter({ has: page.getByText(title, { exact: true }) });
const dock = (page: Page): Locator => page.getByRole('region', { name: 'To be placed' });
const wall = (page: Page): Locator => page.locator('.wall');
const inDock = (page: Page, ...titles: string[]) => expect(dock(page).locator('.note-title')).toHaveText(titles);
const onWall = (page: Page, ...titles: string[]) => expect(wall(page).locator('.note-title')).toHaveText(titles);
const spot = (page: Page, title: string): Promise<string> => note(page, title).evaluate((box) => `${box.style.getPropertyValue('--x')} ${box.style.getPropertyValue('--y')}`);
const view = (page: Page): Locator => page.locator('.view-button');
const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);

async function createWhiteboard(page: Page, name = 'Plan', background = 'Blank'): Promise<void> {
  await view(page).click();
  await page.getByRole('menuitem', { name: 'New whiteboard…' }).click();
  await page.locator('.modal').getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('radio', { name: background, exact: true }).check();
  await answer(page, 'Create whiteboard');
  await expect(page.getByRole('main', { name })).toBeVisible();
}

const show = (page: Page, name: string): Promise<void> => chooseInMenu(page, 'View: ', name);

test('shows the cards as notes, to put anywhere, and keeps their places', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await createWhiteboard(page);
  await inDock(page, 'one', 'two', 'three');
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 400, y: 300 } });
  await inDock(page, 'two', 'three');
  await onWall(page, 'one');
  const placed = await spot(page, 'one');
  const [middle, target] = [await note(page, 'one').boundingBox(), await wall(page).boundingBox()];
  expect(Math.abs(middle!.x + middle!.width / 2 - target!.x - 400)).toBeLessThan(3);
  expect(Math.abs(middle!.y + middle!.height / 2 - target!.y - 300)).toBeLessThan(3);
  await expect(page.locator('.landing')).toHaveCount(0);

  await page.reload();
  await onWall(page, 'one');
  expect(await spot(page, 'one')).toBe(placed);
  // Near an edge it stays all inside.
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 3, y: 3 } });
  await expect.poll(() => spot(page, 'one')).toBe('0 0');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => spot(page, 'one')).toBe(placed);
  await note(page, 'one').dragTo(dock(page));
  await inDock(page, 'one', 'two', 'three');

  await show(page, 'Columns');
  await expectCards(page, 'To do', 'one', 'two', 'three');
  await expect(page.locator('.note')).toHaveCount(0);
});

test('works with the keyboard only', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await createWhiteboard(page);
  await note(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await onWall(page, 'one');
  await expect(note(page, 'one')).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('“one” put on the whiteboard');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => spot(page, 'one')).toBe('40 100');
  await expect(page.getByRole('status')).toHaveText('“one” moved: 3% from the left, 12% from the top');
  await page.keyboard.press('ArrowLeft');
  await expect(note(page, 'two')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(note(page, 'one')).toBeFocused();
  await page.keyboard.press('Delete');
  await inDock(page, 'one', 'two');
  await expect(note(page, 'one')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(note(page, 'one')).toBeFocused();
});

test('follows the cards: name, label, archive and filters', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await createWhiteboard(page);
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 400, y: 300 } });
  await onWall(page, 'one');
  const placed = await spot(page, 'one');
  await expect(note(page, 'one')).toHaveAttribute('data-color', 'yellow');
  await note(page, 'one').click();
  await part(page, 'Labels').getByRole('button', { name: 'Edit labels' }).click();
  await part(page, 'Labels').getByRole('textbox').fill('Bug');
  await part(page, 'Labels').getByRole('radio', { name: 'green' }).check();
  await part(page, 'Labels').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(note(page, 'one')).toHaveAttribute('data-color', 'green');
  await panel(page).getByRole('button', { name: 'Archive' }).click();
  await answer(page, 'Archive');
  await expect(note(page, 'one')).toHaveCount(0);
  await undoInMessage(page).click();
  await onWall(page, 'one');
  expect(await spot(page, 'one')).toBe(placed);

  await page.keyboard.press('f');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await inDock(page);
  await expect(dock(page)).toContainText('The filters hide the others.');
  await onWall(page, 'one');
});

test('adds new notes, which wait in the dock and are new cards of the first column', async ({ page }) => {
  await createBoard(page);
  await createWhiteboard(page);
  await page.getByRole('button', { name: 'Add a note' }).click();
  for (const title of ['one', 'two']) {
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
  }
  await inDock(page, 'one', 'two');
  await onWall(page);
  await expect(note(page, 'one').locator('.note-column')).toHaveText('To do');
  await expect(dock(page).getByRole('textbox')).toBeFocused();
  // Each one is a single action.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await inDock(page, 'one');

  // What is half written stays there, whatever is in sight.
  await page.getByRole('button', { name: 'Add a note' }).click();
  await dock(page).getByRole('textbox').fill('half');
  await show(page, 'Columns');
  await expectCards(page, 'To do', 'one');
  await card(page, 'one').dragTo(column(page, 'Doing'));
  await show(page, 'Plan');
  await expect(dock(page).getByRole('textbox')).toHaveValue('half');
  await expect(note(page, 'one').locator('.note-column')).toHaveText('Doing');
  await show(page, 'Delete whiteboard…');
  await answer(page, 'Delete');
  await expect(page.getByRole('group', { name: 'Not added, because its whiteboard is no longer here:' })).toContainText('half');
});

test('gives back a half written note when another board is opened', async ({ page }) => {
  await createBoard(page);
  await createWhiteboard(page);
  await page.getByRole('button', { name: 'Add a note' }).click();
  await dock(page).getByRole('textbox').fill('half');
  await chooseInMenu(page, 'Work', 'New board…');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Other');
  await answer(page, 'Create board');
  await expect(page.getByRole('group', { name: 'Not added:', exact: true })).toContainText('half');
});

test('wants a column before a new note', async ({ page }) => {
  await createBoard(page);
  await createWhiteboard(page);
  await show(page, 'Columns');
  for (const name of ['To do', 'Doing', 'Done']) await archiveColumn(page, name);
  await show(page, 'Plan');
  await expect(page.getByRole('button', { name: 'Add a note' })).toBeHidden();
  await expect(dock(page)).toContainText('Add a column first');
});

test('has more whiteboards, each with its own places, and loses no card with them', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await createWhiteboard(page, 'First', 'Business Model Canvas');
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 300, y: 200 } });
  await onWall(page, 'one');
  const placed = await spot(page, 'one');
  await expect(page.getByRole('img', { name: 'Business Model Canvas' })).toContainText('Key partners');
  await createWhiteboard(page, 'Second', 'Value Proposition Canvas');
  await expect(page.getByRole('img', { name: 'Value Proposition Canvas' })).toContainText('Customer jobs');
  await inDock(page, 'one');
  await show(page, 'First');
  await onWall(page, 'one');

  await show(page, 'Rename whiteboard…');
  await page.locator('.modal').getByRole('textbox').fill('Renamed');
  await answer(page, 'Rename');
  await expect(view(page)).toHaveAccessibleName('View: Renamed');
  await show(page, 'Delete whiteboard…');
  await answer(page, 'Delete');
  await expect(view(page)).toHaveAccessibleName('View: Columns');
  await expectCards(page, 'To do', 'one');
  await undoInMessage(page).click();
  await expect(page.getByRole('region', { name: 'Messages' }).getByRole('button', { name: 'Redo' })).toBeVisible();
  await show(page, 'Renamed');
  await onWall(page, 'one');
  expect(await spot(page, 'one')).toBe(placed);
});

test('puts the note moved last over the others, and follows only what moves', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await createWhiteboard(page);
  await note(page, 'two').dragTo(wall(page), { targetPosition: { x: 400, y: 310 } });
  await onWall(page, 'two');
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 400, y: 300 } });
  await onWall(page, 'one', 'two');
  const above = (): Promise<string | null> => wall(page).evaluate((box) => {
    const { left, top } = box.getBoundingClientRect();
    return document.elementFromPoint(left + 400, top + 310)!.closest('.note')!.querySelector('.note-title')!.textContent;
  });
  await page.mouse.move(5, 5);
  await expect.poll(above).toBe('one');
  await expect(note(page, 'one')).toHaveAccessibleName('one, To do');

  for (let n = 0; n < 5; n += 1) await page.getByRole('button', { name: 'Larger' }).click();
  await note(page, 'one').focus();
  const scroller = page.locator('.wall-scroller');
  const scrolled = (): Promise<number> => scroller.evaluate((box) => box.scrollLeft);
  await scroller.evaluate((box) => box.scrollTo(box.scrollWidth, box.scrollHeight));
  const far = await scrolled();
  // Something else changes, and the board is drawn again.
  await page.getByRole('button', { name: 'Dependencies', exact: true }).dispatchEvent('click');
  await note(page, 'one').focus();
  await scroller.evaluate((box) => box.scrollTo(box.scrollWidth, box.scrollHeight));
  await page.getByRole('button', { name: 'Dependencies', exact: true }).dispatchEvent('click');
  await expect(page.locator('.need-lines')).toBeHidden();
  expect(await scrolled()).toBe(far);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => {
    const [box, room] = [await note(page, 'one').boundingBox(), await scroller.boundingBox()];
    return box!.x >= room!.x - 1 && box!.y >= room!.y - 1 && box!.x + box!.width <= room!.x + room!.width + 1;
  }).toBe(true);
});

test('is as wide as the window, or larger', async ({ page }) => {
  await createBoard(page);
  await createWhiteboard(page);
  const width = async (): Promise<number> => Math.round((await wall(page).boundingBox())!.width);
  const room = await page.locator('.wall-scroller').evaluate((box) => box.clientWidth);
  expect(await width()).toBe(room);
  await page.getByRole('button', { name: 'Larger' }).click();
  expect(await width()).toBe(Math.round(room * 1.25));
  await page.getByRole('button', { name: 'Smaller' }).click();
  await page.getByRole('button', { name: 'As wide as the window' }).click();
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect.poll(width).toBe(await page.locator('.wall-scroller').evaluate((box) => box.clientWidth));
});

test('follows the wheel and the touchpad, with its buttons always in sight', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await createWhiteboard(page);
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 600, y: 300 } });
  await onWall(page, 'one');
  const width = async (): Promise<number> => (await wall(page).boundingBox())!.width;
  const pageSize = (): Promise<readonly number[]> => page.evaluate(() => [visualViewport!.scale, devicePixelRatio, innerWidth]);
  const middle = async (): Promise<readonly [number, number]> => {
    const { x, y, width: w, height: h } = (await note(page, 'one').boundingBox())!;
    return [x + w / 2, y + h / 2];
  };
  const [before, buttons, start] = [await pageSize(), await page.locator('.zoom').boundingBox(), await width()];
  const [x, y] = await middle();
  const [atX, atY] = [Math.floor(x), Math.floor(y)];
  await page.mouse.move(atX, atY);

  // Without a key it only scrolls.
  await page.mouse.wheel(0, 40);
  expect(await width()).toBe(start);
  await page.mouse.wheel(0, -40);
  await page.keyboard.down('Control');
  // As a touchpad does: little by little.
  for (let n = 0; n < 50; n += 1) await page.mouse.wheel(0, -2);
  await expect.poll(width).toBeCloseTo(start * Math.exp(1), 0);
  await page.keyboard.up('Control');
  // What was under the pointer still is: everything else has gone away from there.
  const [toX, toY] = await middle();
  expect(Math.hypot(toX - atX - (x - atX) * Math.exp(1), toY - atY - (y - atY) * Math.exp(1))).toBeLessThan(1);
  expect(await pageSize()).toEqual(before);
  expect(await page.locator('.zoom').boundingBox()).toEqual(buttons);

  await page.keyboard.down('Control');
  for (let n = 0; n < 12; n += 1) await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await expect.poll(width).toBeCloseTo(1_600 * 0.35, 0);
  // Over the dock too, the page stays as it is.
  await dock(page).hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(width).toBeGreaterThan(1_600 * 0.4);
  expect(await pageSize()).toEqual(before);
  await page.getByRole('button', { name: 'As wide as the window' }).click();
  await expect.poll(width).toBe(start);
});

test('can be used by everybody, in light and dark', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await createWhiteboard(page, 'Plan', 'Business Model Canvas');
  await note(page, 'one').dragTo(wall(page), { targetPosition: { x: 300, y: 200 } });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page)).toEqual([]);
  }
  await view(page).click();
  await page.getByRole('menuitem', { name: 'New whiteboard…' }).click();
  expect(await violations(page)).toEqual([]);
});

test('keeps what is being typed in the columns', async ({ page }) => {
  await createBoard(page);
  await createWhiteboard(page);
  await show(page, 'Columns');
  await column(page, 'To do').getByRole('button', { name: 'Add a card' }).click();
  await page.keyboard.type('half');
  await show(page, 'Plan');
  await show(page, 'Columns');
  await expect(column(page, 'To do').getByRole('textbox')).toHaveValue('half');
  await expect(card(page, 'half')).toHaveCount(0);
});

for (const language of ['en-US', 'it-IT', 'de-DE', 'fr-FR', 'es-ES']) {
  test.describe(language, () => {
    test.use({ language });
    test('the names of the areas have enough room', async ({ page }) => {
      await page.locator('.welcome .button.primary').click();
      await page.locator('#board-name').fill('Work');
      await page.keyboard.press('Enter');
      for (const background of ['business-model', 'value-proposition']) {
        await view(page).click();
        await page.locator('.menu > hr + button').click();
        await page.locator('#whiteboard-name').fill(background);
        await page.locator(`.modal input[value=${background}]`).check();
        await page.locator('.modal .primary').click();
        await expect(page.locator(`.wall [data-background=${background}]`)).toBeVisible();
        const tooLarge = await page.locator('.wall svg.background').evaluate((drawing) => {
          const names = [...drawing.querySelectorAll<SVGTextElement>('.area-name')].map((text) => ({ text: text.textContent, box: text.getBBox() }));
          const areas = [...drawing.querySelectorAll<SVGGraphicsElement>('rect')].map((area) => area.getBBox());
          const inside = (a: DOMRect, b: DOMRect): boolean => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width - 6 && a.y + a.height <= b.y + b.height;
          const over = (a: DOMRect, b: DOMRect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
          // In the canvas made of rectangles, each name is in its own. Nowhere are two names on each other.
          return names.filter(({ box }, n) => (areas.length > 1 && !areas.some((area) => inside(box, area))) || names.some((other, m) => m !== n && over(box, other.box))).map(({ text }) => text);
        });
        expect(tooLarge).toEqual([]);
      }
    });
  });
}
