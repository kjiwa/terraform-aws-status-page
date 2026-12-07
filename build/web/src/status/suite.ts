/**
 * The optional suite bar's config.js keys: `suite` and `current_app`. The
 * shape and rules match the `suite` and `current_app` Terraform inputs of the
 * other surfaces that draw the same bar.
 */

export interface SuiteLink {
  name: string;
  url: string;
}

export interface Suite extends SuiteLink {
  apps: SuiteLink[];
}

// A same-origin path or https, so a link cannot be a script, plaintext or
// protocol-relative URL.
const SAFE_URL = /^(\/($|[^/\\\s])|https:\/\/[^/\s])\S*$/;

type Raw = Record<string, unknown>;

function isObject(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function linkProblems(link: unknown): string[] {
  const { name, url } = isObject(link) ? link : {};
  const problems: string[] = [];
  if (typeof name !== 'string' || name === '') {
    problems.push('The suite and every app in it need a name (a non-empty string).');
  }
  if (typeof url !== 'string' || !SAFE_URL.test(url)) {
    problems.push('Every suite url must be a path starting with a single "/" or an https:// URL.');
  }
  return problems;
}

function suiteProblems(suite: unknown): string[] {
  if (!isObject(suite)) return ['suite must be an object with a name and a url.'];
  const apps = suite.apps ?? [];
  if (!Array.isArray(apps)) return ['suite.apps must be an array of { name, url }.'];
  return [...new Set([suite, ...(apps as unknown[])].flatMap(linkProblems))];
}

function isApp(suite: unknown, name: unknown): boolean {
  const apps = isObject(suite) && Array.isArray(suite.apps) ? (suite.apps as unknown[]) : [];
  return apps.some((app) => isObject(app) && app.name === name);
}

export function checkSuite(raw: Raw, problems: string[]): void {
  const { suite, current_app: current } = raw;
  if (suite !== undefined && suite !== null) problems.push(...suiteProblems(suite));
  if (current !== undefined && current !== null && !isApp(suite, current)) {
    problems.push('current_app must be the name of an app in suite.apps.');
  }
}

export function readSuite(raw: unknown): Suite | null {
  if (!isObject(raw)) return null;
  const { name, url, apps } = raw as unknown as Suite;
  return { name, url, apps: apps ?? [] };
}
