import { useState } from 'preact/hooks';
import type {
  Episode,
  PanelError,
  Reliability as ReliabilityData,
  ReliabilityCell,
  ReliabilityRange,
} from '../../generated/status-payload';
import { fmtDuration, fmtPct, fmtThreshold } from '../../shared/format';
import { LineChart } from '../charts/LineChart';
import { cellIncidents, incidentsText, medianRecovery, stripWindow } from '../events';
import { useInspector, useResettableIndex } from '../inspect';
import {
  availableRanges,
  defaultSelected,
  useRanges,
  type RangeKey,
  type RangeSpec,
} from '../ranges';
import { useSeries } from '../series';
import { Card, ErrNote } from '../ui/Card';
import { Inspector } from '../ui/Inspector';
import { LegendPair } from '../ui/LegendPair';
import { RangeSelector } from '../ui/RangeSelector';
import { Kv } from '../ui/Kv';
import { StatRow } from '../ui/StatRow';
import { ToggleGroup } from '../ui/ToggleGroup';
import { WindowNav } from '../ui/WindowNav';

/**
 * Reliability panel: uptime tiles, reliability strip with scrub inspector
 * (see inspect.ts), and the latency chart. `counting`, `selected` (the
 * detail range), and two independent scrub indices are all card-local UI
 * state.
 */

// Fallback thresholds only, used if a payload somehow lacks them; the
// authoritative values come from reliability.slo_good_threshold/
// slo_warn_threshold so both routes and this page color cells -- and label
// the legend -- identically without hardcoding the same numbers twice.
const SLO_GOOD_FALLBACK = 0.999;
const SLO_WARN_FALLBACK = 0.95;

const RECOVERY_DAYS = 30;

const COUNTING: [string, string][] = [
  ['all', 'All outages'],
  ['unplanned', 'Unplanned only'],
];

function cellClass(cell: ReliabilityCell, good: number, warn: number): string {
  let band: string;
  if (!cell.samples) band = 'c-gray';
  else if (cell.avg !== null && cell.avg >= good) band = 'c-good';
  else if (cell.avg !== null && cell.avg >= warn) band = 'c-warn';
  else band = 'c-bad';
  return cell.partial ? `${band} c-partial` : band;
}

/**
 * Scrub readout string for a reliability strip cell, used both as the strip's
 * <Inspector> line and as its role="slider" aria-valuetext (see the strip's
 * JSX below).
 */
function cellDetail(cell: ReliabilityCell, r: ReliabilityRange): string {
  const pct = cell.avg === null || cell.avg === undefined ? null : cell.avg * 100;
  let title = `${cell.label} UTC · ${fmtPct(pct)}`;
  // Measured downtime, not a threshold band: scaling by samples/
  // expected_samples reports downtime across the checks that actually
  // reported, rather than extrapolating over minutes CloudWatch has no
  // data for.
  const down =
    cell.avg === null || cell.avg === undefined || !cell.expected_samples
      ? null
      : (1 - cell.avg) * (cell.samples / cell.expected_samples) * r.cell_s;
  if (down !== null && Math.round(down) >= 1) title += ` · ${fmtDuration(down)} down`;
  if (cell.partial) {
    const checks = cell.expected_samples
      ? `${cell.samples}/${cell.expected_samples}`
      : cell.samples;
    title += ` (in progress, ${checks} checks)`;
  }
  return title;
}

// role="img" with a computed aria-label carries the strip's meaning for a
// screen reader as one summary rather than 24-90 unlabelled divs. Reused
// unchanged as the slider's own aria-label (see the strip's JSX below) --
// the strip is interactive (role="slider"), and this provides its
// accessible name.
function stripSummary(cells: ReliabilityCell[], good: number, warn: number): string {
  let goodCount = 0,
    warnCount = 0,
    badCount = 0,
    noDataCount = 0;
  cells.forEach((cell) => {
    if (!cell.samples) noDataCount++;
    else if (cell.avg !== null && cell.avg >= good) goodCount++;
    else if (cell.avg !== null && cell.avg >= warn) warnCount++;
    else badCount++;
  });
  let summary =
    `${cells.length} cells: ${goodCount} at or above ${fmtThreshold(good)}, ` +
    `${warnCount} at or above ${fmtThreshold(warn)}, ${badCount || 'none'} below ${fmtThreshold(warn)}`;
  if (noDataCount) summary += `, ${noDataCount} with no data`;
  return summary;
}

