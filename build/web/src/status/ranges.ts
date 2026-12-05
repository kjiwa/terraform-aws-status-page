import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { GETStatusDataResponse, RangeKey } from '../generated/status-payload';
import { fmtDate } from '../shared/format';

export type { RangeKey };

/** Shared by every panel with a range selector; the payload lists them in render order. */
export type RangeSpec = GETStatusDataResponse['ranges'][number];

export const RangesContext = createContext<RangeSpec[] | undefined>(undefined);

/** Throws on a payload without ranges, which the panel's boundary reports. */
export function useRanges(): RangeSpec[] {
  const ranges = useContext(RangesContext);
  if (!ranges) throw new Error('the payload has no ranges');
  return ranges;
}

export function specOf(ranges: RangeSpec[], key: RangeKey): RangeSpec {
  const spec = ranges.find((r) => r.key === key);
  if (!spec) throw new Error(`the payload has no "${key}" range`);
  return spec;
}

/**
 * One opening window for every card: a per-panel default is really a claim
 * about how much history that panel happens to have, which drifts as the
 * deployment ages. Cards stay independently switchable after load.
 */
export const DEFAULT_RANGE: RangeKey = '30d';

/** available: the range keys with data, in the payload's display order. */
export function availableRanges(ranges: RangeSpec[], has: (key: RangeKey) => boolean): RangeKey[] {
  return ranges.map((r) => r.key).filter(has);
}

/** The default range if it has data, else the first available one. */
export function defaultSelected(available: RangeKey[]): RangeKey | undefined {
  return available.includes(DEFAULT_RANGE) ? DEFAULT_RANGE : available[0];
}

export interface TimeWindow {
  startMs: number;
  endMs: number;
}

export interface Grid extends TimeWindow {
  count: number;
  cellMs: number;
}

/** `range`'s grid, its cells tiling back from `endMs`. */
export function gridFor(range: RangeSpec, endMs: number): Grid {
  const { cells: count, cell_s } = range;
  const cellMs = cell_s * 1000;
  return { startMs: endMs - count * cellMs, endMs, count, cellMs };
}

/** The cell an instant falls in, or -1 outside the grid. */
export function cellOf(grid: Grid, ms: number): number {
  if (ms < grid.startMs || ms > grid.endMs) return -1;
  return Math.min(grid.count - 1, Math.floor((ms - grid.startMs) / grid.cellMs));
}

/**
 * How far in the past the middle of cell `index` (of `count`) sits within
 * `range`'s window -- approximate ("≈"), since a cell spans a duration, not
 * an instant. Host/Bedrock's charts carry no timestamps, and Host.tsx
 * deliberately never fabricates a clock time from a bucket count (see
 * capacityText()'s neighboring comment) -- this isn't that: it's the
 * range's own known span divided across its own known cell count, a fact
 * the payload already implies rather than a synthesized cadence.
 *
 * pannedEnd: the server's own echoed <pathPrefix>/series `end` (see series.ts),
 * when the caller is showing a panned window rather than the live one --
 * "≈3d ago" is false once the window no longer ends at now, so this reads
 * "≈3d before <pannedEnd>" instead. Omit it (or pass null) for the live,
 * unpanned case, which keeps the original "X ago" phrasing unchanged.
 */
export function relativeLabel(
  range: RangeSpec,
  index: number,
  count: number,
  pannedEnd?: string | null,
): string {
  if (count <= 0) return 'now';
  const cellWidth = range.window_s / count;
  const agoS = (count - 1 - index + 0.5) * cellWidth;
  const phrase = (base: string) =>
    pannedEnd ? `${base} before ${fmtDate(pannedEnd)}` : agoS < 60 ? base : `${base} ago`;
  if (agoS < 60) return phrase('≈now');
  const minutes = agoS / 60;
  if (minutes < 60) return phrase(`≈${Math.round(minutes)}m`);
  const hours = minutes / 60;
  if (hours < 24) return phrase(`≈${Math.round(hours)}h`);
  return phrase(`≈${Math.round(hours / 24)}d`);
}

/**
 * Host/Storage/Bedrock's LineChart opts.xStart/xEnd -- "<range> ago" /
 * "now" is the same "false when panned" defect relativeLabel's own
 * pannedEnd param exists to fix, applied to the chart's axis labels rather
 * than its scrub readout. pannedEnd is the server's echoed <pathPrefix>/series
 * `end` (see series.ts); omit it (or pass null) for the live, unpanned
 * case, which keeps the original labels unchanged.
 */
export function windowAxisLabels(
  range: RangeKey | undefined,
  pannedEnd?: string | null,
): { xStart: string; xEnd: string } {
  if (!pannedEnd) return { xStart: `${range} ago`, xEnd: 'now' };
  return { xStart: `${range} before ${fmtDate(pannedEnd)}`, xEnd: fmtDate(pannedEnd) };
}
