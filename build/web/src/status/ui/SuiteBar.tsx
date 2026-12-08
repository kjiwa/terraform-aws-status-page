/**
 * The bar above the page heading, in the suite kit's markup: the suite's mark
 * and name linking home.
 */
import { useState } from 'preact/hooks';
import type { Suite } from '../suite';

// The module serves a zero-sized SVG when no icon is set.
function Mark({ src }: { src: string }) {
  const [shown, setShown] = useState(true);
  if (!shown) return null;
  return (
    <img
      class="suite-mark"
      src={src}
      alt=""
      onLoad={(e) => setShown(e.currentTarget.naturalWidth > 0)}
      onError={() => setShown(false)}
    />
  );
}

export function SuiteBar({ suite, icon }: { suite: Suite; icon: string }) {
  return (
    <header class="suite-bar">
      <a class="suite-home" href={suite.url}>
        <Mark src={icon} />
        <span class="suite-name">{suite.name}</span>
      </a>
    </header>
  );
}
