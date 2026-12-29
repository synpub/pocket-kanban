// Takes the pictures for the Chrome Web Store, in every language. Run with: npm run build && npm run store-images
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { PATHS } from '../src/ui/icons.ts';
import { BOARDS, CARDS, LABEL_COLORS, NOTES, PEOPLE, UNPLANNED } from './store-boards.mjs';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
/** The store shows the pictures at half their 1280 by 800, so everything is larger than usual. */
const SIZE = { width: 1040, height: 650 };
const SCALE = 1280 / SIZE.width;
const EXTENSION = path('../dist/chrome-mv3');
const HOUR = 3_600_000;
/** The next one, in the morning: the forecast has a whole week to show, whenever the pictures are taken. */
const MONDAY = new Date();
MONDAY.setDate(MONDAY.getDate() + ((8 - MONDAY.getDay()) % 7 || 7));
MONDAY.setHours(9, 40, 0, 0);

/** Runs in the page: fills a new board, and opens it. */
async function fill({ modules, words, cards, notes, people, colors, unplanned, settings, hour }) {
  const [{ createBoard, commit }, { newId }, { dayOf }, { columnsOf }, { changeSettings }, { generateNKeysBetween }] = await Promise.all(modules.map((module) => import(module)));
  changeSettings(settings);
  const ids = (names) => names.map((name) => ({ id: newId(), name }));
  const [labels, persons] = [ids(words.labels), ids(people)];
  const { state } = await createBoard(words.board, Date.now() - 30 * hour, words.columns.map((name, n) => ({ name, done: n === 3 })));
  const places = generateNKeysBetween(null, null, cards.length);
  const added = cards.map((card, n) => ({ ...card, id: newId(), pos: places[n], title: words.cards[n] }));
  const main = added.find((card) => card.main);
  const list = newId();
  const whiteboard = newId();
  const items = words.items.map((text, n) => ({ id: newId(), text, pos: `a${n}` }));
  await commit(state.id, [
    ...labels.map((label, n) => ({ t: 'label.add', ...label, color: colors[n] })),
    ...persons.map((person) => ({ t: 'person.add', ...person })),
    { t: 'col.set', id: columnsOf(state)[unplanned].id, unplanned: true },
    ...added.flatMap(({ id, col, pos, title, due, estimate, labels: marks = [], people: who = [] }) => [
      { t: 'card.add', id, col: columnsOf(state)[col].id, pos, title, ...(due === undefined ? {} : { due: dayOf(new Date(Date.now() + due * 24 * hour)) }), ...(estimate ? { estimate } : {}) },
      ...marks.map((n) => ({ t: 'card.label', id, label: labels[n].id, on: true })),
      ...who.map((n) => ({ t: 'card.assign', id, person: persons[n].id, on: true })),
    ]),
    { t: 'card.set', id: main.id, desc: words.desc },
    { t: 'whiteboard.add', id: whiteboard, name: words.whiteboard, background: 'blank' },
    ...notes.flatMap(({ card, x, y, color, needs = [] }) => [
      { t: 'card.set', id: added[card].id, color }, { t: 'card.place', id: added[card].id, whiteboard, at: { x, y } },
      ...needs.map((other) => ({ t: 'card.need', id: added[card].id, other: added[other].id, on: true })),
    ]),
    { t: 'list.add', card: main.id, id: list, name: words.list, pos: 'a0' },
    ...items.map((item) => ({ t: 'check.add', card: main.id, list, ...item })),
  ], { now: Date.now() - 26 * hour });
  for (const [n, item] of items.slice(0, 3).entries()) await commit(state.id, [{ t: 'check.set', card: main.id, id: item.id, done: true }], { now: Date.now() - (8 - n) * hour });
  for (const [n, text] of words.comments.entries()) await commit(state.id, [{ t: 'comment.add', card: main.id, id: newId(), text }], { now: Date.now() - (3 - n) * hour });
}

async function boardPictures(browser, server, language, words, shot) {
  const { [language]: t } = await server.ssrLoadModule(path(`../src/i18n/${language}.ts`));
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: SCALE, locale: words.locale, colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.clock.setFixedTime(MONDAY);
  page.setDefaultTimeout(10_000);
  const address = server.resolvedUrls.local[0];
  const src = (module) => `/@fs${path(`../src/${module}.ts`)}`;
  const modules = [...['storage/boards', 'model/ids', 'board/dates', 'model/select', 'settings/settings'].map(src), '/@id/fractional-indexing'];
  await page.goto(address);
  await page.evaluate(fill, { modules, words, cards: CARDS, notes: NOTES, people: PEOPLE, colors: LABEL_COLORS, unplanned: UNPLANNED, settings: { width: 'narrow' }, hour: HOUR });
  await page.goto(address);
  const cards = page.locator('.card');
  const ready = async () => { await cards.nth(CARDS.length - 1).waitFor(); await page.evaluate(() => document.fonts.ready); };
  await ready();
  await shot(page, '1-board');

  await cards.filter({ hasText: words.cards[7] }).click();
  await page.locator('dialog.panel').waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(SIZE.width / 2, SIZE.height / 2);
  await page.mouse.wheel(0, 380);
  await shot(page, '2-card');
  await page.keyboard.press('Escape');

  await page.locator('.view-button').click();
  await page.getByRole('menuitemradio', { name: words.whiteboard, exact: true }).click();
  await page.locator('.note').first().waitFor();
  const lines = page.getByRole('button', { name: t.needs.lines, exact: true });
  if (await lines.getAttribute('aria-pressed') !== 'true') await lines.click();
  for (let n = 0; n < 2; n += 1) await page.locator('.zoom button').nth(1).click();
  await page.locator('.wall-frame > *').first().evaluate((scroller) => scroller.scrollTo(0, 0));
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(SIZE.width / 2, SIZE.height - 2);
  await shot(page, '3-whiteboard');
  await page.goto('about:blank');

  await page.goto(address);
  await page.evaluate(async (module) => (await import(module)).changeSettings({ width: 'narrow', theme: 'dark', color: 'purple' }), src('settings/settings'));
  await page.reload();
  await page.locator('.view-button').click();
  await page.getByRole('menuitemradio', { name: t.forecast.name, exact: true }).click();
  await page.locator('.bar').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(SIZE.width / 2, SIZE.height - 2);
  await shot(page, '4-forecast');
  await context.close();
  return t;
}

