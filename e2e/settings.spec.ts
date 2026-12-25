import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { addCards, answer, card, chooseDay, chooseInMenu, column, createBoard, expect, expectCards, expectColumns, panel, part, test, undoInMessage } from './fixtures';

const root = (page: Page): Locator => page.locator('html');
const open = (page: Page): Promise<void> => page.getByRole('button', { name: 'Settings', exact: true }).click();
const choose = (page: Page, field: string, value: string) => page.getByRole('combobox', { name: field, exact: true }).selectOption(value);
const messages = (page: Page): Locator => page.getByRole('region', { name: 'Messages' });
const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);

test('changes the appearance at once, in every tab, and keeps it', async ({ page, context, address }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  const other = await context.newPage();
  await other.goto(address);
  await expect(card(other, 'one')).toBeVisible();
  await open(page);
  await choose(page, 'Theme', 'dark');
  await page.getByRole('radio', { name: 'green' }).check();
  await choose(page, 'Cards', 'compact');
  await choose(page, 'Columns', 'wide');
  for (const tab of [page, other]) {
    await expect(root(tab)).toHaveCSS('color-scheme', 'dark');
    for (const [name, value] of [['theme', 'dark'], ['color', 'green'], ['density', 'compact'], ['width', 'wide']] as const) await expect(root(tab)).toHaveAttribute(`data-${name}`, value);
    expect((await tab.locator('.column').first().boundingBox())!.width).toBe(360);
  }
  await page.reload();
  await expect(card(page, 'one')).toBeVisible();
  await expect(root(page)).toHaveAttribute('data-color', 'green');
});

test('shows on the cards only what the user wants', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await chooseDay(page, '2020-01-01');
  await page.keyboard.press('Escape');
  await expect(card(page, 'one').locator('.badge')).toHaveText('Jan 1, 2020');
  await open(page);
  await page.getByRole('checkbox', { name: 'Number', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'Due date' }).uncheck();
  await page.keyboard.press('Escape');
  await expect(card(page, 'one').locator('.number, .badge')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'one, number 1 of 1', exact: true })).toBeVisible();
  await card(page, 'one').click();
  await expect(part(page, 'Due date').getByRole('button', { name: 'Jan 1, 2020' })).toBeVisible();
});

test('writes the dates as chosen, and starts the week on the right day', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await open(page);
  await choose(page, 'Format', 'day-first');
  await choose(page, 'The week starts on', 'monday');
  await page.keyboard.press('Escape');
  await card(page, 'one').click();
  await chooseDay(page, '2020-03-05');
  await expect(card(page, 'one').locator('.badge')).toHaveText('05/03/2020');
  await part(page, 'Due date').getByRole('button', { name: '05/03/2020' }).click();
  await expect(page.getByRole('columnheader').first()).toHaveText('Mon');
});

test('writes again the dates of the history when their format changes', async ({ page, context, address }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await chooseDay(page, '2020-03-05');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(panel(page)).toContainText('Mar 5, 2020');
  const other = await context.newPage();
  await other.goto(address);
  await open(other);
  await choose(other, 'Format', 'year-first');
  await expect(panel(page)).toContainText('2020-03-05');
});

test('does not undo what is on the board from the settings', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await open(page);
  await choose(page, 'Theme', 'dark');
  await page.getByRole('combobox', { name: 'Theme' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).waitFor();
  await expect(card(page, 'one')).toBeVisible();
});

test('puts new cards at the top', async ({ page }) => {
  await createBoard(page);
  await open(page);
  await choose(page, 'Add new cards', 'top');
  await page.keyboard.press('Escape');
  await addCards(page, 'To do', 'one', 'two');
  await expectCards(page, 'To do', 'two', 'one');
});

