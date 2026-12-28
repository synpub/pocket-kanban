import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createTestHarness } from 'wrangler';

const OPERATOR = 'the-key-of-the-operator';
export const PASSWORD = 'plum-Tractor-42';

/** A server in Cloudflare's local runtime, with the web app that it gives to its people. */
export interface Server {
  readonly origin: string;
  /** The link shown at the end of the installation. */
  setupLink(): Promise<string>;
}

/** Somebody with their own browser. */
export interface Someone {
  readonly page: Page;
  readonly context: BrowserContext;
}

interface Fixtures {
  server: Server;
  /** A browser that nobody has used yet. */
  newBrowser: (language?: string) => Promise<Someone>;
  /** The first admin, Anna, who has just set up the server. */
  anna: Someone;
}

/** What the browser writes by itself when an answer is a refusal, or there is no connection. */
const EXPECTED = /Failed to load resource|net::ERR_INTERNET_DISCONNECTED|WebSocket connection to/;

export function watch(page: Page, errors: string[]): void {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !EXPECTED.test(message.text())) errors.push(message.text()); });
}

export const test = base.extend<Fixtures, { harness: ReturnType<typeof createTestHarness> }>({
  harness: [async ({}, use) => {
    const harness = createTestHarness({
      root: fileURLToPath(new URL('../../server', import.meta.url)),
      workers: [{ configPath: './wrangler.jsonc', secrets: { OPERATOR_KEY: OPERATOR } }],
    });
    await harness.listen();
    await use(harness);
    await harness.close();
  }, { scope: 'worker', timeout: 60_000 }],
  server: async ({ harness }, use) => {
    await harness.reset();
    const { port } = (await harness.listen()).url;
    const origin = `http://localhost:${port}`;
    await use({
      origin,
      setupLink: async () => {
        const response = await fetch(`${origin}/api/operator/setup-token`, { method: 'POST', headers: { origin, authorization: `Bearer ${OPERATOR}` } });
        return `${origin}/setup#${(await response.json() as { data: { token: string } }).data.token}`;
      },
    });
  },
  newBrowser: async ({ browser }, use) => {
    const errors: string[] = [];
    const contexts: BrowserContext[] = [];
    await use(async (locale = 'en-US') => {
      const context = await (browser as Browser).newContext({ locale, viewport: { width: 1280, height: 800 } });
      contexts.push(context);
      context.on('page', (page) => watch(page, errors));
      return { context, page: await context.newPage() };
    });
    await Promise.all(contexts.map((context) => context.close()));
    expect(errors, 'errors in the pages').toEqual([]);
  },
  anna: async ({ server, newBrowser }, use) => {
    const anna = await newBrowser();
    await setUp(anna.page, await server.setupLink());
    await use(anna);
  },
});
export { expect };

export const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

export async function fillPerson(page: Page, firstName: string, lastName: string): Promise<void> {
  await field(page, 'First name').fill(firstName);
  await field(page, 'Last name').fill(lastName);
  await field(page, 'Nickname').fill(firstName.toLowerCase());
  await field(page, 'Password').fill(PASSWORD);
}

/** Whoever has just joined sees first the page about the extension. */
export async function toBoards(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'The browser extension' })).toBeVisible();
  await page.getByRole('button', { name: 'Go to the boards' }).click();
}

export async function setUp(page: Page, link: string): Promise<void> {
  await page.goto(link);
  await fillPerson(page, 'Anna', 'Rossi');
  await field(page, 'Name of the organization').fill('Acme');
  await page.getByRole('button', { name: 'Start' }).click();
  await toBoards(page);
  await expect(page.getByRole('heading', { name: 'Your first shared board' })).toBeVisible();
}

export async function signIn(page: Page, nickname: string, password = PASSWORD): Promise<void> {
  await field(page, 'Nickname').fill(nickname);
  await field(page, 'Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function openPerson(page: Page, item: string): Promise<void> {
  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** From the administration. Returns the link. */
export async function invite(page: Page, firstName: string, lastName: string, rights: Readonly<Record<string, string>> = {}): Promise<string> {
  await openPerson(page, 'Administration…');
  await page.getByRole('tab', { name: 'People' }).click();
  await field(page, 'First name').fill(firstName);
  await field(page, 'Last name').fill(lastName);
  for (const [board, right] of Object.entries(rights)) await page.getByRole('combobox', { name: board, exact: true }).selectOption({ label: right });
  await page.getByRole('button', { name: 'Create the link' }).click();
  const link = await page.getByRole('textbox', { name: `The link for ${firstName} ${lastName}` }).inputValue();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  return link;
}

export async function join(page: Page, link: string, firstName: string, lastName: string): Promise<void> {
  await page.goto(link);
  await fillPerson(page, firstName, lastName);
  await page.getByRole('button', { name: 'Join' }).click();
  await toBoards(page);
}

/** Another person who has joined, with their browser. */
export async function luca({ page }: Someone, newBrowser: Fixtures['newBrowser'], rights: Readonly<Record<string, string>> = {}): Promise<Someone> {
  const link = await invite(page, 'Luca', 'Bianchi', rights);
  const someone = await newBrowser();
  await join(someone.page, link, 'Luca', 'Bianchi');
  await expect(someone.page.getByRole('button', { name: 'Your account' })).toBeVisible();
  return someone;
}

export const status = (page: Page, name: string) => page.getByRole('banner').getByRole('button', { name, exact: true });

/** From the administration. */
export async function giveRights(page: Page, board: string, person: string, right: string): Promise<void> {
  await openPerson(page, 'Administration…');
  await page.getByRole('tab', { name: 'Boards' }).click();
  await page.locator('summary').filter({ hasText: board }).click();
  await page.getByRole('combobox', { name: `What ${person} can do on “${board}”` }).selectOption({ label: right });
  await expect(page.getByRole('combobox', { name: `What ${person} can do on “${board}”` })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
}

export async function manage(page: Page, person: string, item: string): Promise<void> {
  await openPerson(page, 'Administration…');
  await page.getByRole('tab', { name: 'People' }).click();
  await page.getByRole('button', { name: `Manage ${person}` }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

export async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
  }
}
/** Nothing is cut, even in a narrow window. */
export async function expectToFit(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.entry-box, .entry-box *, .settings, .settings *')]
    .filter((one) => one.clientWidth && !one.matches('input, svg, svg *, progress, .visually-hidden') && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== 'inline')
    .map((one) => `${one.className} ${one.textContent}`))).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
}
