import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addCards, addChecklist, answer, card, chooseDay, chooseInMenu, column, createBoard, expect, expectCards, expectChecks, openCard, panel, part, paste, reopen, test, undoInMessage } from './fixtures';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const chooser = (page: Page) => panel(page).locator('input[type=file]');

test('opens with a click or Enter, closes in three ways, and gives the focus back', async ({ page }) => {
  await openCard(page);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(card(page, 'one')).toBeFocused();
  await page.keyboard.press('Enter');
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeVisible();
  await page.mouse.click(100, 500);
  await expect(panel(page)).toHaveCount(0);
});

test('saves the title and the description by itself, even when closing at once', async ({ page }) => {
  await openCard(page);
  await panel(page).getByRole('textbox', { name: 'Title' }).fill('new title');
  await page.keyboard.press('Enter');
  await expect(card(page, 'new title')).toHaveCount(1);
  await part(page, 'Description').getByRole('button', { name: 'Add a description…' }).click();
  await page.keyboard.type('See https://example.com/x.\n<b>not bold</b>');
  await reopen(page, 'new title');
  const link = part(page, 'Description').getByRole('link');
  await expect(link).toHaveAttribute('href', 'https://example.com/x');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(part(page, 'Description').locator('.written:not([role])')).toHaveText('See https://example.com/x.\n<b>not bold</b>', { useInnerText: true });
  await panel(page).getByRole('textbox', { name: 'Title' }).fill('   ');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('textbox', { name: 'Title' })).toHaveValue('new title');
});

test('saves the text after a pause, without leaving the field', async ({ page }) => {
  await openCard(page);
  await panel(page).getByRole('textbox', { name: 'Title' }).fill('paused');
  await expect(card(page, 'paused')).toHaveCount(1, { timeout: 4000 });
  await expect(panel(page).getByRole('textbox', { name: 'Title' })).toBeFocused();
});

test('sets, changes and removes the due date', async ({ page }) => {
  await openCard(page);
  const due = part(page, 'Due date');
  await chooseDay(page, '2020-02-03');
  await expect(due.getByText('Overdue')).toBeVisible();
  await expect(due.getByRole('button', { name: 'Feb 3, 2020' })).toBeFocused();
  await expect(card(page, 'one').locator('.badge.overdue')).toHaveText('Feb 3, 2020');
  await chooseInMenu(page, 'Column: To do', 'Done');
  await expect(panel(page).getByRole('button', { name: 'Column: Done' })).toBeFocused();
  await expectCards(page, 'Done', 'one');
  await expect(due.getByText('Overdue')).toHaveCount(0);
  await reopen(page);
  await due.getByRole('button', { name: 'Feb 3, 2020' }).click();
  await expect(page.getByRole('gridcell', { selected: true })).toHaveText('3');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  // The same button closes it.
  await due.locator('.due-button').click();
  await expect(page.locator('.calendar')).toBeVisible();
  await due.locator('.due-button').click();
  await expect(page.locator('.calendar')).toBeHidden();
  await expect(due.locator('.due-button')).toHaveAttribute('aria-expanded', 'false');
  await due.getByRole('button', { name: 'Remove' }).click();
  await expect(card(page, 'one').locator('.badge')).toHaveCount(0);
  await expect(due.getByRole('button', { name: 'Choose a date' })).toBeFocused();
});

test('chooses a day with the keyboard alone', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 24, 12));
  await openCard(page);
  await part(page, 'Due date').getByRole('button', { name: 'Choose a date' }).focus();
  await page.keyboard.press('Enter');
  const day = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(day('Thursday, December 24, 2026')).toBeFocused();
  for (const [key, name] of [['ArrowRight', 'Friday, December 25, 2026'], ['ArrowDown', 'Friday, January 1, 2027'], ['Home', 'Sunday, December 27, 2026'],
    ['PageDown', 'Wednesday, January 27, 2027'], ['Shift+PageUp', 'Tuesday, January 27, 2026'], ['End', 'Saturday, January 31, 2026'], ['PageDown', 'Saturday, February 28, 2026']] as const) {
    await page.keyboard.press(key);
    await expect(day(name)).toBeFocused();
  }
  expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(card(page, 'one').locator('.badge')).toHaveText('Feb 28');
  await part(page, 'Due date').getByRole('button', { name: 'Feb 28, 2026' }).click();
  await page.getByRole('button', { name: 'Next year' }).click();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.locator('.month')).toHaveText('January 2027');
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(card(page, 'one').locator('.badge.today')).toHaveText('Dec 24');
});

