import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

export interface Target {
  target: 'web' | 'extension';
  /** The language of Chrome. */
  language: string;
}
interface Fixtures { context: BrowserContext; address: string; page: Page }

export const DIST = fileURLToPath(new URL('../dist/chrome-mv3', import.meta.url));

/** The ID Chrome gave to the extension. */
export async function extensionId(context: BrowserContext): Promise<string> {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  const id = await page.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { developerPrivate: { getExtensionsInfo(): Promise<{ id: string; name: string }[]> } } }).chrome;
    return (await api.developerPrivate.getExtensionsInfo()).find(({ name }) => name.includes('Kanban'))?.id;
  });
  await page.close();
  if (!id) throw new Error('The extension is not loaded: run "npm run build" first');
  return id;
}

export const test = base.extend<Fixtures & Target>({
  target: ['web', { option: true }],
  language: ['en-US', { option: true }],
  context: async ({ target, language }, use) => {
    const args = target === 'extension' ? [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`] : [];
    const context = await chromium.launchPersistentContext('', { channel: 'chromium', locale: language, args, viewport: { width: 1280, height: 800 } });
    await use(context);
    await context.close();
  },
  address: async ({ target, context }, use) => {
    await use(target === 'web' ? 'http://localhost:5199/' : `chrome-extension://${await extensionId(context)}/board.html`);
  },
  page: async ({ context, address }, use) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(address);
    await use(page);
    expect(errors, 'errors in the page').toEqual([]);
  },
});
export { expect };

export async function createBoard(page: Page, name = 'Work'): Promise<void> {
  await page.getByRole('button', { name: 'Create a board' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}

export const column = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true });
export const card = (page: Page, title: string): Locator => page.locator('.card').filter({ has: page.getByText(title, { exact: true }) });

export async function addCards(page: Page, col: string, ...titles: string[]): Promise<void> {
  await column(page, col).getByRole('button', { name: 'Add a card' }).click();
  for (const title of titles) {
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Escape');
  await expect(card(page, titles.at(-1)!)).toBeVisible();
}

export const expectCards = (page: Page, col: string, ...titles: string[]): Promise<void> =>
  expect(column(page, col).locator('.card-title')).toHaveText(titles);
export const expectColumns = (page: Page, ...names: string[]): Promise<void> => expect(page.locator('.column-name')).toHaveText(names);

export async function chooseInMenu(page: Page, button: string, item: string): Promise<void> {
  await page.getByRole('button', { name: button }).click();
  await page.getByRole('menu').getByText(item, { exact: true }).click();
}

export const panel = (page: Page): Locator => page.locator('dialog.panel');
export const part = (page: Page, name: string): Locator => panel(page).getByRole('region', { name, exact: true });

/** A board with one card, open. */
export async function openCard(page: Page, title = 'one'): Promise<void> {
  await createBoard(page);
  await addCards(page, 'To do', title);
  await card(page, title).click();
  await expect(panel(page)).toBeVisible();
}

/** Closes the card and opens it again from what was saved. */
export async function reopen(page: Page, title = 'one'): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await page.reload();
  await card(page, title).click();
}

export async function addChecklist(page: Page, name: string, ...items: readonly string[]): Promise<void> {
  await part(page, 'Checklists').getByRole('button', { name: 'Add a checklist' }).click();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(part(page, name).getByRole('textbox', { name: 'Add an item' })).toBeFocused();
  for (const item of items) {
    await page.keyboard.type(item);
    await page.keyboard.press('Enter');
  }
  await expectChecks(page, name, items.join(' '));
}
export const expectChecks = (page: Page, name: string, texts: string) => expect.poll(() => part(page, name).getByRole('textbox', { name: 'Item', exact: true })
  .evaluateAll((areas) => areas.map((area) => (area as HTMLTextAreaElement).value).join(' '))).toBe(texts);

/** Answers the question of a dialog. */
export const answer = (page: Page, button: string): Promise<void> => page.locator('.modal').getByRole('button', { name: button, exact: true }).click();

/** Pastes as if it came from another program. */
export const paste = (page: Page, text: string, html = '') => page.evaluate(([plain, rich]) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', plain!);
  if (rich) clipboardData.setData('text/html', rich);
  document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, [text, html]);

/** Archives from the menu of the column. */
export async function archiveColumn(page: Page, name: string): Promise<void> {
  await chooseInMenu(page, `Column menu: ${name}`, 'Archive column');
  await answer(page, 'Archive');
}

/** The button of the message, not the one at the top. */
export const undoInMessage = (page: Page): Locator => page.getByRole('region', { name: 'Messages' }).getByRole('button', { name: 'Undo' });

/** Goes back month by month in the calendar of the open card. */
export async function chooseDay(page: Page, day: string): Promise<void> {
  await part(page, 'Due date').locator('.due-button').click();
  const [year, month] = day.split('-').map(Number) as [number, number];
  // The page may have a clock of its own.
  const now = new Date(await page.evaluate(() => Date.now()));
  const months = (year - now.getFullYear()) * 12 + month - 1 - now.getMonth();
  for (let n = 0; n < Math.floor(Math.abs(months) / 12); n += 1) await page.getByRole('button', { name: months < 0 ? 'Previous year' : 'Next year' }).click();
  for (let n = 0; n < Math.abs(months) % 12; n += 1) await page.getByRole('button', { name: months < 0 ? 'Previous month' : 'Next month' }).click();
  await page.locator('.day:not(.other)').getByText(String(Number(day.slice(8))), { exact: true }).click();
}