// Index of the last non-null entry in a latency series -- not just the
// "current" p50/p90 value, but which cell it came from, so the caller can
// also look up that cell's server-supplied label.
function lastDefinedIndex(arr: (number | null)[]): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null && arr[i] !== undefined) return i;
  }
  return -1;
}

function seriesHasData(arr: ({ p50: number | null; p90: number | null } | null)[]): boolean {
  return arr.some(
    (b) =>
      b && ((b.p50 !== null && b.p50 !== undefined) || (b.p90 !== null && b.p90 !== undefined)),
  );
}

function latencyLabel(name: string, v: number | null | undefined): string {
  return `${name} ${v === null || v === undefined ? '—' : Math.round(v) + ' ms'}`;
}

function latencyValueText(p50: number | null | undefined, p90: number | null | undefined): string {
  return `${latencyLabel('p50', p50)}, ${latencyLabel('p90', p90)}`;
}

function uptimeTiles(
  specs: RangeSpec[],
  ranges: Partial<Record<RangeKey, ReliabilityRange>>,
  counting: 'all' | 'unplanned',
  decimals: ReliabilityData['decimals'],
): [string, string, string?][] {
  return specs.map(({ key }) => {
    const rr = ranges[key];
    // The measurement floor is a property of the probe series, not of
    // which downtime the reader is counting, so it is the same either way.
    const title =
      rr && rr.checks
        ? `±${fmtPct(100 / rr.checks, decimals)} · ${rr.checks.toLocaleString()} checks`
        : undefined;
    // "unplanned" excludes minutes inside a planned=true episode from both
    // sides of the ratio.
    const v = rr ? (counting === 'all' ? rr.uptime : rr.uptime_excl_planned) : null;
    return [fmtPct(v, decimals), key, title];
  });
}

function UptimeTiles({
  tiles,
  episodes,
  counting,
  mountedAtMs,
}: {
  tiles: [string, string, string?][];
  episodes: Episode[] | PanelError | undefined;
  counting: 'all' | 'unplanned';
  mountedAtMs: number;
}) {
  const recovery = Array.isArray(episodes)
    ? medianRecovery(episodes, mountedAtMs, RECOVERY_DAYS, counting === 'all')
    : null;
  // aria-live: toggling swaps the numbers in place, which
  // aria-pressed on the buttons alone would not announce.
  return (
    <div aria-live="polite">
      <StatRow items={tiles} />
      {recovery && (
        <>
          <Kv
            pairs={[[`Median recovery, last ${RECOVERY_DAYS} days`, fmtDuration(recovery.seconds)]]}
          />
          <p class="note">
            Median outage duration across {recovery.count}{' '}
            {recovery.count === 1 ? 'outage' : 'outages'} that started in the last {RECOVERY_DAYS}{' '}
            days{counting === 'unplanned' ? ', planned outages excluded' : ''}.
          </p>
        </>
      )}
    </div>
  );
}

function stripReadout(
  r: ReliabilityRange | undefined,
  index: number,
  episodes: Episode[] | PanelError | undefined,
): string {
  const stripCell = r && index >= 0 ? r.cells[index] : undefined;
  const window = r ? stripWindow(r.cells, r.cell_s) : null;
  const named =
    window && index >= 0 && Array.isArray(episodes)
      ? incidentsText(cellIncidents(window, index, episodes))
      : '';
  return stripCell && r ? [cellDetail(stripCell, r), named].filter(Boolean).join(' · ') : '';
}

