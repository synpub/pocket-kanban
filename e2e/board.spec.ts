import AxeBuilder from '@axe-core/playwright';
import { addCards, answer, archiveColumn, card, chooseInMenu, column, createBoard, expect, expectCards, expectColumns, test } from './fixtures';

test('creates a board, and finds it again after a reload', async ({ page }) => {
  await createBoard(page);
  await expectColumns(page, 'To do', 'Doing', 'Done');
  await addCards(page, 'To do', 'one', 'two', '<b>three</b>');
  await page.reload();
  await expectCards(page, 'To do', 'one', 'two', '<b>three</b>');
});

test('has the same text size and font everywhere', async ({ page }) => {
  await createBoard(page);
  const name = page.locator('.column-name').first();
  await expect(name).toHaveCSS('font-size', '15px');
  await expect(name).toHaveCSS('font-family', /Instrument Sans/);
});

test('drags cards within a column, to another one and to an empty one', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await card(page, 'one').dragTo(card(page, 'three'), { targetPosition: { x: 40, y: 34 } });
  await expectCards(page, 'To do', 'two', 'three', 'one');
  await card(page, 'three').dragTo(column(page, 'Doing'));
  await expectCards(page, 'Doing', 'three');
  await card(page, 'two').dragTo(card(page, 'three'), { targetPosition: { x: 40, y: 3 } });
  await expectCards(page, 'Doing', 'two', 'three');
  await page.reload();
  await expectCards(page, 'To do', 'one');
  await expectCards(page, 'Doing', 'two', 'three');
});

test('drags columns', async ({ page }) => {
  await createBoard(page);
  await column(page, 'To do').locator('.count').dragTo(column(page, 'Done'), { targetPosition: { x: 260, y: 40 } });
  await expectColumns(page, 'Doing', 'Done', 'To do');
  await expect(page.locator('.drop-line')).toHaveCount(0);
});

test('works with the keyboard only', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await card(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expectCards(page, 'To do', 'two', 'one');
  await expect(card(page, 'one')).toBeFocused();
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'one');
  await expect(card(page, 'one')).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('“one” moved to Doing, position 1 of 1');

  await page.keyboard.press('F2');
  await page.keyboard.type('renamed');
  await page.keyboard.press('Enter');
  await expectCards(page, 'Doing', 'renamed');
  await expect(card(page, 'renamed')).toBeFocused();

  await page.keyboard.press('n');
  await page.keyboard.type('new');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expectCards(page, 'Doing', 'renamed', 'new');
  await expect(card(page, 'renamed')).toBeFocused();

  await page.keyboard.press('Delete');
  await answer(page, 'Archive');
  await expectCards(page, 'Doing', 'new');
  await expect(card(page, 'new')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expectCards(page, 'Doing', 'renamed', 'new');

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.column-name', { hasText: 'Doing' })).toBeFocused();
  await page.keyboard.press('Shift+ArrowLeft');
  await expectColumns(page, 'Doing', 'To do', 'Done');
  await expect(page.locator('.column-name', { hasText: 'Doing' })).toBeFocused();
});

test('keeps every one of many quick key presses', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'a', 'b', 'c', 'd', 'e', 'f');
  await card(page, 'a').focus();
  for (let n = 0; n < 5; n++) await page.keyboard.press('Shift+ArrowDown');
  await expectCards(page, 'To do', 'b', 'c', 'd', 'e', 'f', 'a');
});

test('holding Delete archives one card only', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two', 'three');
  await card(page, 'one').focus();
  await page.keyboard.down('Delete');
  await page.keyboard.down('Delete');
  await expect(page.locator('.modal')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(card(page, 'one')).toBeFocused();
  await expectCards(page, 'To do', 'one', 'two', 'three');
  await page.keyboard.up('Delete');
  await page.keyboard.down('Delete');
  await page.keyboard.press('Enter');
  await expect(card(page, 'two')).toBeFocused();
  await page.keyboard.down('Delete');
  await page.keyboard.up('Delete');
  // Changes are saved in order: once this one is there, the others would be too.
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'two');
  await expectCards(page, 'To do', 'three');
});

