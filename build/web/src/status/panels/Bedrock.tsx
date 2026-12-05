import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type {
  Bedrock as BedrockData,
  PanelError,
  TokenSeries,
} from '../../generated/status-payload';
import { fmtCompact, numOrDash } from '../../shared/format';
import { LineChart } from '../charts/LineChart';
import { useResettableIndex } from '../inspect';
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
import { Card, ErrNote } from '../ui/Card';
import { Inspector } from '../ui/Inspector';
import { Kv } from '../ui/Kv';
import { LegendPair } from '../ui/LegendPair';
import { RangeSelector } from '../ui/RangeSelector';
import { StatRow } from '../ui/StatRow';
import { WindowNav } from '../ui/WindowNav';

/**
 * Tokens are spend-shaped, but stay on this card, as its own range-switched chart, so
 * they remain visible when the Cost panel is off.
 */
function sumTokens(arr: number[] | undefined): number {
  return (arr || []).reduce((a, b) => a + b, 0);
}

function Model({ d }: { d: BedrockData }) {
  return (
    <div>
      <h4>Model</h4>
      <Kv
        pairs={[
          ['ID', d.model_id],
          ['Region', d.region],
          ['Max requests', numOrDash(d.max_requests)],
          ['Max tokens/run', numOrDash(d.max_tokens)],
          ['Max context', numOrDash(d.max_context_length)],
        ]}
      />
    </div>
  );
}

function useTokenChart(d: BedrockData | PanelError | undefined) {
  const ranges: Partial<Record<RangeKey, TokenSeries>> =
    (d && !('error' in d) && d.token_ranges) || {};
  const available = availableRanges(useRanges(), (key) => ranges[key] !== undefined);
  const [selected, setSelected] = useState<RangeKey | undefined>(() => defaultSelected(available));
  const [end, setEnd] = useState<string | null>(null);
  const series = useSeries<BedrockData>('bedrock', selected, end);
  const [index, setIndex] = useResettableIndex(`${selected}:${end}`);
  return { ranges, available, selected, setSelected, end, setEnd, series, index, setIndex };
}

type TokenChart = ReturnType<typeof useTokenChart>;

// At rest (index === null), the original never shows a per-point
// value here at all -- this is a plain color legend, with the range's
// *summed* totals living in the StatRow below instead. Inspecting a
// specific bucket has no equivalent "current" fallback the way Host's
// gauges do, so it's the only state that shows a per-bucket number,
// alongside how long ago that bucket was.
function tokenKeyItems(
  r: TokenSeries,
  index: number | null,
  when: (i: number) => string,
): ComponentChildren[] {
  if (index === null) {
    return [
      <LegendPair key="in" cls="c-chart1" label="input" />,
      <LegendPair key="out" cls="c-chart2" label="output" />,
    ];
  }
  const inV = r.input?.[index];
  const outV = r.output?.[index];
  return [
    <LegendPair key="in" cls="c-chart1" label={`input ${numOrDash(inV)}`} />,
    <LegendPair key="out" cls="c-chart2" label={`output ${numOrDash(outV)}`} />,
    <span key="when">{when(index)}</span>,
  ];
}

function TokenPlot({
  r,
  selected,
  chart,
}: {
  r: TokenSeries;
  selected: RangeKey;
  chart: TokenChart;
}) {
  const { end, series, index, setIndex } = chart;
  const spec = specOf(useRanges(), selected);
  const inputSum = sumTokens(r.input);
  const outputSum = sumTokens(r.output);
  const count = Math.max(r.input?.length ?? 0, r.output?.length ?? 0);
  const echoedEnd = end !== null ? series.end : null;
  const when = (i: number) => relativeLabel(spec, i, count, echoedEnd);

  function describeIndex(i: number): string {
    const inV = r.input?.[i];
    const outV = r.output?.[i];
    return `input ${numOrDash(inV)}, output ${numOrDash(outV)}, ${when(i)}`;
  }

  return (
    <>
      <LineChart
        series={[
          { values: r.input, colorVar: '--sp-chart-1' },
          { values: r.output, colorVar: '--sp-chart-2' },
        ]}
        opts={{
          min: 0,
          yFormat: fmtCompact,
          compact: true,
          ...windowAxisLabels(selected, echoedEnd),
          ariaLabel: `Input and output tokens over ${selected}`,
          describeIndex,
        }}
        inspect={{ index, onIndex: setIndex }}
      />
      <Inspector>{tokenKeyItems(r, index, when)}</Inspector>
      <StatRow
        tight
        items={[
          [numOrDash(inputSum), 'input'],
          [numOrDash(outputSum), 'output'],
          [numOrDash(inputSum + outputSum), 'total'],
        ]}
      />
    </>
  );
}

function TokenRanges({ chart, canPan }: { chart: TokenChart; canPan?: boolean }) {
  const { ranges, available, selected, setSelected, end, setEnd, series } = chart;
  // Panning replaces this range's token arrays -- and, since input/
  // outputSum (see TokenPlot) are sums over exactly that array, their totals
  // move with it too. That's still "replacing only the series array inside
  // the selected range," per the parent plan: unlike Host's `current` gauge,
  // these sums have no separate live counterpart to preserve.
  const seriesA = series.data && !('error' in series.data) ? series.data : undefined;
  const r =
    (selected && seriesA?.token_ranges[selected]) ?? (selected ? ranges[selected] : undefined);
  return (
    <>
      <RangeSelector
        available={available}
        selected={selected ?? ''}
        onSelect={(v) => setSelected(v as RangeKey)}
      />
      {canPan && selected && (
        <WindowNav range={selected} end={end} echoedEnd={series.end} onChange={setEnd} />
      )}
      {series.error && <ErrNote message={series.error} />}
      {/* Chart, key and totals share one wrapper -- not two -- so
          `.chart-key + .stat-row` (see status.css) actually
          matches. */}
      <div class={series.loading ? 'panning' : undefined} aria-busy={series.loading || undefined}>
        {r && selected && <TokenPlot r={r} selected={selected} chart={chart} />}
      </div>
    </>
  );
}

function Tokens({ chart, canPan }: { chart: TokenChart; canPan?: boolean }) {
  return (
    <div>
      <h4>Tokens</h4>
      {chart.available.length > 0 && <TokenRanges chart={chart} canPan={canPan} />}
    </div>
  );
}

function BedrockError({ message }: { message: string }) {
  return (
    <Card title="Bedrock">
      <ErrNote message={message} />
    </Card>
  );
}

export function Bedrock({
  d,
  canPan,
}: {
  d: BedrockData | PanelError | undefined;
  canPan?: boolean;
}) {
  const chart = useTokenChart(d);

  if (!d) return null;
  if ('error' in d) return <BedrockError message={d.error} />;

  return (
    <Card title="Bedrock">
      <div class="subgrid">
        <Model d={d} />
        <Tokens chart={chart} canPan={canPan} />
      </div>
    </Card>
  );
}
