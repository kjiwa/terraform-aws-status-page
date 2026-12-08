import { describe, expect, it } from 'vitest';
import { readConfig } from '../../src/status/config.ts';

const valid = { pathPrefix: '/status', authHeader: 'X-Token', tokenKey: 'token' };

describe('readConfig pathPrefix', () => {
  it('accepts a same-origin path and strips trailing slashes', () => {
    const result = readConfig({ ...valid, pathPrefix: '/status/' });
    expect(result.ok && result.config.pathPrefix).toBe('/status');
  });

  it.each(['status', '//other.example/status', 'https://other.example/status'])(
    'rejects %s',
    (pathPrefix) => {
      const result = readConfig({ ...valid, pathPrefix });
      expect(result.ok).toBe(false);
    },
  );
});

describe('readConfig suite', () => {
  const suite = { name: 'Example', url: 'https://example.test/' };

  it('is null when omitted', () => {
    const result = readConfig(valid);
    expect(result.ok && result.config.suite).toBeNull();
  });

  it('passes a suite through as a name and a url', () => {
    const result = readConfig({ ...valid, suite });
    expect(result.ok && result.config.suite).toEqual(suite);
  });

  it('has no current app', () => {
    const result = readConfig({ ...valid, suite, current_app: 'Docs' });
    expect(result.ok && 'currentApp' in result.config).toBe(false);
  });

  it.each([
    ['a string suite', { suite: 'Example' }, 'suite must be an object'],
    ['an empty name', { suite: { ...suite, name: '' } }, 'name'],
    ['a script url', { suite: { ...suite, url: 'javascript:alert(1)' } }, 'suite url'],
    ['a protocol-relative url', { suite: { ...suite, url: '//other.test' } }, 'suite url'],
    ['a plaintext url', { suite: { ...suite, url: 'http://a.test' } }, 'suite url'],
  ])('rejects %s', (_name, extra, message) => {
    const result = readConfig({ ...valid, ...extra });
    expect(result.ok ? '' : result.problems.join(' ')).toContain(message);
  });
});