test('gives the focus to what Undo brings back', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await card(page, 'one').focus();
  await page.keyboard.press('Delete');
  await answer(page, 'Archive');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'one')).toBeFocused();
  for (const name of ['To do', 'Doing', 'Done']) await archiveColumn(page, name);
  await expect(page.getByRole('button', { name: 'Add a column' })).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.column-name', { hasText: 'Done' })).toBeFocused();
});

test('does not undo behind a dialog', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'one');
  await page.getByRole('button', { name: 'Shortcuts' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('Escape');
  await card(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Done', 'one');
});

test('fits a narrow window, with long names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await createBoard(page, 'A very long board name that does not fit on a small window at all');
  await page.locator('.column-name').first().click();
  await page.keyboard.type('Averyveryverylongcolumnnamewithoutspacesthatgoeson');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.top')!.scrollWidth])).toEqual([390, 390]);
  await expect(page.getByRole('button', { name: 'Shortcuts' })).toBeInViewport({ ratio: 1 });
});

test('cancels an edit with Esc, and ignores an empty title', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  for (const [text, key] of [['changed', 'Escape'], ['   ', 'Enter']] as const) {
    await card(page, 'one').press('F2');
    await page.getByRole('textbox', { name: 'Card title' }).fill(text);
    await page.keyboard.press(key);
    await expectCards(page, 'To do', 'one');
  }
});

test('changes columns from their menu', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'Doing', 'one');
  await chooseInMenu(page, 'Column menu: Doing', 'Rename');
  await page.keyboard.type('In progress');
  await page.keyboard.press('Enter');
  await expectColumns(page, 'To do', 'In progress', 'Done');
  await chooseInMenu(page, 'Column menu: In progress', 'Move left');
  await expectColumns(page, 'In progress', 'To do', 'Done');
  await chooseInMenu(page, 'Column menu: In progress', 'Cards here are completed');
  await expect(column(page, 'In progress')).toHaveClass(/done/);
  await archiveColumn(page, 'In progress');
  await expectColumns(page, 'To do', 'Done');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectColumns(page, 'In progress', 'To do', 'Done');
  await expectCards(page, 'In progress', 'one');
  await page.getByRole('button', { name: 'Add a column' }).click();
  await page.keyboard.type('Later');
  await page.keyboard.press('Enter');
  await expectColumns(page, 'In progress', 'To do', 'Done', 'Later');
});

test('renames, duplicates, switches and deletes boards', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  const title = page.getByRole('heading', { level: 1 });
  await chooseInMenu(page, 'Work', 'Rename board…');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Home');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(title).toHaveText('Home');
  await chooseInMenu(page, 'Home', 'Duplicate board');
  await expect(title).toHaveText('Copy of Home');
  await expectCards(page, 'To do', 'one');

  await chooseInMenu(page, 'Copy of Home', 'Delete board…');
  const confirm = page.getByRole('button', { name: 'Delete forever' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel('Type Copy of Home to confirm').fill('Copy of Home');
  await confirm.click();
  await expect(title).toHaveText('Home');
  await expect(page.getByText('The board was deleted.').last()).toBeVisible();
  await chooseInMenu(page, 'Home', 'Delete board…');
  await page.getByLabel('Type Home to confirm').fill('Home');
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Create a board' })).toBeVisible();
});

test('keeps two tabs the same, without taking away what is being typed', async ({ page, context }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  const other = await context.newPage();
  await other.goto(page.url());
  await card(page, 'one').press('F2');
  await page.keyboard.type('typing');
  await card(other, 'two').focus();
  await other.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'two');
  await page.bringToFront();
  await page.keyboard.type(' more');
  await page.keyboard.press('Enter');
  await expectCards(other, 'To do', 'typing more');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility problems, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const check = async (): Promise<void> => {
      expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
    };
    await expect(page.getByRole('button', { name: 'Create a board' })).toBeVisible();
    await check();
    await createBoard(page);
    await addCards(page, 'To do', 'one');
    await addCards(page, 'Done', 'two');
    await check();
    await page.getByRole('button', { name: 'Column menu: Done' }).click();
    await check();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Shortcuts' }).click();
    await check();
  });
}
