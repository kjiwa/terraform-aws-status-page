/**
 * The optional suite bar and font token: absent by default; with a suite in
 * config.js, the suite kit's bar holding only the home link above the page heading.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ALL_TOGGLES_ON, THEME_KEY } from '../support/shell.ts';
import { expect, test, type StartStatus } from './fixtures.ts';

const SIGNED_IN = { access: 'e2e-access-token' };
const SUITE = {
  name: 'An exceedingly long example suite name that cannot fit',
  url: 'https://example.test/',
};
const MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';
const NO_MARK = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"/>';

interface Options {
  icon?: string;
  theme?: Record<string, unknown>;
}

async function open(
  page: Page,
  startStatus: StartStatus,
  width: number,
  { icon = MARK, theme = {} }: Options = {},
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      config: { set: { suite: SUITE } },
    },
    tokens: SIGNED_IN,
    localStorage: { [THEME_KEY]: JSON.stringify(theme) },
  });
  await page.route('**/status/icon.svg', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: icon }),
  );
  await page.goto(`${baseURL}/status`);
  await expect(page.locator('#panels .card > h3').first()).toBeVisible();
}

test('without a suite there is no bar, no kit and the body keeps its column', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({ server: { toggles: ALL_TOGGLES_ON }, tokens: SIGNED_IN });
  await page.goto(`${baseURL}/status`);
  await expect(page.locator('#panels .card > h3').first()).toBeVisible();
  await expect(page.locator('.suite-bar')).toHaveCount(0);
  await expect(page.locator('link[href$="/suite.css"]')).toHaveCount(0);
  await expect(page.locator('body')).toHaveCSS('padding-top', '16px');
  await expect(page.locator('body')).toHaveCSS('max-width', '1024px');
});

test('the bar is the kit markup: the home link alone, above the h1', async ({
  page,
  startStatus,
}) => {
  await open(page, startStatus, 1280);
  await expect(page.locator('link[rel="stylesheet"][href="/status/suite.css"]')).toHaveCount(1);
  const bar = page.locator('header.suite-bar');
  await expect(bar.locator(':scope > *')).toHaveCount(1);
  await expect(bar.locator(':scope > a.suite-home')).toHaveAttribute('href', SUITE.url);
  await expect(bar.locator('.suite-home')).toHaveText(SUITE.name);
  await expect(bar.locator('.suite-home > img.suite-mark')).toHaveCount(1);
  await expect(bar.locator('.navlink, .suite-switch, .suite-avatar, details, nav')).toHaveCount(0);
  const box = await bar.boundingBox();
  expect(box && [box.x, box.y, box.width, box.height]).toEqual([0, 0, 1280, 57]);
  const heading = await page.locator('h1').boundingBox();
  expect(heading!.y).toBeGreaterThan(57);
  await expect(page).toHaveTitle(`${await page.locator('#title').innerText()} - ${SUITE.name}`);
});

test('a suite whose kit cannot be loaded shows no bar', async ({ page, startStatus }) => {
  await page.route('**/status/suite.css', (route) => route.abort());
  await open(page, startStatus, 1280);
  await expect(page.locator('.suite-bar')).toHaveCount(0);
  await expect(page.locator('body')).toHaveCSS('max-width', '1024px');
});

test('the page theme reaches the kit: surface, text and focus ring', async ({
  page,
  startStatus,
}) => {
  await open(page, startStatus, 393, {
    theme: {
      scheme: 'dark',
      primary: '#ffb300',
      tokens: { card: '#28333d', 'on-surface': '#eeeeee' },
    },
  });
  await expect(page.locator('.suite-bar')).toHaveCSS('background-color', 'rgb(40, 51, 61)');
  await expect(page.locator('.suite-home')).toHaveCSS('color', 'rgb(238, 238, 238)');
  // The page moves focus to the h1, so keyboard modality first, then the link.
  await page.keyboard.press('Shift+Tab');
  await page.locator('.suite-home').focus();
  await expect(page.locator('.suite-home')).toHaveCSS('outline-color', 'rgb(255, 179, 0)');
});

test('below 24rem the wordmark hides behind the mark but still names the link', async ({
  page,
  startStatus,
}) => {
  await open(page, startStatus, 320);
  await expect(page.locator('.suite-name')).toHaveCSS('width', '1px');
  await expect(page.getByRole('link', { name: SUITE.name })).toBeVisible();
});

test('with no icon there is no mark and the wordmark stays', async ({ page, startStatus }) => {
  await open(page, startStatus, 320, { icon: NO_MARK });
  await expect(page.locator('.suite-mark')).toHaveCount(0);
  const name = await page.locator('.suite-name').boundingBox();
  expect(name!.width).toBeGreaterThan(44);
});

test('theme-color follows the bar', async ({ page, startStatus }) => {
  await open(page, startStatus, 393, {
    theme: { scheme: 'dark', tokens: { surface: '#303e4a', card: '#28333d' } },
  });
  for (const meta of await page.locator('meta[name="theme-color"]').all()) {
    await expect(meta).toHaveAttribute('content', 'rgb(40, 51, 61)');
  }
});

test('the font token reaches the page text and its buttons', async ({ page, startStatus }) => {
  await open(page, startStatus, 393, { theme: { tokens: { font: '"Courier New", monospace' } } });
  for (const selector of ['body', '.toggle-group button >> nth=0', '.suite-home']) {
    await expect(page.locator(selector)).toHaveCSS('font-family', '"Courier New", monospace');
  }
});

for (const width of [320, 393, 768, 1280]) {
  for (const scheme of ['light', 'dark']) {
    test(`axe, touch targets and overflow at ${width}px, ${scheme}`, async ({
      page,
      startStatus,
    }) => {
      await open(page, startStatus, width, { theme: { scheme } });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
      const problems = await page.evaluate(() => {
        const out: string[] = [];
        for (const el of document.querySelectorAll('.suite-bar a')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0) continue;
          if (r.width < 44 || r.height < 44) out.push(`small ${el.textContent}`);
          if (r.right > window.innerWidth) out.push(`offscreen ${el.textContent}`);
        }
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) out.push('page overflows');
        return out;
      });
      expect(problems).toEqual([]);
    });
  }
}
