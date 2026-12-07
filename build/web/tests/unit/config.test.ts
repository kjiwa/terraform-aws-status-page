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
  const suite = {
    name: 'Example',
    url: 'https://example.test/',
    apps: [{ name: 'Docs', url: '/docs/' }],
  };

  it('is null when omitted', () => {
    const result = readConfig(valid);
    expect(result.ok && [result.config.suite, result.config.currentApp]).toEqual([null, null]);
  });

  it('passes a suite and its current app through', () => {
    const result = readConfig({ ...valid, suite, current_app: 'Docs' });
    expect(result.ok && [result.config.suite, result.config.currentApp]).toEqual([suite, 'Docs']);
  });

  it('defaults apps to an empty list', () => {
    const result = readConfig({ ...valid, suite: { name: 'Example', url: '/' } });
    expect(result.ok && result.config.suite?.apps).toEqual([]);
  });

  it.each([
    ['a string suite', { suite: 'Example' }, 'suite must be an object'],
    ['an empty name', { suite: { ...suite, name: '' } }, 'name'],
    ['a nameless app', { suite: { ...suite, apps: [{ url: '/a' }] } }, 'name'],
    ['apps that are no list', { suite: { ...suite, apps: {} } }, 'suite.apps must be'],
    ['a script url', { suite: { ...suite, url: 'javascript:alert(1)' } }, 'suite url'],
    ['a protocol-relative url', { suite: { ...suite, url: '//other.test' } }, 'suite url'],
    [
      'a plaintext app url',
      { suite: { ...suite, apps: [{ name: 'A', url: 'http://a.test' }] } },
      'suite url',
    ],
    ['an unknown current_app', { suite, current_app: 'Mail' }, 'current_app'],
    ['current_app without a suite', { current_app: 'Docs' }, 'current_app'],
  ])('rejects %s', (_name, extra, message) => {
    const result = readConfig({ ...valid, ...extra });
    expect(result.ok ? '' : result.problems.join(' ')).toContain(message);
  });
});
