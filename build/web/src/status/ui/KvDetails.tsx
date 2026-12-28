import { Kv, type KvValue } from './Kv';

/** A key-value list collapsed under a summary. */
export function KvDetails({ summary, pairs }: { summary: string; pairs: [string, KvValue][] }) {
  return (
    <details>
      <summary>{summary}</summary>
      <Kv pairs={pairs} />
    </details>
  );
}
