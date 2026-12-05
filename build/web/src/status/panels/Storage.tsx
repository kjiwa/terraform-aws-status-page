import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type {
  HostMetrics,
  HostMetricSeries,
  PanelError,
  Storage as StorageData,
} from '../../generated/status-payload';
import { fmtBool, fmtBytes, fmtPct } from '../../shared/format';
import type { ChartSeries } from '../charts/LineChart';
import { LineChart } from '../charts/LineChart';
import { useResettableIndex } from '../inspect';
import { volumeStateLabel } from '../labels';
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
import { Bar } from '../ui/Bar';
import { Card, ErrNote, ErrNotes, SeriesNotes, type Failure } from '../ui/Card';
import { Identifiers } from '../ui/Identifiers';
import { Inspector } from '../ui/Inspector';
import { Kv, type KvValue } from '../ui/Kv';
import { LegendPair } from '../ui/LegendPair';
import { RangeSelector } from '../ui/RangeSelector';
import { WindowNav } from '../ui/WindowNav';

type Volume = NonNullable<StorageData['volumes']>[number];

interface DiskMeter {
  usedPct: number;
  sizeGb: number;
  usedGb: number;
}

// m (host_metrics) is shared with Host.tsx -- merged in here only for the
// disk-used meter, since disk belongs to the volume this card describes.
// Independent of the volume/media rows above: a whole-call host_metrics
// failure (or the data volume itself lacking a known size) simply omits the
// meter, matching the original's single combined guard.
function diskMeter(
  m: HostMetrics | PanelError | undefined,
  sizeGb: number | null,
): DiskMeter | null {
  if (!m || 'error' in m) return null;
  const usedPct = m.disk_used_percent?.current;
  if (usedPct === null || usedPct === undefined || !sizeGb) return null;
  return { usedPct, sizeGb, usedGb: sizeGb * (usedPct / 100) };
}

/** "<used> of <total> (<pct>%)" for one volume's byte pair -- null if that
 * role hasn't published yet (per-metric error isolation, or the AMI hasn't
 * rolled since VOLUME_METRICS_ENABLED went on). The percent this derives is
 * against the filesystem's own measured size, not the EC2 volume's
 * allocated size_gb -- the two differ (ext4 overhead). */
function usedRow(m: HostMetrics | PanelError | undefined, role: 'data' | 'root'): string | null {
  if (!m || 'error' in m) return null;
  const used = role === 'data' ? m.disk_used_bytes_data?.current : m.disk_used_bytes_root?.current;
  const total =
    role === 'data' ? m.disk_total_bytes_data?.current : m.disk_total_bytes_root?.current;
  if (used === null || used === undefined || !total) return null;
  return `${fmtBytes(used)} of ${fmtBytes(total)} (${((used / total) * 100).toFixed(1)}%)`;
}

/** Which path to render: chosen by what the payload contains, never by a
 * flag. Either role publishing is enough (per-metric error isolation means one
 * can fail independently of the other). */
function hasByteSeries(m: HostMetrics | PanelError | undefined): boolean {
  if (!m || 'error' in m) return false;
  return m.disk_used_bytes_data?.current != null || m.disk_used_bytes_root?.current != null;
}

/** Per-cell used/total, never used/current-total: DiskTotalBytes steps when
 * the volume is resized, and dividing every cell by today's capacity would
 * restate history at a size that volume never had. Exported for direct unit
 * coverage of the resize-step and missing-total cases -- see
 * status-storage.test.ts. */
export function pctRange(
  used: HostMetricSeries | undefined,
  total: HostMetricSeries | undefined,
  key: RangeKey,
): (number | null)[] | undefined {
  const u = used?.ranges[key];
  const t = total?.ranges[key];
  if (!u || !t) return undefined;
  return u.map((v, i) => {
    const cap = t[i];
    return v == null || cap == null || cap <= 0 ? null : (v / cap) * 100;
  });
}

export function pctCurrent(
  used: HostMetricSeries | undefined,
  total: HostMetricSeries | undefined,
): number | null {
  const u = used?.current;
  const t = total?.current;
  return u == null || t == null || t <= 0 ? null : (u / t) * 100;
}

