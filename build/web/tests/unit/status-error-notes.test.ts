/**
 * Every `error` and `*_error` field the two schemas allow produces a visible
 * note, alone and beside other failures, with Retry for a code. The keys are
 * read from the schemas, so a new one without a note fails here.
 */
import { describe, expect, it } from 'vitest';
import payloadSchema from '../../../../modules/status/lambda/status_payload.schema.json' with { type: 'json' };
import seriesSchema from '../../../../modules/status/lambda/status_series.schema.json' with { type: 'json' };
import { mountStatus, waitUntil, type Mounted } from '../support/mount.ts';
import {
  payloadFor,
  percentDiskPayload,
  publicFrom,
  quietSpotPayload,
  seriesFor,
} from '../support/payload.ts';
import { ALL_TOGGLES_ON } from '../support/shell.ts';

interface SchemaNode {
  $ref?: string;
  $defs?: Record<string, SchemaNode>;
  oneOf?: SchemaNode[];
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  additionalProperties?: SchemaNode | boolean;
}

type Path = string[];
type Json = Record<string, unknown>;

const DEFS = (payloadSchema as unknown as SchemaNode).$defs ?? {};
const CODES = ['unavailable', 'timed out'];
const SLOW = 60_000;

// What a failure leaves out of the payload, where the key does not name it.
const REPLACES: Record<string, string> = {
  vault_error: 'local',
  destination_error: 'destination',
  backup_jobs_error: 'latest_backup',
  copy_jobs_error: 'latest_copy',
  failed_jobs_error: 'failed_jobs_7d',
  volume_error: 'volumes',
  ecr_error: 'ecr_latest_image',
};

const isErrorKey = (key: string) => key === 'error' || key.endsWith('_error');

function childNodes(node: SchemaNode): [Path, SchemaNode][] {
  const children: [Path, SchemaNode][] = (node.oneOf ?? []).map((n) => [[], n]);
  if (node.$ref) children.push([[], DEFS[node.$ref.split('/').pop() ?? ''] ?? {}]);
  if (node.items) children.push([['[]'], node.items]);
  if (typeof node.additionalProperties === 'object') {
    children.push([['*'], node.additionalProperties]);
  }
  for (const [key, child] of Object.entries(node.properties ?? {})) children.push([[key], child]);
  return children;
}

function errorPaths(node: SchemaNode, path: Path = []): Path[] {
  if (isErrorKey(path.at(-1) ?? '')) return [path];
  const found = childNodes(node).flatMap(([step, child]) => errorPaths(child, [...path, ...step]));
  return [...new Map(found.map((p) => [p.join('.'), p])).values()];
}

const PAYLOAD_PATHS = errorPaths(payloadSchema as unknown as SchemaNode);
const SERIES_PATHS = errorPaths(seriesSchema as unknown as SchemaNode);

function stepInto(value: unknown, step: string): string {
  if (step === '[]') return '0';
  if (step === '*') return Object.keys(value as Json)[0] ?? '';
  return step;
}

/** Puts `message` at `path`; an `error` takes the place of its whole object. */
function fail(root: Json, path: Path, message: string, keepData = false): void {
  const key = path.at(-1) ?? '';
  const steps = path.slice(0, -1);
  let holder: Json = { root };
  let name = 'root';
  for (const step of steps) {
    holder = holder[name] as Json;
    name = stepInto(holder, step);
  }
  if (key === 'error') {
    holder[name] = { error: message };
    return;
  }
  const target = holder[name] as Json;
  target[key] = message;
  if (!keepData) delete target[REPLACES[key] ?? key.replace(/_error$/, '')];
}

/** False when one path's `error` replaces the object the other sits in. */
function canCoexist(a: Path, b: Path): boolean {
  const swallows = (outer: Path, inner: Path) =>
    outer.at(-1) === 'error' && outer.slice(0, -1).every((step, i) => inner[i] === step);
  return !swallows(a, b) && !swallows(b, a);
}

const sentinel = (path: Path) => `<${path.join('.')}>`;

const BASES: [string, () => Json][] = [
  ['byte disk', () => payloadFor(ALL_TOGGLES_ON) as unknown as Json],
  ['percent disk', () => percentDiskPayload() as unknown as Json],
  [
    'idle',
    () => {
      const data = quietSpotPayload(false);
      data.incidents = [];
      if (data.host && !('error' in data.host)) data.host.instances = [];
      return data as unknown as Json;
    },
  ],
];

async function mounted(routes: Parameters<typeof mountStatus>[0]['routes'], signedIn = true) {
  const page = mountStatus({
    toggles: ALL_TOGGLES_ON,
    tokens: signedIn ? { access: 'test-access-token' } : {},
    routes,
  });
  await page.settled();
  return page;
}

function notes(page: Mounted): Element[] {
  return Array.from(page.document.querySelectorAll('#panels .err'));
}

/** The paths of `failed` that no note on the page reports. */
function missing(page: Mounted, failed: Path[]): string[] {
  const text = notes(page)
    .map((n) => n.textContent)
    .join('\n');
  return failed.map(sentinel).filter((s) => !text.includes(s));
}

async function unreported(base: () => Json, failed: Path[], keepData = false): Promise<string[]> {
  const body = base();
  for (const path of failed) fail(body, path, sentinel(path), keepData);
  const page = await mounted({ data: [{ status: 200, body }] });
  const lost = missing(page, failed);
  page.window.close();
  return lost;
}

function expectCodeNotes(page: Mounted): void {
  expect(notes(page).length).toBeGreaterThan(0);
  for (const note of notes(page)) expect(note.querySelector('button')?.textContent).toBe('Retry');
  for (const card of page.document.querySelectorAll('#panels .card')) {
    const lines = Array.from(card.querySelectorAll('.err'), (n) => n.textContent);
    expect(lines).toEqual([...new Set(lines)]);
  }
}

