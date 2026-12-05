import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Host as HostData, HostMetrics, PanelError } from '../../generated/status-payload';
import { fmtDate, fmtDuration, fmtPct } from '../../shared/format';
import type { ChartSeries } from '../charts/LineChart';
import { LineChart } from '../charts/LineChart';
import { useResettableIndex } from '../inspect';
import { groupStateLabel, lifecycleLabel } from '../labels';
import {
  availableRanges,
  defaultSelected,
  relativeLabel,
  specOf,
  useRanges,
  windowAxisLabels,
  type RangeKey,
} from '../ranges';
import { useSeries } from '../series';
import { Card, ErrNote, ErrNotes, SeriesNotes, type Failure } from '../ui/Card';
import { Identifiers } from '../ui/Identifiers';
import { Inspector } from '../ui/Inspector';
import { Kv, type KvValue } from '../ui/Kv';
import { LegendPair } from '../ui/LegendPair';
import { RangeSelector } from '../ui/RangeSelector';
import { WindowNav } from '../ui/WindowNav';

/**
 * m (host_metrics) is a distinct, independently-gated payload merged in here
 * for the CPU/memory chart rather than rendered as its own card, since CPU
 * is a property of the host this card already describes -- see Storage.tsx,
 * which shares the same `m` for its disk-used meter.
 */
function capacityText(cap: { desired: number; min: number; max: number }): string {
  if (cap.min === cap.max) return String(cap.desired);
  return `${cap.desired} (${cap.min}–${cap.max})`;
}

type Instance = HostData['instances'][number];

// State is the ASG's view and only informs beside a sibling, or when the
// lone instance is not simply in service.
function instancePairs(i: Instance, capacity: HostData['capacity'] | null): [string, KvValue][] {
  const pairs: [string, KvValue][] = [
    ['Type', i.type],
    ['Arch', i.architecture],
    ['AZ', i.az],
    ['Lifecycle', lifecycleLabel(i.lifecycle)],
  ];
  if (!capacity || i.state !== 'InService') pairs.push(['State', groupStateLabel(i.state)]);
  pairs.push(['Launched', fmtDate(i.launch_time)], ['Uptime', fmtDuration(i.uptime_s)]);
  if (capacity) pairs.push(['Capacity', capacityText(capacity)]);
  return pairs;
}

function useHostChart(m: HostMetrics | undefined) {
  // host_metrics drops a failed series entirely rather than zeroing it --
  // CPU and memory fail independently, so whichever of the two came back
  // carries the full CHART_RANGES key set, and either one's own `ranges`
  // object is enough to know what's available.
  const ranges: Partial<Record<RangeKey, (number | null)[]>> =
    m?.cpu_percent?.ranges || m?.mem_used_percent?.ranges || {};
  const available = availableRanges(useRanges(), (key) => ranges[key] !== undefined);
  const [selected, setSelected] = useState<RangeKey | undefined>(() => defaultSelected(available));
  // <pathPrefix>/series?panel=host_metrics also feeds Storage's own chart (a
  // separate call there, with its own range/end -- the two surfaces pan
  // independently even though they share this one endpoint shape).
  const [end, setEnd] = useState<string | null>(null);
  const series = useSeries<HostMetrics>('host_metrics', selected, end);
  const [index, setIndex] = useResettableIndex(`${selected}:${end}`);
  return { available, selected, setSelected, end, setEnd, series, index, setIndex };
}

type HostChart = ReturnType<typeof useHostChart>;

interface HostArrays {
  cpu?: (number | null)[];
  mem?: (number | null)[];
}

// Panning replaces only these two arrays, with no live stand-in for one the
// panned window lacks -- current (see hostKeyItems) and
// every other Host field keep reading the live `m`/`d` props, per the parent
// plan's "Panel wiring" rule.
function hostArrays(m: HostMetrics, chart: HostChart): HostArrays {
  const { selected: key, series } = chart;
  if (!key) return {};
  const shown = series.data ?? m;
  return {
    cpu: shown.cpu_percent?.ranges[key],
    mem: shown.mem_used_percent?.ranges[key],
  };
}

function hostChartSeries(m: HostMetrics, { cpu, mem }: HostArrays): ChartSeries[] {
  const chartSeries: ChartSeries[] = [];
  if (m.cpu_percent && cpu) chartSeries.push({ values: cpu, colorVar: '--sp-chart-1' });
  if (m.mem_used_percent && mem) {
    chartSeries.push({ values: mem, colorVar: '--sp-chart-2' });
  }
  return chartSeries;
}

// At rest (index === null), this is exactly the original's current-
// reading key: CPU/memory's own `current` scalar, read off the 24h
// query's freshest datapoint regardless of which range is selected (see
// host_metrics()'s docstring in status.py) -- deliberately not "the
// range's own last bucket," which can lag current by up to that range's
// own period. Inspecting a specific index instead reads that range's
// ranges[key][i] directly, per the parent plan -- the two are genuinely
// different data (a live scalar vs. a historical per-bucket array), so
// this stays one function with one branch rather than pretending they're
// interchangeable.
function hostKeyItems(
  m: HostMetrics,
  arrays: HostArrays,
  index: number | null,
  when: (i: number) => string,
): ComponentChildren[] {
  const items: ComponentChildren[] = [];
  const cpuV = index === null ? m.cpu_percent?.current : arrays.cpu?.[index];
  const memV = index === null ? m.mem_used_percent?.current : arrays.mem?.[index];
  // 1 decimal, not fmtPct's 2-decimal default: a gauge sampled at
  // 5-minute granularity has no business claiming "1.30%" precision.
  if (m.cpu_percent) {
    items.push(<LegendPair key="cpu" cls="c-chart1" label={`CPU ${fmtPct(cpuV, 1)}`} />);
  }
  if (m.mem_used_percent) {
    items.push(<LegendPair key="mem" cls="c-chart2" label={`memory ${fmtPct(memV, 1)}`} />);
  }
  if (index !== null) items.push(<span key="when">{when(index)}</span>);
  return items;
}