test('chooses the columns of the new boards', async ({ page }) => {
  // Before there is any board.
  await open(page);
  const boards = page.getByRole('region', { name: 'New boards and cards' });
  await boards.getByRole('textbox', { name: 'Name of column 1' }).fill('Ideas');
  await page.keyboard.press('Tab');
  await expect(boards.getByRole('checkbox', { name: 'Completed' }).first()).toBeFocused();
  await boards.getByRole('button', { name: 'Remove Doing' }).click();
  await boards.getByRole('button', { name: 'Add a column' }).click();
  await expect(boards.getByRole('textbox', { name: 'Name of column 3' })).toBeFocused();
  await boards.getByRole('textbox', { name: 'Name of column 3' }).fill('Dropped');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(boards.getByRole('checkbox', { name: 'Completed' }).nth(2)).toBeChecked();
  const handle = (name: string): Locator => boards.getByRole('button', { name: `Move ${name}:` });
  const names = async (): Promise<string[]> => boards.getByRole('textbox').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
  await handle('Dropped').press('ArrowUp');
  await expect(handle('Dropped')).toBeFocused();
  await expect(page.getByRole('status')).toContainText('Dropped: 2 of 3');
  expect(await names()).toEqual(['Ideas', 'Dropped', 'Done']);
  // It goes down, too, and stops at the ends.
  for (const _ of [1, 2, 3]) await page.keyboard.press('ArrowDown');
  await expect(handle('Dropped')).toBeFocused();
  expect(await names()).toEqual(['Ideas', 'Done', 'Dropped']);
  await handle('Ideas').dragTo(boards.getByRole('textbox', { name: 'Name of column 3' }), { targetPosition: { x: 20, y: 30 } });
  await expect.poll(names).toEqual(['Done', 'Dropped', 'Ideas']);
  await handle('Ideas').dragTo(boards.getByRole('textbox', { name: 'Name of column 1' }), { targetPosition: { x: 20, y: 3 } });
  await expect.poll(names).toEqual(['Ideas', 'Done', 'Dropped']);
  await handle('Dropped').press('ArrowUp');
  // The click that ends the typing is not lost.
  await boards.getByRole('textbox', { name: 'Name of column 2' }).fill('Paused');
  await boards.getByRole('checkbox', { name: 'Completed, Done' }).click();
  await expect(boards.getByRole('checkbox', { name: 'Completed, Done' })).not.toBeChecked();
  await boards.getByRole('checkbox', { name: 'Completed, Done' }).click();
  await boards.getByRole('textbox', { name: 'Name of column 2' }).fill('Dropped');
  // A column always has a name.
  await boards.getByRole('textbox', { name: 'Name of column 1' }).fill(' ');
  await page.keyboard.press('Tab');
  await expect(boards.getByRole('textbox', { name: 'Name of column 1' })).toHaveValue('Ideas');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await createBoard(page);
  await expectColumns(page, 'Ideas', 'Dropped', 'Done');
  await expect(column(page, 'Dropped')).toHaveClass(/done/);
});

test('another tab may change the columns of the new boards in the meantime', async ({ page, context, address }) => {
  const other = await context.newPage();
  await other.goto(address);
  for (const tab of [page, other]) await open(tab);
  const names = (tab: Page): Promise<string[]> => tab.locator('.columns-field input[type=text]').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
  // What is being typed stays where it is, and does not take the place of anything else.
  const field = page.getByRole('textbox', { name: 'Name of column 1' });
  await field.fill('Half typed');
  await other.getByRole('button', { name: 'Remove Doing' }).click();
  await expect.poll(() => names(page)).toEqual(['Half typed', 'Done']);
  await expect(field).toBeFocused();
  expect(await names(other)).toEqual(['To do', 'Done']);
  await other.getByRole('button', { name: 'Remove To do' }).click();
  await expect.poll(() => names(page)).toEqual(['Done']);
  expect(await names(other)).toEqual(['Done']);

  await other.getByRole('button', { name: 'Add a column' }).click();
  await expect.poll(() => names(page)).toEqual(['Done', 'New column']);
  await page.bringToFront();
  await page.locator('.handle').nth(1).hover();
  await page.mouse.down();
  const { x, y } = (await page.locator('.columns-field li').first().boundingBox())!;
  await page.mouse.move(x + 60, y + 5, { steps: 8 });
  await expect(page.locator('.drop-line')).toBeVisible();
  await other.getByRole('button', { name: 'Remove Done' }).evaluate((remove) => (remove as HTMLElement).click());
  await expect.poll(() => names(page)).toEqual(['New column']);
  await page.mouse.move(x + 70, y + 8, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.drop-line')).toHaveCount(0);
  await page.reload();
  await open(page);
  await expect.poll(() => names(page)).toEqual(['New column']);
});

test('asks nothing before what can be undone, if the user wants so', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await open(page);
  await page.getByRole('checkbox', { name: 'Ask before archiving' }).uncheck();
  await page.keyboard.press('Escape');
  await card(page, 'one').focus();
  await page.keyboard.press('Delete');
  await expect(card(page, 'one')).toHaveCount(0);
  await undoInMessage(page).click();
  await expect(card(page, 'one')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(card(page, 'one')).toHaveCount(0);
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await panel(page).getByRole('button', { name: 'Delete forever one' }).click();
  await expect(page.locator('.modal')).toBeVisible();
});

test('does not animate, if the user wants so', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one', 'two');
  await open(page);
  await page.getByRole('checkbox', { name: 'Animate' }).uncheck();
  await page.keyboard.press('Escape');
  await card(page, 'one').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expectCards(page, 'Doing', 'one');
  expect(await page.evaluate(() => document.querySelectorAll('.ghost').length)).toBe(0);
});

