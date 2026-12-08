/** The optional suite bar's config.js key: `suite`, a name and the home url. */

export interface Suite {
  name: string;
  url: string;
}

// A same-origin path or https, so a link cannot be a script, plaintext or
// protocol-relative URL.
const SAFE_URL = /^(\/($|[^/\\\s])|https:\/\/[^/\s])\S*$/;

type Raw = Record<string, unknown>;

function isObject(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function suiteProblems(suite: unknown): string[] {
  if (!isObject(suite)) return ['suite must be an object with a name and a url.'];
  const { name, url } = suite;
  const problems: string[] = [];
  if (typeof name !== 'string' || name === '') {
    problems.push('The suite needs a name (a non-empty string).');
  }
  if (typeof url !== 'string' || !SAFE_URL.test(url)) {
    problems.push('The suite url must be a path starting with a single "/" or an https:// URL.');
  }
  return problems;
}

export function checkSuite(raw: Raw, problems: string[]): void {
  const { suite } = raw;
  if (suite !== undefined && suite !== null) problems.push(...suiteProblems(suite));
}

export function readSuite(raw: unknown): Suite | null {
  if (!isObject(raw)) return null;
  const { name, url } = raw as unknown as Suite;
  return { name, url };
}
