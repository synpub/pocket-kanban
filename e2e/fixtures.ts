import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

export interface Target { target: 'web' | 'extension' }
interface Fixtures { context: BrowserContext; address: string; page: Page }

const DIST = fileURLToPath(new URL('../dist/chrome-mv3', import.meta.url));

/** The ID Chrome gave to the extension: there is no service worker to read it from. */
async function extensionId(context: BrowserContext): Promise<string> {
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
  context: async ({ target }, use) => {
    const args = target === 'extension' ? [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`] : [];
    const context = await chromium.launchPersistentContext('', { channel: 'chromium', args, viewport: { width: 1280, height: 800 } });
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
