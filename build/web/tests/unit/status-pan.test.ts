/**
 * Time-travel client contract, end to end through a real mounted page (see
 * mount.ts) rather than isolated hook/component unit tests -- consistent
 * with status-interaction.test.ts's own click-and-assert style. Covers:
 * resting issues no /status/series fetch, one pan issues exactly one, the
 * label reads the server's own echoed `end` (not client clock math), the
 * five uptime tiles never move, "Now" resets with no extra fetch, a pan
 * error keeps resting data and shows a note, and Host's `current` gauge
 * stays live through a pan the same way Reliability's tiles do.
 */
import { describe, expect, it } from 'vitest';
import { fmtDate } from '../../src/shared/format.ts';
import { mountStatus, waitUntil, type RouteResponse } from '../support/mount.ts';
import { payloadFor, seriesFor } from '../support/payload.ts';
import { ALL_TOGGLES_ON } from '../support/shell.ts';
import seriesReliabilityFixture from '../fixtures/series/status-series-reliability.json' with { type: 'json' };
import seriesDegradedFixture from '../fixtures/series/status-series-degraded.json' with { type: 'json' };

function cardTitled(document: Document, title: string): Element {
  const card = Array.from(document.querySelectorAll('.card')).find(
    (c) => c.querySelector('h3')?.textContent === title,
  );
  if (!card) throw new Error(`status-pan: "${title}" card not found`);
  return card;
}

// See status-interaction.test.ts's identical helper comment: mountStatus()
// runs in its own JSDOM realm, so `instanceof HTMLButtonElement` (resolved
// against Vitest's realm) always fails even for a genuine button.
function buttonNamed(group: Element | null, text: string): HTMLElement {
  const btn = Array.from(group?.querySelectorAll('button') ?? []).find(
    (b) => b.textContent === text,
  );
  if (!btn || btn.tagName !== 'BUTTON') throw new Error(`status-pan: no button named "${text}"`);
  return btn;
}

function windowNavOf(card: Element): Element {
  const nav = card.querySelector('.window-nav');
  if (!nav) throw new Error('status-pan: .window-nav not found');
  return nav;
}

function labelOf(nav: Element): string | null | undefined {
  return nav.querySelector('span')?.textContent;
}

