import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addCards, card, createBoard, expect, test } from './fixtures';
import { de } from '../src/i18n/de';
import { es } from '../src/i18n/es';
import { fr } from '../src/i18n/fr';
import { it } from '../src/i18n/it';

const help = (page: Page) => page.getByRole('dialog', { name: 'Help' });
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

test('explains itself, before there is a board too', async ({ page }) => {
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await expect(help(page).getByText('A board has columns')).toBeVisible();
  await expect(help(page).getByText('there is no other copy')).toBeHidden();
  await help(page).getByRole('heading', { name: 'Your data, and a copy of it' }).click();
  await expect(help(page).getByText('there is no other copy')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help(page)).toHaveCount(0);
});

test('opens with ?, and not while writing', async ({ page }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  await card(page, 'one').focus();
  await page.keyboard.press('F2');
  await page.keyboard.press('End');
  await page.keyboard.type('?');
  await expect(help(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await card(page, 'one?').focus();
  await page.keyboard.type('?');
  await expect(help(page)).toBeVisible();
  await page.keyboard.type('?');
  await expect(help(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(card(page, 'one?')).toBeFocused();
});

test('lists the shortcuts, and links to the outside safely', async ({ page }) => {
  await page.keyboard.type('?');
  await help(page).getByRole('heading', { name: 'Keyboard shortcuts' }).click();
  await expect(help(page).getByText('Edit the title of the card')).toBeVisible();
  await help(page).getByRole('heading', { name: 'Questions and problems' }).click();
  for (const [name, href] of [['Ask a question', 'https://github.com/synpub/pocket-kanban/issues'], ['Privacy policy', 'https://github.com/synpub/pocket-kanban/blob/main/PRIVACY.md']] as const) {
    const link = help(page).getByRole('link', { name });
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('rel', 'noreferrer');
    await expect(link).toHaveAttribute('target', '_blank');
  }
});

test('says its version', async ({ page, target }) => {
  test.skip(target === 'web', 'a page has no version');
  await page.keyboard.type('?');
  await expect(help(page).getByText(`Version ${version}`)).toBeVisible();
});

for (const [tag, t] of [['en-US', null], ['it-IT', it], ['de-DE', de], ['fr-FR', fr], ['es-ES', es]] as const) {
  test.describe(tag, () => {
    test.use({ language: tag });
    test('is accessible and fits a narrow window, all open', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 640 });
      await page.keyboard.type('?');
      const dialog = page.getByRole('dialog', { name: t?.page.help ?? 'Help' });
      await expect(dialog).toBeVisible();
      await dialog.locator('details').evaluateAll((all) => { for (const one of all) (one as HTMLDetailsElement).open = true; });
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme });
        expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
      }
      expect(await dialog.evaluate((box) => [...box.querySelectorAll<HTMLElement>('.help, details, p, dl')].filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => one.textContent))).toEqual([]);
    });
  });
}
