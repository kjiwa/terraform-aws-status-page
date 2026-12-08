/**
 * Status page entry. Injects `<path prefix>/config.js` (a classic script that
 * sets window.STATUS_CONFIG), validates it, applies title and theme, then
 * mounts App. The path prefix is the page's own location.pathname without a
 * trailing slash, so the page works at /status and /status/.
 */
import { options, render } from 'preact';
import { applyTheme, safeTheme } from '../shared/theme';
import { App } from './App';
import { readConfig, setConfig, type StatusConfig } from './config';
import { SuiteBar } from './ui/SuiteBar';

// Preact batches a setState-triggered re-render to a microtask by default;
// click handlers and tests expect the DOM to reflect state immediately.
options.debounceRendering = (cb: () => void) => cb();

function loadConfigScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`${src} could not be loaded.`));
    document.head.appendChild(el);
  });
}

function domReady(): Promise<void> {
  if (document.readyState !== 'loading') return Promise.resolve();
  return new Promise((resolve) => document.addEventListener('DOMContentLoaded', () => resolve()));
}

function showConfigError(problems: string[]): void {
  document.getElementById('skeleton')?.remove();
  const el = document.getElementById('config-error');
  if (!el) return;
  render(
    <div>
      <h2>Status page is not configured</h2>
      <ul>
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>,
    el,
  );
  el.classList.remove('hidden');
}

function hideDisabledSkeletons(names: string[]): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-panel]')) {
    if (names.includes(el.dataset.panel ?? '')) el.classList.add('hidden');
  }
}

// Resolves false on error: without the kit the page shows no bar, not an unstyled one.
function loadStylesheet(href: string): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement('link');
    el.rel = 'stylesheet';
    el.href = href;
    el.onload = () => resolve(true);
    el.onerror = () => resolve(false);
    document.head.appendChild(el);
  });
}

function renderSuite({ suite }: StatusConfig, prefix: string): void {
  const el = document.getElementById('suite');
  if (!el || !suite) return;
  document.body.classList.add('has-suite');
  // Inside main the page header is no second banner landmark beside the bar.
  const head = document.querySelector('.page-head');
  if (head) document.querySelector('main')?.prepend(head);
  render(<SuiteBar suite={suite} icon={`${prefix}/icon.svg`} />, el);
}

// Runs beside the page, not before it: the kit is a second request and the data does not wait.
async function showSuite(cfg: StatusConfig, prefix: string): Promise<void> {
  const href = `${prefix}/suite.css`;
  if (!(await loadStylesheet(href))) {
    console.warn(`The suite bar is not shown: ${href} could not be loaded.`);
    return;
  }
  renderSuite(cfg, prefix);
  // theme-color follows the bar.
  applyTheme(document.documentElement, safeTheme(cfg.theme));
}

function applyConfig(cfg: StatusConfig): void {
  const root = document.documentElement;
  applyTheme(root, safeTheme(cfg.theme));
  document.title = cfg.suite ? `${cfg.title} - ${cfg.suite.name}` : cfg.title;
  const heading = document.getElementById('title');
  if (heading) heading.textContent = cfg.title;
  hideDisabledSkeletons(cfg.disabledPanels);
}

function applyIcon(prefix: string): void {
  document
    .querySelector<HTMLLinkElement>('link[rel="icon"]')
    ?.setAttribute('href', `${prefix}/icon.svg`);
}

async function boot(): Promise<void> {
  const prefix = location.pathname.replace(/\/$/, '');
  try {
    await loadConfigScript(`${prefix}/config.js`);
  } catch (e) {
    await domReady();
    showConfigError([e instanceof Error ? e.message : 'config.js could not be loaded.']);
    return;
  }
  await domReady();
  const result = readConfig(window.STATUS_CONFIG);
  if (!result.ok) {
    showConfigError(result.problems);
    return;
  }
  setConfig(result.config);
  if (result.config.suite) void showSuite(result.config, prefix);
  applyConfig(result.config);
  applyIcon(prefix);
  const panelsRoot = document.getElementById('panels');
  if (panelsRoot) render(<App />, panelsRoot);
}

void boot();