test('creates, chooses, edits and deletes labels', async ({ page }) => {
  await openCard(page);
  const labels = part(page, 'Labels');
  await labels.getByRole('button', { name: 'Edit labels' }).click();
  await expect(labels.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('Bug');
  await page.keyboard.press('Enter');
  await expect(labels.getByRole('checkbox', { name: 'Bug' })).toBeChecked();
  await expect(card(page, 'one').locator('.label')).toHaveText('Bug');
  await labels.getByRole('checkbox', { name: 'Bug' }).press('Space');
  await expect(card(page, 'one').locator('.label')).toHaveCount(0);
  await expect(labels.getByRole('checkbox', { name: 'Bug' })).toBeFocused();
  await page.keyboard.press('Space');
  await labels.getByRole('button', { name: 'Edit Bug' }).click();
  await labels.getByRole('textbox').fill('Defect');
  await labels.getByRole('radio', { name: 'purple' }).check();
  await labels.getByRole('button', { name: 'Save' }).click();
  await expect(card(page, 'one').locator('.label[data-color=purple]')).toHaveText('Defect');
  await labels.getByRole('button', { name: 'Edit Defect' }).click();
  await labels.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('It will be taken off 1 card.')).toBeVisible();
  await page.locator('.modal').getByRole('button', { name: 'Delete' }).click();
  await expect(card(page, 'one').locator('.label')).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
});

test('assigns people, and does not add the same one twice', async ({ page }) => {
  await openCard(page);
  const people = part(page, 'Assigned to');
  await people.getByRole('button', { name: 'Edit assigned to' }).click();
  for (const name of ['Anna Bianchi', 'anna bianchi']) {
    await people.getByRole('textbox').fill(name);
    await page.keyboard.press('Enter');
    await expect(people.getByRole('textbox')).toHaveValue('');
  }
  await expect(people.getByRole('checkbox')).toHaveCount(1);
  await expect(card(page, 'one').locator('.person')).toHaveText('AB');
});

test('adds, ticks, renames, moves, removes and restores checklist items', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'Plan');
  const list = part(page, 'Plan');
  await expect(list.getByRole('textbox', { name: 'Add an item' })).toBeFocused();
  for (const text of ['a', 'b', 'c']) {
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  }
  await expectChecks(page, 'Plan', 'a b c');
  await list.getByRole('checkbox', { name: 'b', exact: true }).check();
  await expect(list.getByText('1 of 3 done')).toBeVisible();
  await list.getByRole('button', { name: 'Move a:' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expectChecks(page, 'Plan', 'b c a');
  await expect(list.getByRole('button', { name: 'Move a:' })).toBeFocused();
  await list.getByRole('button', { name: 'Move a:' }).dragTo(list.getByRole('checkbox', { name: 'b', exact: true }), { targetPosition: { x: 5, y: 2 } });
  await expectChecks(page, 'Plan', 'a b c');
  await list.getByRole('textbox', { name: 'Item' }).nth(2).fill('last');
  await page.keyboard.press('Enter');
  await list.getByRole('button', { name: 'Remove b' }).click();
  await expect(page.locator('.modal')).toContainText('“b” will be removed');
  await answer(page, 'Cancel');
  await expect(list.getByRole('button', { name: 'Remove b' })).toBeFocused();
  await expectChecks(page, 'Plan', 'a b last');
  await page.keyboard.press('Enter');
  await answer(page, 'Remove');
  await expectChecks(page, 'Plan', 'a last');
  await expect(list.getByRole('textbox', { name: 'Add an item' })).toBeFocused();
  await undoInMessage(page).click();
  await expectChecks(page, 'Plan', 'a b last');
  await expect(list.getByRole('checkbox', { name: 'b', exact: true })).toBeChecked();
  await expect(card(page, 'one').locator('.badge.checks')).toHaveText('1/3');
  await expectCards(page, 'To do', 'one');
});

