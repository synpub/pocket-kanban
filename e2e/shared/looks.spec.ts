import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addCards, createBoard } from '../fixtures';
import { expect, invite, luca, openPerson, status, test } from './fixtures';
import { de } from '../../src/i18n/de';
import { es } from '../../src/i18n/es';
import { fr } from '../../src/i18n/fr';
import { it } from '../../src/i18n/it';

async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
  }
}
/** Nothing is cut, even in a narrow window. */
async function expectToFit(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.entry-box, .entry-box *, .settings, .settings *')]
    .filter((one) => one.clientWidth && !one.matches('input, svg, svg *, progress, .visually-hidden') && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== 'inline')
    .map((one) => `${one.className} ${one.textContent}`))).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('every page is accessible, and fits in a narrow window', async ({ server, anna, newBrowser }) => {
  test.slow();
  const { page } = anna;
  await expectAccessible(page);
  await createBoard(page, 'Work');
  await addCards(page, 'To do', 'one');
  await expect(status(page, 'Up to date')).toBeVisible();
  const reader = await luca(anna, newBrowser, { Work: 'Can read' });
  await expectAccessible(reader.page);
  await openPerson(reader.page, 'Your profile…');
  await expect(reader.page.getByText('This browser')).toBeVisible();
  await expectAccessible(reader.page);
  await expectToFit(reader.page);
  const link = await invite(page, 'Marta', 'Neri');
  await openPerson(page, 'Administration…');
  for (const tab of ['Organization', 'People', 'Boards', 'Space']) {
    await page.getByRole('tab', { name: tab }).click();
    await expect(page.getByRole('tabpanel')).not.toBeEmpty();
    if (tab === 'Boards') await page.locator('summary').first().click();
    await expectAccessible(page);
    await expectToFit(page);
  }
  const guest = await newBrowser();
  for (const path of [server.origin, link, `${server.origin}/reset#wrong`, await server.setupLink()]) {
    await guest.page.goto(path);
    await expect(guest.page.getByRole('heading', { level: 1 })).not.toHaveText('Loading…');
    await expectAccessible(guest.page);
    await expectToFit(guest.page);
  }
});

test('the tabs of the administration work from the keyboard', async ({ anna: { page } }) => {
  await openPerson(page, 'Administration…');
  await page.getByRole('tab', { name: 'Organization' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'People' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'People' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Space' })).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'Space' })).toContainText('The whole server');
});

for (const [locale, words] of Object.entries({ it, de, fr, es })) {
  test(`speaks the language of the browser: ${locale}`, async ({ server, anna, newBrowser }) => {
    const link = await invite(anna.page, 'Luca', 'Bianchi');
    const { page } = await newBrowser(locale);
    await page.goto(server.origin);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(words.org.entry.signIn);
    await expectToFit(page);
    await page.goto(link);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(words.org.entry.join('Acme'));
    await expectToFit(page);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
  });
}