function Strip({
  r,
  good,
  warn,
  inspector,
  episodes,
}: {
  r: ReliabilityRange | undefined;
  good: number;
  warn: number;
  inspector: ReturnType<typeof useInspector>;
  episodes: Episode[] | PanelError | undefined;
}) {
  const cellCount = r ? r.cells.length : 0;
  const restingStripIndex = cellCount > 0 ? cellCount - 1 : -1;
  const stripIndex = inspector.index ?? restingStripIndex;
  const stripCell = r && stripIndex >= 0 ? r.cells[stripIndex] : undefined;
  const readout = stripReadout(r, stripIndex, episodes);

  return (
    <>
      <div
        class="strip"
        role="slider"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, cellCount - 1)}
        aria-valuenow={Math.max(0, stripIndex)}
        aria-valuetext={readout}
        aria-label={r ? stripSummary(r.cells, good, warn) : undefined}
        onPointerMove={inspector.onPointerMove}
        onPointerDown={inspector.onPointerDown}
        onPointerLeave={inspector.onPointerLeave}
        onKeyDown={inspector.onKeyDown}
      >
        {r?.cells.map((cell, i) => (
          <div key={i} aria-hidden="true" class={cellClass(cell, good, warn)} />
        ))}
      </div>
      {stripCell && r && <Inspector cls="strip-key">{readout}</Inspector>}
      {/* Built once, not per-range: the legend states percentage
          thresholds, which don't depend on a range's cell width. */}
      <p class="note legend-groups">
        <span class="legend-group">
          <LegendPair cls="c-good" label={`≥${fmtThreshold(good)}`} />
          <LegendPair cls="c-warn" label={`≥${fmtThreshold(warn)}`} />
          <LegendPair cls="c-bad" label={`<${fmtThreshold(warn)}`} />
        </span>
        <span class="legend-group">
          <LegendPair cls="c-gray" label="no data" />
          <LegendPair cls="c-partial" label="in progress" />
        </span>
      </p>
    </>
  );
}

function Latency({
  r,
  selected,
  index,
  onIndex,
}: {
  r: ReliabilityRange;
  selected: RangeKey | undefined;
  index: number | null;
  onIndex: (i: number | null) => void;
}) {
  const probe = r.latency?.probe || [];
  if (!seriesHasData(probe)) return null;
  const p50Values = probe.map((b) => (b ? b.p50 : null));
  const p90Values = probe.map((b) => (b ? b.p90 : null));
  const i50 = lastDefinedIndex(p50Values);
  const i90 = lastDefinedIndex(p90Values);
  const restingLatencyIndex = Math.max(i50, i90);

  // At rest (index === null) this is exactly the original's
  // lastP50/lastP90/scopeText -- independent per-series lastDefinedIndex,
  // scope from max(i50, i90). Inspecting a specific index instead reads
  // both series at that one index, rendering "—" for a null -- the "one
  // function, called at the resting index when not inspecting" shape the
  // parent plan asks for.
  const effectiveLatencyIndex = index ?? restingLatencyIndex;
  const p50AtIdx = effectiveLatencyIndex >= 0 ? p50Values[effectiveLatencyIndex] : null;
  const p90AtIdx = effectiveLatencyIndex >= 0 ? p90Values[effectiveLatencyIndex] : null;
  const scopeAtIdx =
    effectiveLatencyIndex >= 0 && r.cells[effectiveLatencyIndex]
      ? `· ${r.cells[effectiveLatencyIndex].label} UTC`
      : null;
  const note = 'Synthetic probe to the home page, not real user traffic.';

  return (
    <>
      <h4>Latency</h4>
      <p class="note">{note}</p>
      <LineChart
        series={[
          { values: p50Values, colorVar: '--sp-chart-1' },
          { values: p90Values, colorVar: '--sp-chart-2' },
        ]}
        opts={{
          min: 0,
          yFormat: (v) => v + ' ms',
          xStart: r.cells[0]?.label,
          xEnd: r.cells[r.cells.length - 1]?.label,
          ariaLabel: `Latency p50 and p90, milliseconds, over ${selected}`,
          describeIndex: (i) =>
            `${latencyValueText(p50Values[i], p90Values[i])}${
              r.cells[i] ? `, ${r.cells[i].label} UTC` : ''
            }`,
        }}
        inspect={{ index, onIndex }}
      />
      <Inspector>
        <LegendPair cls="c-chart1" label={latencyLabel('p50', p50AtIdx)} />
        <LegendPair cls="c-chart2" label={latencyLabel('p90', p90AtIdx)} />
        {scopeAtIdx && <span>{scopeAtIdx}</span>}
      </Inspector>
    </>
  );
}

