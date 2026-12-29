/**
 * The layout must hold at every viewport and theme with each config toggle on
 * and off: no horizontal overflow, whatever the disabledPanels, app sections,
 * or deployment panel. Set STATUS_SHOTS_DIR to also write a full-page PNG per
 * combination for review.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  APP_GROUP_TITLE,
  appSectionsPayload,
  overflowPayload,
  payloadFor,
} from '../support/payload.ts';
import { ALL_TOGGLES_ON, THEME_KEY, type Toggles } from '../support/shell.ts';
import type { Page } from '@playwright/test';
import { expect, test, type StartStatus } from './fixtures.ts';

const VIEWPORTS = [
  { width: 320, height: 800 },
  { width: 393, height: 852 },
  { width: 768, height: 1024 },
  { width: 1280, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;

const CORE_PANELS = [
  'reliability',
  'incidents',
  'changes',
  'interruptions',
  'host',
  'image',
  'storage',
  'deployment',
  'backups',
  'cost',
  'host_metrics',
  'bedrock',
] as const;

interface Variant {
  name: string;
  toggles: Toggles;
  disabledPanels: string[];
  apps: boolean;
}

const VARIANTS: Variant[] = [
  { name: 'baseline', toggles: ALL_TOGGLES_ON, disabledPanels: [], apps: false },
  { name: 'app-sections', toggles: ALL_TOGGLES_ON, disabledPanels: [], apps: true },
  { name: 'no-app', toggles: { ...ALL_TOGGLES_ON, app: false }, disabledPanels: [], apps: false },
  {
    name: 'no-deployment',
    toggles: { ...ALL_TOGGLES_ON, deployment: false },
    disabledPanels: [],
    apps: false,
  },
  ...CORE_PANELS.map((panel) => ({
    name: `disabled-${panel}`,
    toggles: ALL_TOGGLES_ON,
    disabledPanels: [panel],
    apps: false,
  })),
];

const SHOTS_DIR = process.env.STATUS_SHOTS_DIR;
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

for (const variant of VARIANTS) {
  for (const viewport of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      const label = `${variant.name} at ${viewport.width}px, ${scheme}`;
      test(`no horizontal overflow: ${label}`, async ({ page, startStatus }) => {
        await page.setViewportSize(viewport);
        const baseURL = await startStatus({
          server: {
            toggles: variant.toggles,
            config: { disabledPanels: variant.disabledPanels },
            dataOverride: {
              status: 200,
              body: variant.apps ? appSectionsPayload() : payloadFor(variant.toggles),
            },
          },
          tokens: { access: 'e2e-access-token' },
          localStorage: { [THEME_KEY]: JSON.stringify({ scheme }) },
        });
        await page.goto(`${baseURL}/status`);
        await expect(page.locator('#panels .card > h3').first()).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
        if (variant.apps) {
          const group = page.locator('summary', { hasText: APP_GROUP_TITLE });
          await expect(group).toBeVisible();
          await group.click();
        }

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

        if (SHOTS_DIR) {
          await page.screenshot({
            path: join(SHOTS_DIR, `${variant.name}-${viewport.width}-${scheme}.png`),
            fullPage: true,
          });
        }
      });
    }
  }
}

for (const viewport of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test(`no horizontal overflow: signed-out at ${viewport.width}px, ${scheme}`, async ({
      page,
      startStatus,
    }) => {
      await page.setViewportSize(viewport);
      const baseURL = await startStatus({
        server: { toggles: ALL_TOGGLES_ON },
        localStorage: { [THEME_KEY]: JSON.stringify({ scheme }) },
      });
      await page.goto(`${baseURL}/status`);
      await expect(page.locator('#gate h2')).toHaveText('Please sign in');

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

      if (SHOTS_DIR) {
        await page.screenshot({
          path: join(SHOTS_DIR, `signed-out-${viewport.width}-${scheme}.png`),
          fullPage: true,
        });
      }
    });
  }
}

async function openOverflowing(page: Page, startStatus: StartStatus): Promise<void> {
  await page.setViewportSize(VIEWPORTS[0]);
  const baseURL = await startStatus({
    server: { toggles: ALL_TOGGLES_ON, dataOverride: { status: 200, body: overflowPayload() } },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);
  await expect(page.locator('.bar-row').first()).toBeVisible();
}

test('every cost bar row child stays within its track at 320px', async ({ page, startStatus }) => {
  await openOverflowing(page, startStatus);

  // Text spills without widening its box, so the contents are measured, not the box.
  const spills = await page.evaluate(() => {
    const out: string[] = [];
    for (const row of document.querySelectorAll('.bar-row')) {
      const edge = row.getBoundingClientRect();
      for (const child of row.children) {
        const box = child.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(child);
        const content = range.getBoundingClientRect();
        const left = Math.min(box.left, content.width ? content.left : box.left);
        const right = Math.max(box.right, content.width ? content.right : box.right);
        const over = Math.max(
          box.left - left,
          right - box.right,
          edge.left - box.left,
          box.right - edge.right,
        );
        if (over > 0.5) out.push(`${child.className}: ${Math.round(over)}px`);
      }
    }
    return out;
  });
  expect(spills).toEqual([]);
});

// Fonts differ between platforms; added letter spacing stands in for the widest.
for (const spacing of ['normal', '3px']) {
  test(`no element is wider than its box at 320px, letter spacing ${spacing}`, async ({
    page,
    startStatus,
  }) => {
    await openOverflowing(page, startStatus);
    await page.addStyleTag({ content: `* { letter-spacing: ${spacing} !important; }` });

    const wide = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('#panels *')) {
        if (!el.clientWidth || /auto|scroll/.test(getComputedStyle(el).overflowX)) continue;
        const over = el.scrollWidth - el.clientWidth;
        if (over > 1) out.push(`${el.tagName.toLowerCase()}.${el.className}: ${over}px`);
      }
      return out;
    });
    expect(wide).toEqual([]);
  });
}

test('a long summary wraps inside its card and keeps its marker width at 320px', async ({
  page,
  startStatus,
}) => {
  await page.setViewportSize(VIEWPORTS[0]);
  const body = appSectionsPayload();
  body.app = {
    grouped: {
      title: 'Grouped',
      rows: [],
      groups: [
        {
          title: `A group title long enough to wrap, then ${'unbrokentitle'.repeat(5)} (1)`,
          rows: [{ label: 'Client', value: 'reader' }],
        },
      ],
    },
  };
  const baseURL = await startStatus({
    server: { toggles: ALL_TOGGLES_ON, dataOverride: { status: 200, body } },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);
  const summary = page.locator('.card', { hasText: 'Grouped' }).locator('summary');
  await expect(summary).toBeVisible();

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

  const { marker, em } = await summary.evaluate((el) => ({
    marker: parseFloat(getComputedStyle(el, '::before').width),
    em: parseFloat(getComputedStyle(el).fontSize),
  }));
  expect(marker).toBeGreaterThanOrEqual(em);
});

// Above the phone breakpoint a list sizes its label column to its labels;
// user-supplied ones (a name, an address) have no upper bound of their own.
for (const viewport of VIEWPORTS.slice(2)) {
  test(`a long label leaves the values half their list at ${viewport.width}px`, async ({
    page,
    startStatus,
  }) => {
    await page.setViewportSize(viewport);
    const body = appSectionsPayload();
    body.app = {
      people: {
        title: 'People',
        rows: [
          {
            label: 'Sign-ins',
            value: 1234567,
            caption: 'A caption long enough to need more than a few characters on each line.',
          },
          {
            label: `${'A given name and a family name, '.repeat(3)}(${'unbroken.address.'.repeat(4)}@example.invalid)`,
            value: '2026-06-14 UTC',
            caption: 'owner',
          },
        ],
      },
    };
    const baseURL = await startStatus({
      server: { toggles: ALL_TOGGLES_ON, dataOverride: { status: 200, body } },
      tokens: { access: 'e2e-access-token' },
    });
    await page.goto(`${baseURL}/status`);
    const list = page.locator('.card', { hasText: 'People' }).locator('dl.kv').first();
    await expect(list).toBeVisible();

    const { width, label, wide } = await list.evaluate((dl) => ({
      width: dl.clientWidth,
      label: Math.max(
        ...[...dl.querySelectorAll('dt')].map((dt) => dt.getBoundingClientRect().width),
      ),
      wide: [...dl.querySelectorAll<HTMLElement>('*')]
        .filter((el) => el.clientWidth && el.scrollWidth - el.clientWidth > 1)
        .map((el) => `${el.tagName.toLowerCase()}.${el.className}`),
    }));
    expect(label).toBeLessThanOrEqual(width / 2);
    expect(wide).toEqual([]);
  });
}
