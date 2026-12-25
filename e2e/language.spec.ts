import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { de } from '../src/i18n/de';
import { en, type Words } from '../src/i18n/en';
import { es } from '../src/i18n/es';
import { fr } from '../src/i18n/fr';
import { it } from '../src/i18n/it';
import { addCards, card, createBoard, expect, expectColumns, panel, test } from './fixtures';

const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Nothing goes out of its box to the side. */
const cut = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, h1, h2, label, .field, dialog')]
  .filter((box) => box.offsetParent && box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).display !== 'inline' && getComputedStyle(box).textOverflow !== 'ellipsis').map((box) => box.outerHTML.slice(0, 160)));

async function firstBoard(page: Page, t: Words): Promise<void> {
  await button(page, t.page.createBoard).click();
  await page.getByRole('textbox', { name: t.boards.name, exact: true }).fill('Work');
  await page.getByRole('dialog').getByRole('button', { name: t.boards.create, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Work');
}

for (const [language, tag, t] of [['it', 'it-IT', it], ['de', 'de-DE', de], ['fr', 'fr-FR', fr], ['es', 'es-MX', es]] as const) {
  test.describe(language, () => {
    test.use({ language: tag });

    test(`speaks ${language} from the first time, if Chrome does`, async ({ page }) => {
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.getByRole('heading', { name: t.page.welcome })).toBeVisible();
      await firstBoard(page, t);
      const { toDo, doing, done } = t.column.initial;
      await expectColumns(page, toDo, doing, done);
      await page.getByRole('region', { name: toDo, exact: true }).getByRole('button', { name: t.column.addCard }).click();
      await page.keyboard.type('one');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Escape');
      await expect(card(page, 'one')).toBeVisible();
      await page.setViewportSize({ width: 700, height: 700 });
      const everywhere: (() => Promise<void>)[] = [
        () => button(page, t.filter.button).first().click(),
        ...[t.page.history, t.page.archive, t.page.settings].map((name) => () => button(page, name).click()),
        () => card(page, 'one').click(),
      ];
      for (const open of everywhere) {
        await open();
        await page.waitForFunction(() => !document.getAnimations().length);
        expect(await cut(page)).toEqual([]);
        expect(await violations(page)).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open]')).toHaveCount(0);
      }
    });

    test(`the popup speaks ${language}`, async ({ page, target, address }) => {
      test.skip(target === 'web', 'the popup is only in the extension');
      await firstBoard(page, t);
      await page.setViewportSize({ width: 360, height: 480 });
      await page.goto(address.replace('board.html', 'popup.html'));
      await expect(button(page, t.popup.add)).toBeVisible();
      await expect(page).toHaveTitle(t.popup.page);
      expect(await cut(page)).toEqual([]);
      expect(await violations(page)).toEqual([]);
    });
  });
}

test('Chrome has its own texts about the extension in every language', ({ target }) => {
  test.skip(target === 'web', 'only for the extension');
  const read = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../dist/chrome-mv3/${name}`, import.meta.url)), 'utf8'));
  expect(read('manifest.json')).toMatchObject({ default_locale: 'en', description: '__MSG_description__', action: { default_title: '__MSG_addCard__' } });
  for (const [language, { chrome }] of Object.entries({ en, it, de, fr, es })) {
    expect(read(`_locales/${language}/messages.json`)).toEqual({ description: { message: chrome.description }, addCard: { message: chrome.addCard } });
    // The most that Chrome accepts.
    expect(chrome.description.length).toBeLessThanOrEqual(132);
  }
});

test.describe('another language', () => {
  test.use({ language: 'pt-BR' });
  test('is English, with the dates of the United States', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: en.page.welcome })).toBeVisible();
    await createBoard(page);
    await button(page, 'Settings').click();
    await expect(page.getByRole('combobox', { name: 'Format' }).locator('option').first()).toHaveText(/^As the language: [A-Z][a-z]{2} \d+, \d{4}$/);
  });
});

test('the language chosen in the settings is the one of every tab, and loses nothing', async ({ page, context, address }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  const other = await context.newPage();
  await other.goto(address);
  await card(other, 'one').click();
  const comment = panel(other).getByRole('textbox', { name: en.comments.write });
  await comment.click();
  await other.keyboard.type('half a thought');
  await panel(other).getByRole('textbox', { name: 'Title', exact: true }).fill('renamed');

  await button(page, 'Settings').click();
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch');
  await expect(page.getByRole('dialog', { name: de.page.settings })).toBeVisible();
  await expect(page.getByRole('combobox', { name: de.settings.language })).toBeFocused();
  await expect(page.getByRole('combobox', { name: de.settings.language }).locator('option').first()).toHaveText('Wie Chrome: English');
  await page.keyboard.press('Escape');

  await expect(button(other, de.page.settings)).toBeVisible();
  // What the user wrote stays as it is: also the names given to the columns when the board was made.
  await expectColumns(other, 'To do', 'Doing', 'Done');
  await expect(card(page, 'renamed')).toBeVisible();
  await card(other, 'renamed').click();
  await expect(panel(other).getByRole('textbox', { name: de.comments.write })).toHaveText('half a thought');
  await other.keyboard.press('Escape');

  await button(page, de.page.settings).click();
  await page.getByRole('combobox', { name: de.settings.language }).selectOption('chrome');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});

const chooseGerman = async (page: Page): Promise<void> => {
  await button(page, 'Settings').click();
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch');
  await expect(page.getByRole('dialog', { name: de.page.settings })).toBeVisible();
  await page.keyboard.press('Escape');
};

test('what is being typed on the board is still there in the new language', async ({ page, context, address }) => {
  await createBoard(page);
  const other = await context.newPage();
  await other.goto(address);
  for (const tab of [page, other]) {
    await tab.getByRole('region', { name: 'Doing', exact: true }).getByRole('button', { name: 'Add a card' }).click();
    await tab.keyboard.type('half a card');
    await button(tab, 'Add a column').click();
    await tab.keyboard.type('half a column');
  }
  await chooseGerman(page);
  for (const tab of [page, other]) {
    await expect(tab.getByRole('region', { name: 'Doing', exact: true }).getByRole('textbox', { name: de.card.title })).toHaveValue('half a card');
    await expect(tab.getByRole('textbox', { name: de.column.name })).toHaveValue('half a column');
    await expect(tab.getByText(de.said.noColumn)).toHaveCount(0);
  }
  await other.getByRole('textbox', { name: de.column.name }).press('Enter');
  await expectColumns(page, 'To do', 'Doing', 'Done', 'half a column');
});

test('a tab where something would be lost changes language when it is done', async ({ page, context, address }) => {
  await createBoard(page);
  await addCards(page, 'To do', 'one');
  const [renaming, choosing] = [await context.newPage(), await context.newPage()];
  await renaming.goto(address);
  await button(renaming, 'Work').click();
  await renaming.getByText('Rename board…').click();
  const name = renaming.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Home');
  await choosing.goto(address);
  await card(choosing, 'one').click();
  await choosing.getByRole('button', { name: en.labels.edit }).click();
  const label = choosing.getByRole('textbox', { name: en.labels.name });
  await label.fill('Urgent');

  await chooseGerman(page);
  // Longer than it takes to look again.
  await page.waitForTimeout(1000);
  await expect(name).toHaveValue('Home');
  await expect(label).toHaveValue('Urgent');
  await name.press('Enter');
  await label.press('Enter');
  for (const tab of [renaming, choosing]) await expect(button(tab, de.page.settings)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home');
  await expect(card(page, 'one')).toContainText('Urgent');
});