test('has more checklists, each with its own name and items', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'Before', 'a', 'b');
  await addChecklist(page, 'After', 'x');
  await part(page, 'Before').getByRole('textbox', { name: 'Checklist name' }).fill('Preparation');
  await page.keyboard.press('Enter');
  await reopen(page);
  await expectChecks(page, 'Preparation', 'a b');
  await expectChecks(page, 'After', 'x');
  // Past the end of a checklist, an item goes on to the next one, and keeps the focus.
  await part(page, 'Preparation').getByRole('button', { name: 'Move b:' }).focus();
  await page.keyboard.press('ArrowDown');
  await expectChecks(page, 'After', 'b x');
  await expect(part(page, 'After').getByRole('button', { name: 'Move b:' })).toBeFocused();
  await part(page, 'After').getByRole('button', { name: 'Move x:' }).dragTo(part(page, 'Preparation').getByRole('textbox', { name: 'Add an item' }));
  await expectChecks(page, 'Preparation', 'a x');
  const remove = part(page, 'Preparation').getByRole('button', { name: 'Remove the checklist Preparation' });
  await remove.click();
  await expect(page.locator('.modal')).toContainText('Its 2 items will be removed too.');
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);
  await expectChecks(page, 'Preparation', 'a x');
  await remove.click();
  await answer(page, 'Remove');
  await expect(part(page, 'Preparation')).toHaveCount(0);
  await expectChecks(page, 'After', 'b');
  await undoInMessage(page).click();
  await expectChecks(page, 'Preparation', 'a x');
});

test('a quick double Enter adds one thing, and what is typed next stays where it is', async ({ page }) => {
  await openCard(page);
  await part(page, 'Checklists').getByRole('button', { name: 'Add a checklist' }).click();
  await part(page, 'Labels').getByRole('button', { name: 'Edit labels' }).click();
  await part(page, 'Labels').getByRole('textbox').fill('Bug');
  // Both twice, and on to another field, before anything is saved.
  await page.evaluate(() => {
    const forms = ['Name of the new checklist', 'Label name'].map((name) => document.querySelector(`[aria-label="${name}"]`)!.closest('form')!);
    for (const form of [...forms, ...forms]) form.requestSubmit();
    document.querySelector<HTMLElement>('.writer .written')!.focus();
  });
  await expect(part(page, 'Checklist')).toHaveCount(1);
  await expect(part(page, 'Labels').getByRole('checkbox')).toHaveCount(1);
  await page.waitForTimeout(200);
  await expect(part(page, 'Checklists').locator('.checklist')).toHaveCount(1);
  await expect(part(page, 'Comments').getByRole('textbox')).toBeFocused();
});

test('formats Markdown, and never runs what is in it', async ({ page }) => {
  await openCard(page);
  await part(page, 'Description').getByRole('button', { name: 'Add a description…' }).click();
  await paste(page, '# Plan\n\n- **first**\n- second\n\n<img src=x onerror="document.title=1">\n\n[bad](javascript:alert(1))');
  await page.keyboard.press('Tab');
  const shown = part(page, 'Description').locator('.written:not([role])');
  await expect(shown.getByRole('heading', { name: 'Plan' })).toBeVisible();
  await expect(shown.locator('li strong')).toHaveText('first');
  await expect(shown.locator('img, a')).toHaveCount(0);
  await part(page, 'Comments').getByRole('textbox').click();
  await page.keyboard.type('Use `npm`, *please*');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(part(page, 'Comments').locator('.written:not([role]) code')).toHaveText('npm');
  await part(page, 'Description').getByRole('button', { name: 'Edit' }).click();
  const editor = part(page, 'Description').getByRole('textbox');
  await expect(editor.getByRole('heading', { name: 'Plan' })).toBeVisible();
  await expect(editor.locator('li strong')).toHaveText('first');
  await expect(editor).not.toContainText('**');
});

test('keeps what was typed after a reload with no time to save', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'Plan', 'a');
  await part(page, 'Plan').getByRole('textbox', { name: 'Add an item' }).fill('half an item');
  await part(page, 'Comments').getByRole('textbox').fill('half a comment');
  await panel(page).getByRole('textbox', { name: 'Title' }).fill('new title');
  await page.reload();
  await expect(card(page, 'new title')).toHaveCount(1);
  await card(page, 'new title').click();
  await expect(part(page, 'Plan').getByRole('textbox', { name: 'Add an item' })).toHaveValue('half an item');
  await expect(part(page, 'Comments').getByRole('textbox')).toHaveText('half a comment');
  expect(await page.evaluate(() => Object.values(localStorage).join())).not.toContain('new title');
});

