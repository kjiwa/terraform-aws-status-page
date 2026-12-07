import { TOKEN_NAMES, type ThemeChoice, type TokenName } from '../status/config';

/**
 * Applies a config theme() result to the document. A null scheme leaves
 * status.css's prefers-color-scheme rules in charge; a null primary leaves
 * the stylesheet's accent. Approximate by design: the primary is used
 * directly as the accent rather than expanded into a tonal scheme. tokens
 * overrides individual --sp-* colors and the font, and is applied after primary,
 * so an explicit tokens.secondary wins; it is not scheme-aware, so a consumer
 * supplies the set that matches the scheme it returns.
 */

const WHITE = '#ffffff';
const BLACK = '#000000';

/** Whichever of white and black contrasts more with a solid color (WCAG 2 ratio). */
export function onColor(hex: string): string {
  const parsed = parseHex(hex);
  if (!parsed) return WHITE;
  const lum = relativeLuminance(parsed);
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? WHITE : BLACK;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let c = m[1] ?? '';
  if (c.length === 3) c = [...c].map((ch) => ch + ch).join('');
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}

function validTokens(raw: unknown): ThemeChoice['tokens'] {
  if (typeof raw !== 'object' || raw === null) return null;
  const out: Partial<Record<TokenName, string>> = {};
  for (const name of TOKEN_NAMES) {
    const v = (raw as Record<string, unknown>)[name];
    const property = name === 'font' ? 'font-family' : 'color';
    if (typeof v === 'string' && CSS.supports(property, v)) out[name] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** theme() is consumer code: a throw or a malformed result falls back to the defaults. */
export function safeTheme(theme: () => ThemeChoice): ThemeChoice {
  try {
    const t = theme();
    return {
      scheme: t.scheme === 'light' || t.scheme === 'dark' ? t.scheme : null,
      primary: typeof t.primary === 'string' && parseHex(t.primary) ? t.primary : null,
      tokens: validTokens(t.tokens),
    };
  } catch {
    return { scheme: null, primary: null, tokens: null };
  }
}

/**
 * Points each theme-color meta at the background of the suite bar, or of the
 * page without one: in the explicit scheme when one is set, otherwise the
 * scheme the meta's own media query names. Each read pins data-theme for the
 * moment: Chromium resolves light-dark() inside a custom property from the
 * stylesheet's color-scheme, and ignores an inline one.
 */
function syncThemeColor(root: HTMLElement): void {
  const chosen = root.getAttribute('data-theme');
  const top = root.querySelector('.suite-bar') ?? root;
  for (const meta of root.ownerDocument.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"][media]',
  )) {
    root.setAttribute(
      'data-theme',
      chosen ?? (meta.getAttribute('media')?.includes('dark') ? 'dark' : 'light'),
    );
    meta.content = getComputedStyle(top).backgroundColor;
  }
  if (chosen === null) root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', chosen);
}

export function applyTheme(root: HTMLElement, choice: ThemeChoice): void {
  if (choice.scheme) root.setAttribute('data-theme', choice.scheme);
  if (choice.primary) {
    root.style.setProperty('--sp-secondary', choice.primary);
    root.style.setProperty('--sp-on-secondary', onColor(choice.primary));
  }
  for (const [name, value] of Object.entries(choice.tokens ?? {})) {
    root.style.setProperty(`--sp-${name}`, value);
  }
  // Buttons take the page font only when one is set; see status.css.
  if (choice.tokens?.font) root.setAttribute('data-font', '');
  syncThemeColor(root);
}
