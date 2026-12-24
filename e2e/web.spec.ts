import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

test.skip(({ target }) => target === 'extension', 'the demo data is only in the web page');

test('shows every kind of detail on the cards, accessibly', async ({ page, address }) => {
  await page.goto(`${address}?demo=24`);
  await expect(page.locator('.card')).toHaveCount(24);
  for (const kind of ['.label', '.badge.overdue', '.badge.today', '.badge.later', '.badge.met', '.badge.checks', '.badge.comments', '.person']) {
    await expect(page.locator(kind).first()).toBeVisible();
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);
  }
});

test('stays quick with 1000 cards', async ({ page, address }) => {
  await page.goto(`${address}?demo=1000`);
  await expect(page.locator('.card')).toHaveCount(1000);
  await page.reload({ waitUntil: 'commit' });
  const opened = await page.evaluate(() => new Promise<number>((resolve) => {
    const check = (): void => { if (document.querySelectorAll('.card').length === 1000) resolve(performance.now()); else requestAnimationFrame(check); };
    check();
  }));
  await page.locator('.card').first().focus();
  const times: number[] = [];
  for (let n = 1; n <= 10; n++) {
    times.push(await page.evaluate((expected) => new Promise<number>((resolve) => {
      const start = performance.now();
      const status = document.querySelector('[role=status]')!;
      new MutationObserver((_, observer) => {
        if (!status.textContent!.includes(`position ${expected} of`)) return;
        observer.disconnect();
        requestAnimationFrame(() => resolve(performance.now() - start));
      }).observe(status, { childList: true });
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
    }), n + 1));
  }
  const median = times.sort((a, b) => a - b)[5]!;
  console.log(`1000 cards, open: ${opened.toFixed(0)} ms; one move: median ${median.toFixed(0)} ms, worst ${times.at(-1)!.toFixed(0)} ms`);
  expect(opened).toBeLessThan(1000);
  expect(median).toBeLessThan(100);
});
