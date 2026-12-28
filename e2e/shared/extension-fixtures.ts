import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { DIST, extensionId } from '../fixtures';
import { expect, field, openPerson, test as base, watch, type Someone } from './fixtures';

/** The extension, as somebody has it in their own Chrome. */
export interface Extension {
  readonly context: BrowserContext;
  readonly origin: string;
  /** One of its pages. */
  open(path: string): Promise<Page>;
}

interface Fixtures { extension: Extension }

/** Nobody can click in the question of Chrome during a test: here the access to this computer has already been given. */
function allowed(): string {
  const folder = mkdtempSync(join(tmpdir(), 'pocket-kanban-extension-'));
  cpSync(DIST, folder, { recursive: true });
  const path = join(folder, 'manifest.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')) as object, host_permissions: ['http://localhost/*'] }));
  return folder;
}

export const test = base.extend<Fixtures>({
  extension: async ({}, use) => {
    const folder = allowed();
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium', locale: 'en-US', args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`], viewport: { width: 1280, height: 800 },
    });
    const errors: string[] = [];
    context.on('page', (page) => watch(page, errors));
    const origin = `chrome-extension://${await extensionId(context)}`;
    await use({
      context, origin,
      open: async (path) => {
        const page = await context.newPage();
        await page.goto(origin + path);
        return page;
      },
    });
    await context.close();
    rmSync(folder, { recursive: true });
    expect(errors, 'errors in the pages').toEqual([]);
  },
});

/** From the web app. */
export async function newCode({ page }: Pick<Someone, 'page'>): Promise<string> {
  await openPerson(page, 'Browser extension…');
  await page.getByRole('button', { name: 'Create a code' }).click();
  const code = await page.getByRole('textbox', { name: 'Connection code' }).inputValue();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  return code;
}

export async function paste(page: Page, code: string): Promise<void> {
  await field(page, 'Connection code').fill(code);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}

/** A page with the shared boards of that person. */
export async function connected(extension: Extension, someone: Pick<Someone, 'page'>): Promise<Page> {
  const code = await newCode(someone);
  const page = await extension.open('/shared.html?connect');
  await paste(page, code);
  await expect(page.getByRole('button', { name: 'Your account' })).toBeVisible();
  return page;
}