function VolumeColumn({
  title,
  v,
  used,
}: {
  title: string;
  v: Volume | undefined;
  used: string | null;
}) {
  const pairs: [string, KvValue][] = [
    ['Size', v ? `${v.size_gb} GiB` : null],
    ['Type', v ? v.type : null],
    ['IOPS', v ? v.iops : null],
    ['Encrypted', v ? fmtBool(v.encrypted) : null],
    ['State', v?.state ? volumeStateLabel(v.state) : null],
  ];
  if (used) pairs.push(['Used', used]);
  return (
    <div>
      <h4>{title}</h4>
      <Kv pairs={pairs} />
      {v && (
        <Identifiers
          pairs={
            v.instance_id
              ? [
                  ['Volume ID', v.id],
                  ['Instance ID', v.instance_id],
                ]
              : [['Volume ID', v.id]]
          }
        />
      )}
    </div>
  );
}

function VolumeColumns({
  dataVolume,
  rootVolumes,
  m,
  byBytes,
}: {
  dataVolume: Volume | undefined;
  rootVolumes: Volume[];
  m: HostMetrics | PanelError | undefined;
  byBytes: boolean;
}) {
  return (
    <>
      {dataVolume && (
        <VolumeColumn
          title="Data volume"
          v={dataVolume}
          used={byBytes ? usedRow(m, 'data') : null}
        />
      )}
      {rootVolumes.length === 0 && (
        <VolumeColumn
          title="Root volume"
          v={undefined}
          used={byBytes ? usedRow(m, 'root') : null}
        />
      )}
      {rootVolumes.map((v, n) => (
        <VolumeColumn
          key={v.id}
          title={rootVolumes.length > 1 ? `Root volume ${n + 1}` : 'Root volume'}
          v={v}
          used={byBytes && rootVolumes.length === 1 ? usedRow(m, 'root') : null}
        />
      ))}
    </>
  );
}

function Media({ d }: { d: StorageData }) {
  const hasObjectCount = d.bucket_object_count !== null && d.bucket_object_count !== undefined;
  const hasMedia =
    hasObjectCount || (d.bucket_size_bytes !== null && d.bucket_size_bytes !== undefined);
  if (!hasMedia) return null;
  return (
    <div>
      <h4>Media</h4>
      <Kv
        pairs={[
          ['Media size', fmtBytes(d.bucket_size_bytes)],
          ['Media objects', hasObjectCount ? d.bucket_object_count : null],
        ]}
      />
      {hasObjectCount && (
        <p class="note">
          Count includes non-current versions, which expire 90 days after replacement.
        </p>
      )}
    </div>
  );
}

function useDiskChart(m: HostMetrics | undefined) {
  // A range is renderable only if used AND total both have it -- pctRange
  // returns undefined otherwise, which would otherwise plot a partial or
  // divide-by-nothing chart.
  const usedRanges: HostMetricSeries['ranges'] | undefined =
    m?.disk_used_bytes_data?.ranges || m?.disk_used_bytes_root?.ranges || undefined;
  const totalRanges: HostMetricSeries['ranges'] | undefined =
    m?.disk_total_bytes_data?.ranges || m?.disk_total_bytes_root?.ranges || undefined;
  const available = availableRanges(
    useRanges(),
    (key) => usedRanges?.[key] !== undefined && totalRanges?.[key] !== undefined,
  );
  const [selected, setSelected] = useState<RangeKey | undefined>(() => defaultSelected(available));
  // A separate GET <pathPrefix>/series?panel=host_metrics call from Host's own
  // (see that file's comment) -- same endpoint shape, independent range/
  // end, since Storage's chart pans on its own schedule.
  const [end, setEnd] = useState<string | null>(null);
  const series = useSeries<HostMetrics>('host_metrics', selected, end);
  const [index, setIndex] = useResettableIndex(`${selected}:${end}`);
  return { available, selected, setSelected, end, setEnd, series, index, setIndex };
}

type DiskChart = ReturnType<typeof useDiskChart>;

interface DiskArrays {
  dataPct?: (number | null)[];
  rootPct?: (number | null)[];
  dataBytes?: (number | null)[];
  rootBytes?: (number | null)[];
}

function diskArrays(src: HostMetrics, key: RangeKey | undefined): DiskArrays {
  if (!key) return {};
  return {
    dataPct: pctRange(src.disk_used_bytes_data, src.disk_total_bytes_data, key),
    rootPct: pctRange(src.disk_used_bytes_root, src.disk_total_bytes_root, key),
    dataBytes: src.disk_used_bytes_data?.ranges[key],
    rootBytes: src.disk_used_bytes_root?.ranges[key],
  };
}