describe('status-pan', () => {
  it('rests with zero /status/series fetches until panned', async () => {
    const mounted = mountStatus({
      toggles: ALL_TOGGLES_ON,
      tokens: { access: 'test-access-token' },
      routes: {
        data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }],
      },
    });
    await mounted.settled();
    expect(mounted.pageErrors).toEqual([]);

    expect(mounted.fetchCalls.filter((c) => c.url.startsWith('/status/series'))).toHaveLength(0);
  });

  it('one pan issues one fetch, tiles stay put, and the label reads the echoed end', async () => {
    const mounted = mountStatus({
      toggles: ALL_TOGGLES_ON,
      tokens: { access: 'test-access-token' },
      routes: {
        data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }],
        series: [{ status: 200, body: seriesReliabilityFixture }],
      },
    });
    await mounted.settled();
    expect(mounted.pageErrors).toEqual([]);

    const card = cardTitled(mounted.document, 'Reliability');
    const tilesBefore = Array.from(
      card.querySelectorAll('.stat-row .stat .n'),
      (el) => el.textContent,
    );

    const nav = windowNavOf(card);
    expect(nav.querySelector('span')?.textContent).toBe('Live');

    const seriesCallsBefore = mounted.fetchCalls.filter((c) =>
      c.url.startsWith('/status/series'),
    ).length;
    buttonNamed(nav, '◀').click();
    await waitUntil(() => labelOf(nav) === fmtDate(seriesReliabilityFixture.end));

    const seriesCalls = mounted.fetchCalls.filter((c) => c.url.startsWith('/status/series'));
    expect(seriesCalls).toHaveLength(seriesCallsBefore + 1);
    expect(seriesCalls[seriesCalls.length - 1]?.url).toContain('panel=reliability');

    // The label reads the server's own echoed `end` (the fixture's), not a
    // client-computed instant -- see WindowNav.tsx's own comment on why.
    expect(nav.querySelector('span')?.textContent).toBe(fmtDate(seriesReliabilityFixture.end));

    const tilesAfter = Array.from(
      card.querySelectorAll('.stat-row .stat .n'),
      (el) => el.textContent,
    );
    expect(tilesAfter).toEqual(tilesBefore);
  });

  it('"Now" resets the label to Live and issues no further fetch', async () => {
    const mounted = mountStatus({
      toggles: ALL_TOGGLES_ON,
      tokens: { access: 'test-access-token' },
      routes: {
        data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }],
        series: [{ status: 200, body: seriesReliabilityFixture }],
      },
    });
    await mounted.settled();

    const card = cardTitled(mounted.document, 'Reliability');
    const nav = windowNavOf(card);
    buttonNamed(nav, '◀').click();
    await waitUntil(() => labelOf(nav) !== 'Live');

    const seriesCallsBefore = mounted.fetchCalls.filter((c) =>
      c.url.startsWith('/status/series'),
    ).length;
    buttonNamed(nav, 'Now').click();
    await waitUntil(() => labelOf(nav) === 'Live');

    expect(nav.querySelector('span')?.textContent).toBe('Live');
    expect(mounted.fetchCalls.filter((c) => c.url.startsWith('/status/series'))).toHaveLength(
      seriesCallsBefore,
    );
  });

  it('a pan error keeps resting data visible and shows a note', async () => {
    const payload = payloadFor(ALL_TOGGLES_ON);
    const mounted = mountStatus({
      toggles: ALL_TOGGLES_ON,
      tokens: { access: 'test-access-token' },
      routes: {
        data: [{ status: 200, body: payload }],
        series: [{ status: 500, body: { error: 'ThrottlingException: Rate exceeded' } }],
      },
    });
    await mounted.settled();

    const card = cardTitled(mounted.document, 'Reliability');
    const stripCellsBefore = card.querySelectorAll('.strip > div').length;
    const nav = windowNavOf(card);
    buttonNamed(nav, '◀').click();
    await waitUntil(() => card.querySelector('.range-scope .err') !== null);

    const rangeScope = card.querySelector('.range-scope');
    expect(rangeScope?.querySelector('.err')?.textContent).toBe(
      'ThrottlingException: Rate exceeded Retry',
    );
    expect(card.querySelectorAll('.strip > div')).toHaveLength(stripCellsBefore);
  });

  it("Host's resting CPU/memory legend (current) does not move through a pan", async () => {
    const mounted = mountStatus({
      toggles: ALL_TOGGLES_ON,
      tokens: { access: 'test-access-token' },
      routes: {
        data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }],
        series: [{ status: 200, body: seriesDegradedFixture }],
      },
    });
    await mounted.settled();

    const card = cardTitled(mounted.document, 'Host');
    const legendBefore = card.querySelector('.chart-key')?.textContent;
    const nav = windowNavOf(card);
    buttonNamed(nav, '◀').click();
    await waitUntil(() => card.querySelector('.err') !== null);

    // The pan itself errors (any degraded {"error": ...} response does --
    // this reuses the checked-in degraded fixture rather than a second
    // one-off body). `current` reads the live `m` prop regardless, so this
    // assertion holds independent of whether the pan succeeds or fails.
    expect(card.querySelector('.chart-key')?.textContent).toBe(legendBefore);
  });

  it.each([
    ['Reliability', 'reliability'],
    ['Host', 'host_metrics'],
    ['Storage', 'host_metrics'],
    ['Bedrock', 'bedrock'],
  ])(
    '%s reports a series that answers 200 with an error code, and Retry refetches it alone',
    async (title, panel) => {
      const end = seriesReliabilityFixture.end;
      const mounted = mountStatus({
        toggles: ALL_TOGGLES_ON,
        tokens: { access: 'test-access-token' },
        routes: {
          data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }],
          series: [
            { status: 200, body: seriesDegradedFixture },
            { status: 200, body: seriesFor(ALL_TOGGLES_ON, panel, '30d', end) },
          ],
        },
      });
      await mounted.settled();

      const card = cardTitled(mounted.document, title);
      const nav = windowNavOf(card);
      buttonNamed(nav, '◀').click();
      await waitUntil(() => card.querySelector('.err') !== null);
      expect(card.querySelector('.err')?.textContent).toBe("Couldn't load. Retry");

      buttonNamed(card.querySelector('.err'), 'Retry').click();
      await waitUntil(() => labelOf(nav) === fmtDate(end));

      expect(card.querySelector('.err')).toBeNull();
      const urls = mounted.fetchCalls.map((c) => c.url);
      expect(urls.filter((u) => u.startsWith('/status/series'))).toHaveLength(2);
      expect(urls.filter((u) => u.startsWith('/status/data'))).toHaveLength(1);
      expect(mounted.pageErrors).toEqual([]);
    },
  );

  const hostSeries = seriesFor(ALL_TOGGLES_ON, 'host_metrics', '30d', seriesReliabilityFixture.end);

  /** hostSeries with one metric replaced by its `<key>_error` code, as host_metrics() sends it. */
  function seriesWithout(metric: string): unknown {
    const data: Record<string, unknown> = {
      ...hostSeries.data,
      [`${metric}_error`]: 'unavailable',
    };
    delete data[metric];
    return { ...hostSeries, data };
  }

  async function panned(title: string, series: RouteResponse[]) {
    const mounted = mountStatus({
      toggles: ALL_TOGGLES_ON,
      tokens: { access: 'test-access-token' },
      routes: { data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }], series },
    });
    await mounted.settled();
    const card = cardTitled(mounted.document, title);
    const nav = windowNavOf(card);
    buttonNamed(nav, '◀').click();
    return { mounted, card, nav };
  }

  it.each([
    ['Host', 'cpu_percent', 'CPU'],
    ['Host', 'mem_used_percent', 'Memory'],
    ['Storage', 'disk_used_bytes_data', 'Data disk usage'],
    ['Storage', 'disk_total_bytes_data', 'Data disk capacity'],
    ['Storage', 'disk_used_bytes_root', 'Root disk usage'],
    ['Storage', 'disk_total_bytes_root', 'Root disk capacity'],
  ])('%s reports a panned %s error, with the series Retry', async (title, metric, label) => {
    const { mounted, card, nav } = await panned(title, [
      { status: 200, body: seriesWithout(metric) },
      { status: 200, body: hostSeries },
    ]);
    await waitUntil(() => labelOf(nav) !== 'Live');

    expect(card.querySelector('.err')?.textContent).toBe(`${label}: Couldn't load. Retry`);

    buttonNamed(card.querySelector('.err'), 'Retry').click();
    await waitUntil(() => card.querySelector('.err') === null);
    expect(mounted.fetchCalls.filter((c) => c.url.startsWith('/status/series'))).toHaveLength(2);
    expect(mounted.pageErrors).toEqual([]);
  });

  it.each<[string, RouteResponse]>([
    ['HTTP 503', { status: 503, body: {} }],
    ['network error', 'network-error'],
  ])('a series "%s" note offers Retry, which refetches the series', async (message, failure) => {
    const { mounted, card, nav } = await panned('Reliability', [
      failure,
      { status: 200, body: seriesReliabilityFixture },
    ]);
    await waitUntil(() => card.querySelector('.err') !== null);
    expect(card.querySelector('.err')?.textContent).toBe(`${message} Retry`);

    buttonNamed(card.querySelector('.err'), 'Retry').click();
    await waitUntil(() => labelOf(nav) === fmtDate(seriesReliabilityFixture.end));

    expect(card.querySelector('.err')).toBeNull();
    expect(mounted.fetchCalls.filter((c) => c.url.startsWith('/status/data'))).toHaveLength(1);
  });

  it("a failed range switch does not label live data with the previous window's end", async () => {
    const { card, nav } = await panned('Host', [
      { status: 200, body: hostSeries },
      { status: 503, body: {} },
    ]);
    await waitUntil(() => labelOf(nav) !== 'Live');

    buttonNamed(card, '7d').click();
    await waitUntil(() => card.querySelector('.err') !== null);

    expect(labelOf(nav)).toBe('Live');
  });
});