test('keeps the change to a comment when the card is closed', async ({ page }) => {
  await openCard(page);
  const comments = part(page, 'Comments');
  await comments.getByRole('textbox').fill('First');
  await page.keyboard.press('ControlOrMeta+Enter');
  await comments.getByRole('button', { name: 'Edit' }).click();
  await comments.getByRole('textbox', { name: 'Edit comment' }).fill('Changed');
  await page.mouse.click(100, 500);
  await expect(panel(page)).toHaveCount(0);
  await card(page, 'one').click();
  await expect(comments.getByRole('textbox', { name: 'Edit comment' })).toHaveText('Changed');
  await comments.getByRole('button', { name: 'Save' }).click();
  await expect(comments.getByRole('listitem')).toContainText('Changed');
  await expect(comments.getByRole('textbox', { name: 'Edit comment' })).toHaveCount(0);
  await reopen(page);
  await expect(comments.getByRole('textbox', { name: 'Edit comment' })).toHaveCount(0);
});

test('keeps the text when the disk is full', async ({ page }) => {
  await openCard(page);
  await part(page, 'Description').getByRole('button', { name: 'Add a description…' }).click();
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); };
    Object.assign(window, { makeRoom: () => { IDBObjectStore.prototype.put = put; } });
  });
  await page.keyboard.type('long work');
  await page.keyboard.press('Escape');
  await expect(page.locator('.toast')).toContainText('space');
  await page.evaluate(() => (window as unknown as { makeRoom: () => void }).makeRoom());
  await card(page, 'one').click();
  await expect(part(page, 'Description').locator('.written:not([role])')).toHaveText('long work');
  await reopen(page);
  await expect(part(page, 'Description').locator('.written:not([role])')).toHaveText('long work');
});

test('a click below the description being edited is not lost', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'Plan');
  await part(page, 'Plan').getByRole('textbox', { name: 'Add an item' }).fill('step');
  await part(page, 'Description').getByRole('button', { name: 'Add a description…' }).click();
  await page.keyboard.type('short');
  await part(page, 'Plan').getByRole('button', { name: 'Add', exact: true }).click();
  await expectChecks(page, 'Plan', 'step');
  await expect(part(page, 'Description').locator('.written:not([role])')).toHaveText('short');
});

test('a double click opens the card and leaves it open', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'Done', 'one');
  await card(page, 'one').dblclick();
  await expect(panel(page)).toBeVisible();
  await page.waitForTimeout(300);
  await expect(panel(page)).toBeVisible();
});

test('changing board closes the card without false alarms, and keeps the draft', async ({ page }) => {
  await openCard(page);
  const first = page.url();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Work' }).click();
  await page.getByRole('menuitem', { name: 'New board…' }).click();
  await page.keyboard.type('Second');
  await page.keyboard.press('Enter');
  await expect(card(page, 'one')).toHaveCount(0);
  const second = page.url();
  await page.evaluate((url) => { location.href = url; }, first);
  await card(page, 'one').click();
  await part(page, 'Comments').getByRole('textbox').fill('to finish');
  await page.evaluate((url) => { location.href = url; }, second);
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveTitle(/^Second/);
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.evaluate((url) => { location.href = url; }, first);
  await card(page, 'one').click();
  await expect(part(page, 'Comments').getByRole('textbox')).toHaveText('to finish');
});