function HostPlot({ m, chart }: { m: HostMetrics; chart: HostChart }) {
  const { selected: key, end, series, index, setIndex } = chart;
  const specs = useRanges();
  const arrays = hostArrays(m, chart);
  const chartSeries = hostChartSeries(m, arrays);
  if (!key || chartSeries.length === 0) return null;
  const rangeCount = Math.max(arrays.cpu?.length ?? 0, arrays.mem?.length ?? 0);
  const echoedEnd = end !== null ? series.end : null;
  const when = (i: number) => relativeLabel(specOf(specs, key), i, rangeCount, echoedEnd);

  return (
    <>
      <LineChart
        series={chartSeries}
        opts={{
          min: 0,
          max: 100,
          yFormat: (v) => v + '%',
          ...windowAxisLabels(key, echoedEnd),
          ariaLabel: `CPU and memory percent used, last ${key}`,
          describeIndex: (i) =>
            `CPU ${fmtPct(arrays.cpu?.[i], 1)}, memory ${fmtPct(arrays.mem?.[i], 1)}, ${when(i)}`,
        }}
        inspect={{ index, onIndex: setIndex }}
      />
      <Inspector>{hostKeyItems(m, arrays, index, when)}</Inspector>
    </>
  );
}

function metricFailures(m: HostMetrics | null | undefined): Failure[] {
  return [
    ['CPU', m?.cpu_percent_error],
    ['Memory', m?.mem_used_percent_error],
  ];
}

function CpuMemory({ m, chart, canPan }: { m: HostMetrics; chart: HostChart; canPan?: boolean }) {
  const { available, selected, setSelected, end, setEnd, series } = chart;
  return (
    <div>
      <h4>CPU & memory</h4>
      <p class="note">
        CPU is the average across the group's instances; memory is the average the instances report.
        Both show percent used.
      </p>
      <RangeSelector
        available={available}
        selected={selected ?? ''}
        onSelect={(v) => setSelected(v as RangeKey)}
      />
      {canPan && selected && (
        <WindowNav range={selected} end={end} echoedEnd={series.end} onChange={setEnd} />
      )}
      <SeriesNotes series={series} metricErrors={metricFailures(series.data)} />
      {/* host_metrics carries no timestamps -- relative labels are
          the honest axis here, not clock times synthesized from a
          bucket count that duplicates a server-side contract. */}
      <div class={series.loading ? 'panning' : undefined} aria-busy={series.loading || undefined}>
        <HostPlot m={m} chart={chart} />
      </div>
    </div>
  );
}

function Instances({ d }: { d: HostData }) {
  const instances = d.instances;
  return (
    <>
      {instances.map((i, n) => (
        <div key={i.id}>
          <h4>{instances.length > 1 ? `Instance ${n + 1}` : 'Instance'}</h4>
          <Kv pairs={instancePairs(i, instances.length === 1 ? d.capacity : null)} />
          <Identifiers
            pairs={[
              ['Instance ID', i.id],
              ['AMI', i.ami_id],
              ['Root volume', i.root_volume_id],
            ]}
          />
        </div>
      ))}
    </>
  );
}

function Fleet({ capacity }: { capacity: HostData['capacity'] }) {
  return (
    <div>
      <h4>Fleet</h4>
      <Kv pairs={[['Capacity', capacityText(capacity)]]} />
    </div>
  );
}

// A whole-call failure is surfaced the same way every other panel's
// top-level error is -- it must not vanish silently just because
// it's merged into a card that also has identity rows to show.
function MetricsErrors({ m }: { m: HostMetrics | PanelError | undefined }) {
  if (m && 'error' in m) return <ErrNote label="CPU & memory" message={m.error} />;
  return <ErrNotes failures={metricFailures(m)} />;
}

/** The card without instance rows, which still reports the metrics it cannot draw. */
function HostNotice({
  m,
  children,
}: {
  m: HostMetrics | PanelError | undefined;
  children: ComponentChildren;
}) {
  return (
    <Card title="Host">
      {children}
      <MetricsErrors m={m} />
    </Card>
  );
}

export function Host({
  d,
  m,
  canPan,
}: {
  d: HostData | PanelError | undefined;
  m: HostMetrics | PanelError | undefined;
  canPan?: boolean;
}) {
  const metrics = m && !('error' in m) ? m : undefined;
  const chart = useHostChart(metrics);

  if (!d) return null;
  if ('error' in d) {
    return (
      <HostNotice m={m}>
        <ErrNote message={d.error} />
      </HostNotice>
    );
  }
  if (d.instances.length === 0) {
    return (
      <HostNotice m={m}>
        <p class="note">No running instance (environment asleep?).</p>
      </HostNotice>
    );
  }

  return (
    <Card title="Host">
      <div class="subgrid">
        <Instances d={d} />
        {d.instances.length > 1 && <Fleet capacity={d.capacity} />}
        {metrics && chart.available.length > 0 && (
          <CpuMemory m={metrics} chart={chart} canPan={canPan} />
        )}
      </div>
      <MetricsErrors m={m} />
    </Card>
  );
}
