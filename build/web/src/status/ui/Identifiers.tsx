import type { KvValue } from './Kv';
import { KvDetails } from './KvDetails';

/** Raw AWS ids, kept out of the way: they identify a resource for support, not for reading. */
export function Identifiers({ pairs }: { pairs: [string, KvValue][] }) {
  return <KvDetails summary="Identifiers" pairs={pairs} />;
}