test('shows what was being typed in something removed by another tab', async ({ page, context }) => {
  await openCard(page);
  await addChecklist(page, 'Plan', 'step');
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, 'one').click();
  await page.bringToFront();
  await part(page, 'Plan').getByRole('textbox', { name: 'Item', exact: true }).fill('step with precious words');
  await part(other, 'Plan').getByRole('button', { name: 'Remove step' }).click();
  await answer(other, 'Remove');
  await expect(page.locator('.kept .toast')).toContainText('step with precious words');
  await expect(page.locator('.toast')).toHaveCount(1);
  await page.locator('.kept').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('shows what was being typed when another tab deletes the board', async ({ page, context }) => {
  await openCard(page);
  await part(page, 'Comments').getByRole('textbox').fill('unsent words');
  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByRole('button', { name: 'Work' }).click();
  await other.getByRole('menuitem', { name: 'Delete board…' }).click();
  await other.getByLabel('Type Work to confirm').fill('Work');
  await other.getByRole('button', { name: 'Delete forever' }).click();
  await expect(other.getByRole('button', { name: 'Create a board' })).toBeVisible();
  await expect(page.locator('.kept .toast')).toContainText('unsent words');
  await expect(other.locator('.kept .toast')).toHaveCount(0);
});

test('keeps the focus and the selection in a comment when nothing in it changes', async ({ page }) => {
  await openCard(page);
  await part(page, 'Comments').getByRole('textbox').fill('https://a.it');
  await page.keyboard.press('ControlOrMeta+Enter');
  await part(page, 'Comments').getByRole('link').focus();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(200);
  await expect(part(page, 'Comments').getByRole('link')).toBeFocused();
});

test('writes, edits and deletes comments, and keeps a draft', async ({ page }) => {
  await openCard(page);
  const comments = part(page, 'Comments');
  await comments.getByRole('textbox', { name: 'Write a comment' }).fill('First\nhttps://a.it');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(comments.getByRole('listitem')).toHaveCount(1);
  await expect(comments.getByRole('link')).toHaveText('https://a.it');
  await comments.getByRole('button', { name: 'Edit' }).click();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  await comments.getByRole('button', { name: 'Edit' }).click();
  await comments.getByRole('textbox', { name: 'Edit comment' }).fill('Changed');
  await comments.getByRole('button', { name: 'Save' }).click();
  await expect(comments.getByRole('listitem')).toContainText('(edited)');
  await comments.getByRole('textbox', { name: 'Write a comment' }).fill('not sent');
  await page.keyboard.press('Escape');
  await card(page, 'one').click();
  await expect(comments.getByRole('textbox', { name: 'Write a comment' })).toHaveText('not sent');
  await comments.getByRole('button', { name: 'Delete' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Delete' }).click();
  await expect(comments.getByRole('listitem')).toHaveCount(0);
});

test('adds files, previews images, downloads and removes them', async ({ page }) => {
  await openCard(page);
  const files = part(page, 'Files');
  await chooser(page).setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: PNG }, { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<script>alert(1)</script>') },
    { name: 'draw.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }, { name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('no') },
    { name: 'big.bin', mimeType: '', buffer: Buffer.alloc(20 * 1024 * 1024 + 1) },
  ]);
  await expect(files.getByRole('listitem')).toHaveCount(4);
  await expect(panel(page).locator('.toast')).toContainText('larger than 20 MB: “big.bin”');
  await expect(files.locator('img')).toHaveCount(1);
  await reopen(page);
  await files.getByRole('button', { name: 'Open photo.png' }).click();
  await expect(page.locator('.viewer img')).toHaveJSProperty('naturalWidth', 1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.viewer')).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), files.getByRole('button', { name: 'Download page.html' }).click()]);
  expect(download.suggestedFilename()).toBe('page.html');
  expect(await readFile(await download.path(), 'utf8')).toBe('<script>alert(1)</script>');
  await files.getByRole('button', { name: 'Remove page.html' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Remove' }).click();
  await expect(files.getByRole('listitem')).toHaveCount(3);
});

test('takes files dropped and pasted, and ignores those dropped on the board', async ({ page }) => {
  await openCard(page);
  const send = (selector: string, type: 'drop' | 'paste', text = '') => page.evaluate(([where, kind, words]) => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], `${kind}.txt`, { type: 'text/plain' }));
    if (words) data.setData('text/plain', words);
    const init = { bubbles: true, cancelable: true };
    const event = kind === 'drop' ? new DragEvent('drop', { ...init, dataTransfer: data }) : new ClipboardEvent('paste', { ...init, clipboardData: data });
    document.querySelector(where)!.dispatchEvent(event);
    return event.defaultPrevented;
  }, [selector, type, text] as const);
  expect(await send('.panel .hint', 'drop')).toBe(true);
  await expect(part(page, 'Files').getByRole('listitem')).toHaveCount(1);
  await send('.panel .hint', 'paste');
  await expect(part(page, 'Files').getByRole('listitem')).toHaveCount(2);
  expect(await send('.panel .title', 'paste', 'words')).toBe(false);
  await send('.panel .writer .written', 'paste', 'words');
  await expect(part(page, 'Comments').getByRole('textbox')).toHaveText('words');
  await expect(part(page, 'Files').getByRole('listitem')).toHaveCount(2);
  await send('.panel .writer .written', 'paste');
  await expect(part(page, 'Files').getByRole('listitem')).toHaveCount(3);
  await page.keyboard.press('Escape');
  expect(await send('.board', 'drop')).toBe(true);
  await expect(card(page, 'one').locator('.badge.files')).toHaveText('3');
});

test('follows another tab, but keeps what is being typed', async ({ page, context }) => {
  await openCard(page);
  await part(page, 'Description').getByRole('button', { name: 'Add a description…' }).click();
  const area = part(page, 'Description').getByRole('textbox');
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, 'one').click();
  await other.getByRole('textbox', { name: 'Title' }).fill('from the other tab');
  await other.keyboard.press('Enter');
  await expect(panel(page).getByRole('textbox', { name: 'Title' })).toHaveValue('from the other tab');
  await page.bringToFront();
  await area.focus();
  await page.keyboard.type('mine');
  await addChecklist(other, 'Plan', 'step');
  await expectChecks(page, 'Plan', 'step');
  await expect(area).toHaveText('mine');
});