describe('payload error keys', () => {
  it('are found in the schemas', () => {
    expect(PAYLOAD_PATHS.map((p) => p.join('.'))).toContain('image.images.[].error');
    expect(SERIES_PATHS.map((p) => p.join('.'))).toContain('data.disk_used_percent_error');
  });

  describe.each(PAYLOAD_PATHS.map((p) => [p.join('.'), p] as const))('%s', (_name, path) => {
    it.each(BASES)(
      'is reported alone (%s)',
      async (_base, base) => {
        expect(await unreported(base, [path])).toEqual([]);
        expect(await unreported(base, [path], true)).toEqual([]);
      },
      SLOW,
    );

    it(
      'is reported beside each other failure',
      async () => {
        const lost: string[] = [];
        for (const other of PAYLOAD_PATHS) {
          if (other === path || !canCoexist(path, other)) continue;
          const base = BASES[0]?.[1] as () => Json;
          const gone = await unreported(base, [path, other]);
          if (gone.length > 0) lost.push(`beside ${other.join('.')}: ${gone.join(' ')}`);
        }
        expect(lost).toEqual([]);
      },
      SLOW,
    );

    it.each(CODES)('offers Retry for "%s"', async (code) => {
      const body = payloadFor(ALL_TOGGLES_ON) as unknown as Json;
      fail(body, path, code);
      const page = await mounted({ data: [{ status: 200, body }] });
      expectCodeNotes(page);
      page.window.close();
    });
  });

  const fields = PAYLOAD_PATHS.filter((p) => p.at(-1) !== 'error');
  const panels = PAYLOAD_PATHS.filter((p) => p.at(-1) === 'error' && p.length === 2);

  it.each([
    ['every field error', fields],
    ['every panel error', panels],
  ])('%s at once is reported', async (_name, failed) => {
    for (const [, base] of BASES.slice(0, 2)) {
      expect(await unreported(base, failed)).toEqual([]);
    }
    const body = payloadFor(ALL_TOGGLES_ON) as unknown as Json;
    for (const path of failed) fail(body, path, 'unavailable');
    const page = await mounted({ data: [{ status: 200, body }] });
    expectCodeNotes(page);
    page.window.close();
  });

  const publicKeys = ['reliability', 'incidents', 'changes', 'interruptions'];

  it.each(BASES)('on the public view are all reported (%s)', async (_base, base) => {
    for (const path of PAYLOAD_PATHS.filter((p) => publicKeys.includes(p[0] ?? ''))) {
      const data = base();
      fail(data, path, sentinel(path));
      const body = publicFrom(data as unknown as Parameters<typeof publicFrom>[0]);
      const page = await mounted({ public: [{ status: 200, body }] }, false);
      expect(missing(page, [path])).toEqual([]);
      page.window.close();
    }
  });
});

const END = '2026-05-09T12:00:00Z';

/** Pans each of `titles` back one window and returns the page once they settle. */
async function panned(panel: string, titles: string[], data: unknown): Promise<Mounted> {
  const page = await mounted({
    data: [{ status: 200, body: payloadFor(ALL_TOGGLES_ON) }],
    series: [{ status: 200, body: { panel, range: '30d', end: END, data } }],
  });
  for (const title of titles) {
    const card = Array.from(page.document.querySelectorAll('.card')).find(
      (c) => c.querySelector('h3')?.textContent === title,
    );
    const earlier = Array.from(card?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent === '◀',
    );
    if (!earlier) throw new Error(`status-error-notes: "${title}" cannot pan`);
    earlier.click();
  }
  const requests = () => page.fetchCalls.filter((c) => c.url.startsWith('/status/series')).length;
  await waitUntil(() => requests() === titles.length);
  await waitUntil(() => page.document.querySelector('[aria-busy]') === null);
  return page;
}

function hostData(failed: Path[], message: (path: Path) => string): Json {
  const range = '30d';
  const body = { ...seriesFor(ALL_TOGGLES_ON, 'host_metrics', range, END) } as unknown as Json;
  for (const path of failed) fail(body, path, message(path));
  return body.data as Json;
}

describe('series error keys', () => {
  const fields = SERIES_PATHS.filter((p) => p.at(-1) !== 'error');
  const whole = SERIES_PATHS.filter((p) => p.at(-1) === 'error');

  it.each([
    ['reliability', 'Reliability'],
    ['host_metrics', 'Host'],
    ['host_metrics', 'Storage'],
    ['bedrock', 'Bedrock'],
  ])('a failed %s window is reported on %s', async (panel, title) => {
    for (const path of whole) {
      const page = await panned(panel, [title], { error: sentinel(path) });
      expect(missing(page, [path])).toEqual([]);
      page.window.close();
    }
  });

  const sets: [string, Path[]][] = [
    ...fields.map((p): [string, Path[]] => [p.join('.'), [p]]),
    ...fields.flatMap((a, i) =>
      fields
        .slice(i + 1)
        .map((b): [string, Path[]] => [`${a.join('.')} and ${b.join('.')}`, [a, b]]),
    ),
    ['every metric', fields],
  ];

  it.each(sets)('%s: reported in the panned window', async (_name, failed) => {
    const page = await panned('host_metrics', ['Host', 'Storage'], hostData(failed, sentinel));
    expect(missing(page, failed)).toEqual([]);
    page.window.close();
  });

  it.each(CODES)('offers Retry for every metric "%s"', async (code) => {
    const data = hostData(fields, () => code);
    const page = await panned('host_metrics', ['Host', 'Storage'], data);
    expectCodeNotes(page);
    page.window.close();
  });
});
