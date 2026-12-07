/**
 * The bar above the page heading: the suite's mark and name linking home, then
 * the app switcher, which folds into a script-free menu on a narrow screen.
 */
import { useState } from 'preact/hooks';
import type { Suite, SuiteLink } from '../suite';

interface Link extends SuiteLink {
  current: boolean;
}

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

function Links({ links, list, item }: { links: Link[]; list: string; item: string }) {
  return (
    <ul class={list}>
      {links.map((link) => (
        <li key={link.name}>
          <a class={item} href={link.url} aria-current={link.current ? 'true' : undefined}>
            <span>{link.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function SuiteBar({
  suite,
  currentApp,
  icon,
}: {
  suite: Suite;
  currentApp: string | null;
  icon: string;
}) {
  const links: Link[] = [
    { name: 'Home', url: suite.url, current: false },
    ...suite.apps.map((app) => ({ ...app, current: app.name === currentApp })),
  ];
  return (
    <header class="suite-bar">
      <a class="suite-home" href={suite.url}>
        <Mark src={icon} />
        <span class="suite-name">{suite.name}</span>
      </a>
      <nav class="suite-switcher" aria-label="Apps">
        <Links links={links} list="suite-links" item="navlink" />
        <details class="suite-menu">
          <summary>
            <span class="menu-text">{currentApp ?? 'Apps'}</span>
          </summary>
          <Links links={links} list="menu-list" item="menu-item" />
        </details>
      </nav>
    </header>
  );
}
