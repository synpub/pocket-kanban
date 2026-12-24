import type { Locator, Page } from '@playwright/test';
import { card, expect, openCard, panel, part, paste, reopen, test } from './fixtures';

const editor = (page: Page): Locator => part(page, 'Description').getByRole('textbox', { name: 'Description', exact: true });
const button = (page: Page, name: string): Locator => part(page, 'Description').getByRole('button', { name, exact: true });
const shown = (page: Page): Locator => part(page, 'Description').locator('.written:not([role])');

async function open(page: Page): Promise<void> {
  await openCard(page);
  await button(page, 'Add a description…').click();
  await expect(editor(page)).toBeFocused();
}

/** What was saved, read from the database, apart from when the board was opened. */
const saved = (page: Page): Promise<string> => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('pocket-kanban');
  request.onerror = () => reject(request.error!);
  request.onsuccess = () => {
    const db = request.result;
    const all = [...db.objectStoreNames].map((name) => new Promise<string>((done) => {
      const read = db.transaction(name).objectStore(name).getAll();
      read.onsuccess = () => done(JSON.stringify(read.result));
    }));
    void Promise.all(all).then((texts) => { db.close(); resolve(texts.join('\n').replace(/"openedAt":\d+/g, '')); });
  };
}));

test('formats while typing, with the buttons', async ({ page }) => {
  await open(page);
  await button(page, 'Heading').click();
  await page.keyboard.type('Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Some ');
  await button(page, 'Bold').click();
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('strong');
  await button(page, 'Bold').click();
  await page.keyboard.type(' words * and _signs_');
  await page.keyboard.press('Enter');
  await button(page, 'Bulleted list').click();
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('inside');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('two');
  await expect(editor(page).locator('strong')).toHaveText('strong');
  await expect(editor(page).locator('ul ul li')).toHaveText('inside');
  await reopen(page);
  await expect(shown(page).getByRole('heading')).toHaveText('Plan');
  await expect(shown(page).locator('p').first()).toHaveText('Some strong words * and _signs_');
  await expect(shown(page).locator('p strong')).toHaveText('strong');
  await expect(shown(page).locator('ul > li')).toHaveCount(3);
  await expect(shown(page).locator('ul ul li')).toHaveText('inside');
});

test('formats from the keyboard, and undoes it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+i');
  await page.keyboard.type('slow');
  await page.keyboard.press('ControlOrMeta+i');
  await page.keyboard.type(' and [notes](https://a.it/) and **bold** and `code`');
  await expect(editor(page).locator('.address')).toHaveText('notes');
  await expect(editor(page).locator('em')).toHaveText('slow');
  await expect(editor(page).locator('strong')).toHaveText('bold');
  await expect(editor(page).locator('code')).toHaveText('code');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor(page).locator('code')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(editor(page).locator('code')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.type('let a;');
  await expect(editor(page).locator('pre')).toHaveText('let a;');
  for (const key of ['Enter', 'Enter']) await page.keyboard.press(key);
  await page.keyboard.type('after');
  await expect(editor(page).locator('pre')).toHaveText('let a;');
  await expect(editor(page).locator('p').last()).toHaveText('after');
  // The buttons are reached with one Tab, then with the arrows.
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, 'Bold')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(button(page, 'Link')).toBeFocused();
  await expect(editor(page)).toBeVisible();
});

test('turns lists and quotes on, off, and into each other', async ({ page }) => {
  await open(page);
  await page.keyboard.type('- one');
  await button(page, 'Numbered list').click();
  await expect(editor(page).locator('ol li')).toHaveText('one');
  await button(page, 'Numbered list').click();
  await expect(editor(page).locator('ol, ul')).toHaveCount(0);
  await button(page, 'Quote').click();
  await expect(editor(page).locator('blockquote')).toHaveText('one');
  await button(page, 'Quote').click();
  await expect(editor(page).locator('blockquote')).toHaveCount(0);
  await button(page, 'Code block').click();
  await expect(button(page, 'Bold')).toHaveAttribute('aria-disabled', 'true');
  await button(page, 'Code block').click();
  await expect(editor(page).locator('p')).toHaveText('one');
});

test('adds, changes and removes links, only to the web', async ({ page }) => {
  await open(page);
  await page.keyboard.type('see notes');
  await page.keyboard.press('ControlOrMeta+Shift+ArrowLeft');
  await editor(page).selectText();
  await page.keyboard.press('ControlOrMeta+k');
  const address = part(page, 'Description').getByRole('textbox', { name: 'Address of the link' });
  await expect(address).toBeFocused();
  await address.fill('javascript:alert(1)');
  await page.keyboard.press('Enter');
  await expect(address).toBeVisible();
  // Esc closes only the form.
  await page.keyboard.press('Escape');
  await expect(address).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+k');
  await address.fill('example.com/a');
  await page.keyboard.press('Enter');
  await expect(editor(page).locator('.address')).toHaveAttribute('title', 'https://example.com/a');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(address).toHaveValue('https://example.com/a');
  await address.fill('https://example.com/b');
  await page.keyboard.press('Enter');
  await reopen(page);
  await expect(shown(page).getByRole('link', { name: 'see notes' })).toHaveAttribute('href', 'https://example.com/b');
  await button(page, 'Edit').click();
  await page.keyboard.press('ControlOrMeta+k');
  await part(page, 'Description').getByRole('button', { name: 'Remove' }).click();
  await reopen(page);
  await expect(shown(page)).toHaveText('see notes');
  await expect(shown(page).getByRole('link')).toHaveCount(0);
});