function diskChartSeries(m: HostMetrics, { dataPct, rootPct }: DiskArrays): ChartSeries[] {
  const chartSeries: ChartSeries[] = [];
  if (m.disk_used_bytes_data && dataPct) {
    chartSeries.push({ values: dataPct, colorVar: '--sp-chart-1' });
  }
  if (m.disk_used_bytes_root && rootPct) {
    chartSeries.push({ values: rootPct, colorVar: '--sp-chart-2' });
  }
  return chartSeries;
}

function currentKeyItems(m: HostMetrics): ComponentChildren[] {
  const items: ComponentChildren[] = [];
  if (m.disk_used_bytes_data) {
    const pct = pctCurrent(m.disk_used_bytes_data, m.disk_total_bytes_data);
    items.push(
      <LegendPair
        key="data"
        cls="c-chart1"
        label={`data ${fmtPct(pct, 1)} (${fmtBytes(m.disk_used_bytes_data.current)})`}
      />,
    );
  }
  if (m.disk_used_bytes_root) {
    const pct = pctCurrent(m.disk_used_bytes_root, m.disk_total_bytes_root);
    items.push(
      <LegendPair
        key="root"
        cls="c-chart2"
        label={`root ${fmtPct(pct, 1)} (${fmtBytes(m.disk_used_bytes_root.current)})`}
      />,
    );
  }
  return items;
}

function indexKeyItems(
  m: HostMetrics,
  arrays: DiskArrays,
  i: number,
  when: string,
): ComponentChildren[] {
  const dataPctV = arrays.dataPct?.[i];
  const rootPctV = arrays.rootPct?.[i];
  const dataBytesV = arrays.dataBytes?.[i];
  const rootBytesV = arrays.rootBytes?.[i];
  const items: ComponentChildren[] = [];
  if (m.disk_used_bytes_data)
    items.push(
      <LegendPair
        key="data"
        cls="c-chart1"
        label={`data ${fmtPct(dataPctV, 1)} (${fmtBytes(dataBytesV)})`}
      />,
    );
  if (m.disk_used_bytes_root)
    items.push(
      <LegendPair
        key="root"
        cls="c-chart2"
        label={`root ${fmtPct(rootPctV, 1)} (${fmtBytes(rootBytesV)})`}
      />,
    );
  items.push(<span key="when">{when}</span>);
  return items;
}

function describeDisk(arrays: DiskArrays, i: number, when: string): string {
  const dataPctV = arrays.dataPct?.[i];
  const rootPctV = arrays.rootPct?.[i];
  const dataBytesV = arrays.dataBytes?.[i];
  const rootBytesV = arrays.rootBytes?.[i];
  return `data ${fmtPct(dataPctV, 1)} (${fmtBytes(dataBytesV)}), root ${fmtPct(rootPctV, 1)} (${fmtBytes(rootBytesV)}), ${when}`;
}

function DiskPlot({ m, chart }: { m: HostMetrics; chart: DiskChart }) {
  const { selected: key, end, series, index, setIndex } = chart;
  const specs = useRanges();
  // Panning replaces only these two arrays -- the Used rows above and
  // every other Storage field keep reading the live `m`/`d` props, per the
  // parent plan's "Panel wiring" rule.
  // used and total must come from the same payload -- pairing a panned used
  // array with the live totals divides across two different windows.
  const arrays = diskArrays(series.data ?? m, key);
  const chartSeries = diskChartSeries(m, arrays);
  if (!key || chartSeries.length === 0) return null;
  const rangeCount = Math.max(arrays.dataPct?.length ?? 0, arrays.rootPct?.length ?? 0);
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
          compact: true,
          ariaLabel: `Disk percent used, last ${key}`,
          describeIndex: (i) => describeDisk(arrays, i, when(i)),
        }}
        inspect={{ index, onIndex: setIndex }}
      />
      <Inspector>
        {index === null ? currentKeyItems(m) : indexKeyItems(m, arrays, index, when(index))}
      </Inspector>
    </>
  );
}