test('a board can have its own color', async ({ page }) => {
  await createBoard(page, 'First');
  await chooseInMenu(page, 'First', 'Board color…');
  await expect(page.getByRole('radio', { name: 'As in the settings' })).toBeChecked();
  await page.getByRole('radio', { name: 'pink' }).check();
  await answer(page, 'Save');
  await expect(root(page)).toHaveAttribute('data-color', 'pink');
  await page.locator('.column-name').first().focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(root(page)).toHaveAttribute('data-color', 'blue');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(root(page)).toHaveAttribute('data-color', 'pink');
  await chooseInMenu(page, 'First', 'New board…');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Second');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Second');
  await expect(root(page)).toHaveAttribute('data-color', 'blue');
  await chooseInMenu(page, 'Second', 'First');
  await expect(root(page)).toHaveAttribute('data-color', 'pink');
  await chooseInMenu(page, 'First', 'Board color…');
  await page.getByRole('radio', { name: 'As in the settings' }).check();
  await answer(page, 'Save');
  await expect(root(page)).toHaveAttribute('data-color', 'blue');
});

test('shows the space of each board, and exports it from there', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').click();
  await panel(page).locator('input[type=file]').setInputFiles({ name: 'a.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(2048, 1) });
  await expect(panel(page).getByText('2 KB')).toBeVisible();
  await page.keyboard.press('Escape');
  await open(page);
  const space = page.getByRole('region', { name: 'Space used by attachments' });
  await expect(space.getByRole('listitem')).toContainText('2 KB');
  await space.getByRole('button', { name: 'Export Work…' }).click();
  const download = page.waitForEvent('download');
  await answer(page, 'Export');
  const path = await (await download).path();
  const chooser = page.waitForEvent('filechooser');
  await space.getByRole('button', { name: 'Import a board…' }).click();
  await (await chooser).setFiles(path);
  await expect(messages(page)).toContainText('“Work” imported.');
  await expect(panel(page)).toHaveCount(0);
});

test('goes back to the initial settings, and leaves the boards alone', async ({ page }) => {
  await createBoard(page);
  await open(page);
  await choose(page, 'Theme', 'dark');
  await page.getByRole('checkbox', { name: 'Animate' }).uncheck();
  await page.getByRole('button', { name: 'Restore the initial settings' }).click();
  await answer(page, 'Restore');
  await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue('system');
  await expect(page.getByRole('checkbox', { name: 'Animate' })).toBeChecked();
  await expect(root(page)).toHaveAttribute('data-theme', 'system');
  await page.keyboard.press('Escape');
  await expectColumns(page, 'To do', 'Doing', 'Done');
});

test('is accessible, and fits a narrow window', async ({ page }) => {
  await createBoard(page);
  await open(page);
  for (const theme of ['light', 'dark']) {
    await choose(page, 'Theme', theme);
    expect(await violations(page)).toEqual([]);
  }
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await panel(page).evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
});

test('every color keeps the contrast, light and dark', async ({ page }) => {
  await createBoard(page);
  const low = await page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const probe = document.body.appendChild(document.createElement('div'));
    const luminance = (name: string): number => {
      probe.style.color = `var(${name})`;
      canvas.fillStyle = getComputedStyle(probe).color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string): number => {
      const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
      return (light! + 0.05) / (dark! + 0.05);
    };
    const all = (front: string, ...backs: string[]) => backs.map((back) => [front, back] as const);
    const texts = [...all('--ink', '--cloth', '--pocket', '--hem', '--card', '--number'), ...all('--muted', '--cloth', '--pocket', '--card'),
      ...all('--on-band', '--band'), ...all('--on-action', '--action'), ...all('--danger', '--card')];
    const edges = all('--focus', '--cloth', '--pocket', '--hem', '--card');
    const { dataset } = document.documentElement;
    const found: string[] = [];
    for (const color of ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'gray']) {
      for (const theme of ['light', 'dark']) {
        Object.assign(dataset, { color, theme });
        for (const [pairs, least] of [[texts, 4.5], [edges, 3]] as const) {
          for (const [a, b] of pairs) if (contrast(a, b) < least) found.push(`${color} ${theme} ${a} on ${b}: ${contrast(a, b).toFixed(2)}`);
        }
      }
    }
    return found;
  });
  expect(low).toEqual([]);
});