function useReliabilityRange(d: ReliabilityData | PanelError | undefined) {
  // The panned window's own end, null at rest -- see series.ts's
  // useSeries(). Independent of `counting`: panning the strip has no bearing
  // on which downtime is counted.
  const [end, setEnd] = useState<string | null>(null);

  const ranges: Partial<Record<RangeKey, ReliabilityRange>> =
    (d && !('error' in d) && d.ranges) || {};
  const specs = useRanges();
  const available = availableRanges(specs, (key) => !!ranges[key]);
  const [selected, setSelected] = useState<RangeKey | undefined>(() => defaultSelected(available));
  const series = useSeries<ReliabilityData>('reliability', selected, end);
  // Panning replaces only the strip/latency-chart data for `selected` --
  // the five uptime tiles keep reading `ranges` (the live payload)
  // directly, unaffected by `r`.
  const seriesR =
    series.data && !('error' in series.data) && selected ? series.data.ranges[selected] : undefined;
  const r = seriesR ?? (selected ? ranges[selected] : undefined);
  return { specs, ranges, available, selected, setSelected, end, setEnd, series, r };
}

function ReliabilityError({ message }: { message: string }) {
  return (
    <Card title="Reliability">
      <ErrNote message={message} />
    </Card>
  );
}

export function Reliability({
  d,
  episodes,
  canPan,
}: {
  d: ReliabilityData | PanelError | undefined;
  episodes?: Episode[] | PanelError;
  canPan?: boolean;
}) {
  const [counting, setCounting] = useState<'all' | 'unplanned'>('all');
  // Read once at mount, as WindowNav does: render must not call the clock.
  const [mountedAtMs] = useState(() => Date.now());
  const { specs, ranges, available, selected, setSelected, end, setEnd, series, r } =
    useReliabilityRange(d);

  // Two independent scrub surfaces, computed before any early return (hook
  // call order must not depend on `d`'s shape) -- resetKey drops each back
  // to resting whenever the array it indexes into could have changed size
  // or content out from under it: a range switch or a pan for the strip, a
  // range switch or a pan for the latency chart.
  const stripInspector = useInspector(r ? r.cells.length : 0, `${selected}:${end}`);
  const [latencyIndex, setLatencyIndex] = useResettableIndex(`${selected}:${end}`);

  if (!d) return null;
  if ('error' in d) return <ReliabilityError message={d.error} />;

  const good = d.slo_good_threshold ?? SLO_GOOD_FALLBACK;
  const warn = d.slo_warn_threshold ?? SLO_WARN_FALLBACK;

  return (
    <Card title="Reliability">
      <ToggleGroup
        items={COUNTING}
        selected={counting}
        onSelect={(v) => setCounting(v as 'all' | 'unplanned')}
        ariaLabel="Downtime counted"
      />
      <UptimeTiles
        tiles={uptimeTiles(specs, ranges, counting, d.decimals)}
        episodes={episodes}
        counting={counting}
        mountedAtMs={mountedAtMs}
      />

      {/* The selector governs the strip and latency chart below it, not
          the five tiles above -- grouped and hairline-bordered (see
          .range-scope) so that scope reads unambiguously instead of
          looking like it might filter the tile row it sits directly
          beneath. */}
      <div class="range-scope" role="group" aria-label="Uptime detail range">
        <RangeSelector
          available={available}
          selected={selected ?? ''}
          onSelect={(v) => setSelected(v as RangeKey)}
        />
        {canPan && selected && (
          <WindowNav range={selected} end={end} echoedEnd={series.end} onChange={setEnd} />
        )}
        {series.error && <ErrNote message={series.error} />}
        <div class={series.loading ? 'panning' : undefined} aria-busy={series.loading || undefined}>
          <Strip r={r} good={good} warn={warn} inspector={stripInspector} episodes={episodes} />
          {r && (
            <Latency r={r} selected={selected} index={latencyIndex} onIndex={setLatencyIndex} />
          )}
        </div>
      </div>
    </Card>
  );
}
