import { afterEach, describe, expect, it } from 'vitest';
import { applyTheme, onColor, safeTheme } from '../../src/shared/theme.ts';

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-font');
});

/** WCAG 2 relative luminance of a six-digit hex color. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('onColor', () => {
  it('picks white on dark colors and black on light ones', () => {
    expect(onColor('#000000')).toBe('#ffffff');
    expect(onColor('#ffffff')).toBe('#000000');
  });

  it('expands 3-digit hex', () => {
    expect(onColor('#fff')).toBe('#000000');
    expect(onColor('#000')).toBe('#ffffff');
  });

  it('gives every 3-digit hex color at least 4.5:1', () => {
    const low: string[] = [];
    for (let n = 0; n < 0x1000; n++) {
      const digits = n.toString(16).padStart(3, '0');
      const color = '#' + [...digits].map((d) => d + d).join('');
      const on = onColor(color);
      const ratio = /^#[0-9a-f]{6}$/i.test(on) ? contrast(color, on) : 0;
      if (ratio < 4.5) low.push(`${color} on ${on}`);
    }
    expect(low.slice(0, 5)).toEqual([]);
  });

  it('falls back to white for a malformed color', () => {
    expect(onColor('rebeccapurple')).toBe('#ffffff');
    expect(onColor('#12')).toBe('#ffffff');
  });
});

describe('safeTheme', () => {
  it('passes a valid choice through', () => {
    expect(safeTheme(() => ({ scheme: 'dark', primary: '#336699', tokens: null }))).toEqual({
      scheme: 'dark',
      primary: '#336699',
      tokens: null,
    });
  });

  it('nulls an unknown scheme and a malformed primary', () => {
    expect(
      safeTheme(() => ({
        scheme: 'sepia' as unknown as 'light',
        primary: 'not-a-color',
        tokens: null,
      })),
    ).toEqual({ scheme: null, primary: null, tokens: null });
  });

  it('falls back to the defaults when theme() throws', () => {
    expect(
      safeTheme(() => {
        throw new Error('storage unavailable');
      }),
    ).toEqual({ scheme: null, primary: null, tokens: null });
  });

  it('keeps allowlisted tokens with valid colors and drops the rest', () => {
    const tokens = {
      surface: '#303e4a',
      card: 'rgb(40 51 61)',
      muted: 'not-a-color',
      'no-such-token': '#ffffff',
      bad: 42,
    } as unknown as Record<string, string>;
    expect(safeTheme(() => ({ scheme: null, primary: null, tokens })).tokens).toEqual({
      surface: '#303e4a',
      card: 'rgb(40 51 61)',
    });
  });

  it('nulls tokens that are not an object or hold no valid entry', () => {
    const bad = (tokens: unknown) =>
      safeTheme(() => ({ scheme: null, primary: null, tokens }) as never).tokens;
    expect(bad('#fff')).toBeNull();
    expect(bad({})).toBeNull();
    expect(bad({ surface: 'nope' })).toBeNull();
  });
});

describe('applyTheme', () => {
  it('sets data-theme and the accent pair for an explicit choice', () => {
    applyTheme(document.documentElement, { scheme: 'light', primary: '#000000', tokens: null });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.getPropertyValue('--sp-secondary')).toBe('#000000');
    expect(document.documentElement.style.getPropertyValue('--sp-on-secondary')).toBe('#ffffff');
  });

  it('leaves the document untouched for a null choice', () => {
    applyTheme(document.documentElement, { scheme: null, primary: null, tokens: null });
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(document.documentElement.getAttribute('style')).toBeNull();
  });

  it('sets each token as --sp-<name>, after primary so tokens.secondary wins', () => {
    applyTheme(document.documentElement, {
      scheme: 'dark',
      primary: '#000000',
      tokens: { surface: '#303e4a', secondary: '#77abd9' },
    });
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--sp-surface')).toBe('#303e4a');
    expect(style.getPropertyValue('--sp-secondary')).toBe('#77abd9');
    expect(style.getPropertyValue('--sp-on-secondary')).toBe('#ffffff');
  });
});

describe('font token', () => {
  const stack = '"Example Mono", ui-monospace, monospace';

  it('is kept as a font-family value and set as --sp-font', () => {
    const choice = safeTheme(() => ({ scheme: null, primary: null, tokens: { font: stack } }));
    expect(choice.tokens).toEqual({ font: stack });
    applyTheme(document.documentElement, choice);
    expect(document.documentElement.style.getPropertyValue('--sp-font')).toBe(stack);
    expect(document.documentElement.hasAttribute('data-font')).toBe(true);
  });

  it('is dropped when it is no font-family value', () => {
    const tokens = { font: 'serif; color: red' };
    expect(safeTheme(() => ({ scheme: null, primary: null, tokens })).tokens).toBeNull();
  });
});