function diskFailures(m: HostMetrics | null): Failure[] {
  return [
    ['Disk usage', m?.disk_used_percent_error],
    ['Data disk usage', m?.disk_used_bytes_data_error],
    ['Data disk capacity', m?.disk_total_bytes_data_error],
    ['Root disk usage', m?.disk_used_bytes_root_error],
    ['Root disk capacity', m?.disk_total_bytes_root_error],
  ];
}

// Card level: a failure can be the reason the chart or meter is absent.
function DiskErrors({ m }: { m: HostMetrics | PanelError | undefined }) {
  if (!m) return null;
  if ('error' in m) return <ErrNote label="Disk usage" message={m.error} />;
  return <ErrNotes failures={diskFailures(m)} />;
}

function DiskUsedChart({
  m,
  chart,
  canPan,
}: {
  m: HostMetrics;
  chart: DiskChart;
  canPan?: boolean;
}) {
  const { available, selected, setSelected, end, setEnd, series } = chart;
  return (
    <div>
      <h4>Disk used</h4>
      <RangeSelector
        available={available}
        selected={selected ?? ''}
        onSelect={(v) => setSelected(v as RangeKey)}
      />
      {canPan && selected && (
        <WindowNav range={selected} end={end} echoedEnd={series.end} onChange={setEnd} />
      )}
      <SeriesNotes series={series} metricErrors={diskFailures(series.data)} />
      <div class={series.loading ? 'panning' : undefined} aria-busy={series.loading || undefined}>
        <DiskPlot m={m} chart={chart} />
      </div>
    </div>
  );
}

// Percent-path meter only -- the byte path's own chart replaces it (see
// DiskUsedChart). Full-width, below the subgrid, matching Cost's own
// note+bar budget meter.
function DiskMeterBlock({ meter }: { meter: DiskMeter }) {
  return (
    <>
      <p class="note">
        {`Disk used: ${meter.usedPct.toFixed(1)}% of ${meter.sizeGb} GiB (${meter.usedGb.toFixed(1)} GiB)`}
      </p>
      <Bar
        fraction={meter.usedPct / 100}
        ariaLabel={`Disk used, ${meter.usedPct.toFixed(1)} percent of ${meter.sizeGb} gibibytes`}
      />
    </>
  );
}

function StorageError({
  message,
  m,
}: {
  message: string;
  m: HostMetrics | PanelError | undefined;
}) {
  return (
    <Card title="Storage">
      <ErrNote message={message} />
      <DiskErrors m={m} />
    </Card>
  );
}

/**
 * Covers a second (root) volume and, on the byte path, exact disk usage in
 * place of a fabricated-precision percent. Wired exactly as Host.tsx's
 * CPU/memory chart: useResettableIndex, relativeLabel as the readout's third
 * item, describeIndex for the overlay's aria-valuetext.
 */
export function Storage({
  d,
  m,
  canPan,
}: {
  d: StorageData | PanelError | undefined;
  m: HostMetrics | PanelError | undefined;
  canPan?: boolean;
}) {
  const byBytes = hasByteSeries(m);
  const byteMetrics = byBytes && m && !('error' in m) ? m : undefined;
  const chart = useDiskChart(byteMetrics);

  if (!d) return null;
  if ('error' in d) return <StorageError message={d.error} m={m} />;

  const dataVolume = d.volumes?.find((v) => v.role === 'data');
  const rootVolumes = d.volumes?.filter((v) => v.role === 'root') ?? [];
  const meter = !byBytes ? diskMeter(m, dataVolume?.size_gb ?? null) : null;

  return (
    <Card title="Storage">
      <div class="subgrid">
        <VolumeColumns dataVolume={dataVolume} rootVolumes={rootVolumes} m={m} byBytes={byBytes} />
        <Media d={d} />
      </div>
      {byBytes && (dataVolume || rootVolumes.length > 0) && (
        <p class="note">
          Size is the volume's raw allocation; Used is against the filesystem's usable capacity,
          which is smaller (ext4 metadata overhead) -- the two numbers describe different things and
          won't match exactly.
        </p>
      )}
      {d.volume_error && <ErrNote label="Volumes" message={d.volume_error} />}
      {byteMetrics && chart.available.length > 0 && (
        <DiskUsedChart m={byteMetrics} chart={chart} canPan={canPan} />
      )}
      {meter && <DiskMeterBlock meter={meter} />}
      <DiskErrors m={m} />
    </Card>
  );
}