test('closes when another tab archives the card, and shows the comment not sent', async ({ page, context }) => {
  await openCard(page);
  await part(page, 'Comments').getByRole('textbox').fill('precious words');
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, 'one').focus();
  await other.keyboard.press('Delete');
  await answer(other, 'Archive');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('precious words');
});

test('archives from the panel, with Undo', async ({ page }) => {
  await openCard(page);
  const archive = panel(page).getByRole('button', { name: 'Archive' });
  await archive.click();
  await answer(page, 'Cancel');
  await expect(archive).toBeFocused();
  await expect(card(page, 'one')).toHaveCount(1);
  await archive.click();
  await answer(page, 'Archive');
  await expect(panel(page)).toHaveCount(0);
  await expect(card(page, 'one')).toHaveCount(0);
  await undoInMessage(page).click();
  await expectCards(page, 'To do', 'one');
});

test('dragging a card, or its buttons, does not open it', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').dragTo(column(page, 'Doing'));
  await expectCards(page, 'Doing', 'one');
  await card(page, 'one').hover();
  await card(page, 'one').getByRole('button', { name: 'Edit title: one' }).click();
  await page.locator('.card textarea').click();
  await expect(panel(page)).toHaveCount(0);
});

test('is accessible, and fits a narrow window', async ({ page }) => {
  await openCard(page);
  await addChecklist(page, 'n'.repeat(80), 'step');
  await part(page, 'Assigned to').getByRole('button', { name: 'Edit' }).click();
  await page.keyboard.type('w'.repeat(80));
  await page.keyboard.press('Enter');
  await part(page, 'Description').getByRole('button', { name: 'Add a description…' }).click();
  await paste(page, `# Title\n\n> quote\n\n1. one\n\n\`\`\`\n${'c'.repeat(200)}\n\`\`\`\n\n|${'a|'.repeat(60)}\n|${'-|'.repeat(60)}\n|${'t'.repeat(90)}|x|\n\nhttps://a.it/${'u'.repeat(200)}`);
  await part(page, 'Labels').getByRole('button', { name: 'Edit labels' }).click();
  await page.keyboard.type('Bug');
  await page.keyboard.press('Enter');
  await chooser(page).setInputFiles({ name: `${'long'.repeat(25)}.png`, mimeType: 'image/png', buffer: PNG });
  await part(page, 'Comments').getByRole('textbox').fill('x'.repeat(300));
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(part(page, 'Comments').getByRole('listitem')).toHaveCount(1);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
  }
  await panel(page).getByRole('button', { name: 'Edit description' }).or(part(page, 'Description').getByRole('button', { name: 'Edit' })).click();
  expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
  await page.keyboard.press('Tab');
  const middle = await panel(page).evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return [Math.abs(left + right - innerWidth), Math.abs(top + bottom - innerHeight)];
  });
  expect(Math.max(...middle)).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 700 });
  expect(await panel(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('the button of the column always tells whether its menu is open', async ({ page }) => {
  await openCard(page);
  const choice = panel(page).getByRole('button', { name: /^Column/ });
  await choice.click();
  await choice.click();
  const menu = page.getByRole('menu');
  await expect(choice).toHaveAttribute('aria-expanded', String(await menu.count() > 0));
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(choice).toHaveAttribute('aria-expanded', 'false');
});