/** The popup as it is in the extension, on a page that does not exist. */
async function popupPicture(browser, language, words, t, shot) {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', viewport: { width: 360, height: 480 }, deviceScaleFactor: SCALE, locale: words.locale, colorScheme: 'light', args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto('chrome://extensions');
    const id = await page.evaluate(async () => (await chrome.developerPrivate.getExtensionsInfo()).find(({ name }) => name.includes('Kanban')).id);
    await page.setViewportSize(SIZE);
    await page.goto(`chrome-extension://${id}/board.html`);
    await page.getByRole('button', { name: t.page.createBoard }).click();
    await page.getByRole('textbox', { name: t.boards.name, exact: true }).fill(words.board);
    await page.keyboard.press('Enter');
    await page.locator('.column').first().waitFor();
    await page.setViewportSize({ width: 360, height: 480 });
    await page.addInitScript((tab) => { chrome.tabs.query = async () => [tab]; }, { title: words.page.title, url: 'https://example.com/open-air-stage' });
    await page.goto(`chrome-extension://${id}/popup.html`);
    await page.locator('#popup form').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const popup = (await page.locator('#popup').screenshot()).toString('base64');
    const icon = `<svg viewBox="0 0 24 24" width="22"><rect width="24" height="24" rx="5" fill="#263a5e"/><path transform="translate(2.4 2.3) scale(.8)" fill="#eda24e" fill-rule="evenodd" d="${PATHS.logo}"/></svg>`;
    const web = await browser.newPage({ viewport: SIZE, deviceScaleFactor: SCALE });
    await web.setContent(`<html lang="${language}"><style>
      body{margin:0;background:#fff;color:#26241f;font:17px/1.6 Georgia,serif}
      nav{height:52px;background:#e9ebef;display:flex;align-items:center;justify-content:flex-end;gap:16px;padding:0 24px;box-sizing:border-box;font:14px system-ui}
      nav span{flex:1;max-width:560px;background:#fff;border-radius:16px;padding:6px 16px;margin-right:auto;color:#555}
      main{width:540px;margin:40px 0 0 56px}h1{font-size:36px;line-height:1.15;margin:0 0 12px}small{color:#6d675c}
      img{width:360px;position:absolute;top:58px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgb(0 0 0/.35)}
      hr{width:100%;height:120px;border:0;border-radius:6px;background:linear-gradient(170deg,#f3c98b 0 38%,#7d9a78 38% 62%,#4b6650 62%);margin:20px 0}
      </style><nav><span>example.com/open-air-stage</span>${icon}</nav><main><small>${words.page.by}</small><h1>${words.page.title}</h1><hr>${words.page.text.map((text) => `<p>${text}</p>`).join('')}</main>
      <img src="data:image/png;base64,${popup}">`);
    await shot(web, '5-popup');
    await web.close();
  } finally {
    await context.close();
  }
}

async function promo(browser) {
  const page = await browser.newPage({ viewport: { width: 440, height: 280 } });
  await page.setContent(`<style>body{margin:0;height:280px;display:grid;place-content:center;justify-items:center;gap:16px;background:#263a5e;color:#f2f6fc;font:700 42px/1 'Instrument Sans',system-ui;letter-spacing:-.02em}</style>
    <svg viewBox="0 0 24 24" width="112" fill="#eda24e"><path fill-rule="evenodd" d="${PATHS.logo}"/></svg>Pocket Kanban`);
  await page.screenshot({ path: path('../store/promo-440x280.png') });
  await page.close();
}

const server = await createServer({ configFile: path('../web/vite.config.ts'), logLevel: 'error', cacheDir: path('../node_modules/.vite-store'), server: { port: 5198 }, optimizeDeps: { include: ['fractional-indexing'] } });
const browser = await chromium.launch();
try {
  await server.listen();
  await promo(browser);
  // The languages do not depend on each other, and each has its own browsers.
  await Promise.all(Object.entries(BOARDS).map(async ([language, words]) => {
    await mkdir(path(`../store/${language}`), { recursive: true });
    const shot = async (page, name) => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: path(`../store/${language}/${name}.png`) });
    };
    const t = await boardPictures(browser, server, language, words, shot);
    await popupPicture(browser, language, words, t, shot);
  }));
} finally {
  await browser.close();
  await server.close();
}