test('takes the formats of what is pasted, and nothing else', async ({ page }) => {
  await open(page);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await paste(page, 'x', '<h1 style="color:red">Title</h1><style>p { color: red }</style><p onclick="a()"><b style="font-weight:normal">not bold</b> <span style="font-weight:700;font-style:italic">both</span> Some <b>bold</b> <a href="https://a.it/">link</a> <a href="javascript:alert(1)">bad</a><img src="https://a.it/i.png" onerror="alert(1)"></p><script>document.title = "x"</script><table><tr><td>cell</td></tr></table>');
  await expect(editor(page).locator('strong')).toHaveText(['both', 'bold']);
  await expect(editor(page).locator('em')).toHaveText('both');
  await reopen(page);
  await expect(shown(page).getByRole('heading')).toHaveText('Title');
  await expect(shown(page).getByRole('link')).toHaveText('link');
  await expect(shown(page).locator('img, script, [style], [onclick]')).toHaveCount(0);
  await expect(shown(page)).toContainText('cell');
  expect(requests.filter((url) => url.includes('a.it'))).toEqual([]);
});

test('keeps what has no button, and does not save what was not changed', async ({ page }) => {
  const text = '* a\n* b\n\n|x|y|\n|-|-|\n|1|2|\n\n![cat](https://a.it/cat.png)';
  await open(page);
  await paste(page, text);
  await expect(editor(page).locator('.table-source')).toBeVisible();
  await reopen(page);
  await expect(shown(page).getByRole('cell')).toHaveText(['1', '2']);
  await expect(shown(page).getByRole('link', { name: 'cat' })).toHaveAttribute('href', 'https://a.it/cat.png');
  const before = await saved(page);
  await button(page, 'Edit').click();
  await page.keyboard.press('ArrowLeft');
  await reopen(page);
  expect(await saved(page)).toBe(before);
  await button(page, 'Edit').click();
  await page.keyboard.type(' and more');
  await reopen(page);
  await expect(shown(page).getByRole('cell')).toHaveText(['1', '2']);
  await expect(shown(page)).toContainText('cat and more');
});

test('says when a text is too long, and never cuts it', async ({ page }) => {
  await open(page);
  await paste(page, 'word '.repeat(1990).trim());
  const long = await editor(page).innerText();
  await paste(page, 'too much '.repeat(100));
  await expect(page.locator('.toast')).toContainText('at most 10,000 characters');
  expect(await editor(page).innerText()).toBe(long);
  await page.keyboard.press('Backspace');
  await page.keyboard.type('!');
  await reopen(page);
  await expect(shown(page)).toContainText('wor!');
});

test('loses nothing when a text is cut and pasted, or pasted into a line', async ({ page }) => {
  await open(page);
  await paste(page, '# Title\n\nsee [bank](https://a.it/) and ![cat](https://a.it/c.png)\n\n```js\nlet a;\n```');
  await page.keyboard.press('ControlOrMeta+a');
  await editor(page).evaluate((element) => {
    const data = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('cut', { clipboardData: data, bubbles: true, cancelable: true }));
    if (element.textContent) throw new Error('not cut');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await reopen(page);
  await expect(shown(page).locator('h3')).toHaveText('Title');
  await expect(shown(page).getByRole('link', { name: 'bank' })).toHaveAttribute('href', 'https://a.it/');
  await expect(shown(page).getByRole('link', { name: 'cat' })).toHaveAttribute('href', 'https://a.it/c.png');
  await button(page, 'Edit').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('hello');
  for (const text of [' world', ' ']) await paste(page, text);
  await page.keyboard.type('!');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await paste(page, '```\n  code\n```');
  await reopen(page);
  await expect(shown(page).locator('p').first()).toHaveText('hello world');
  await expect(shown(page).locator('pre')).toHaveText('  code');
  await expect(shown(page).locator('p').last()).toHaveText('!');
});

test('leaves the cursor in its place when another tab changes the text', async ({ page, context }) => {
  await open(page);
  await page.keyboard.type('line one');
  await reopen(page);
  await button(page, 'Edit').click();
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, 'one').click();
  await button(other, 'Edit').click();
  await other.keyboard.type(' and two');
  await other.keyboard.press('Escape');
  await expect(panel(other)).toHaveCount(0);
  await expect(editor(page)).toHaveText('line one and two');
  await page.keyboard.type('+');
  await expect(editor(page)).toHaveText('line one+ and two');
});

test('makes a link with no text selected, and does not send the comment from its form', async ({ page }) => {
  await open(page);
  await page.keyboard.type('go ');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('https://a.it/really.');
  await page.keyboard.press('Enter');
  await reopen(page);
  await expect(shown(page).getByRole('link')).toHaveAttribute('href', 'https://a.it/really.');
  const comments = part(page, 'Comments');
  await comments.getByRole('textbox', { name: 'Write a comment' }).click();
  await page.keyboard.type('see this');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('a.it');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(comments.getByRole('listitem')).toHaveCount(0);
});
