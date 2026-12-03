// The normalized test report (owner-4): vitest's JSON report turned into one
// `tests[{file,name,status}]` list. Every file gets one file-level entry
// (`name: ""`) with the file's own status, so a file that fails at import, at
// top level or in a hook is a `failed` entry even with no failed test (agy3-1).
// `test-tiers-nightly.json`, the `run-files` report and shadow scoring all read
// results through here.
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

export type Status = 'passed' | 'failed' | 'skipped';

export interface TestEntry {
  file: string;
  /** vitest's fullName (describe chain and title); "" for the file-level entry. */
  name: string;
  status: Status;
}

export interface NightlyReport {
  repo: string;
  head: string;
  tests: TestEntry[];
  quarantine?: { passed: number; failed: number };
}

interface VitestJson {
  testResults?: { name: string; status?: string; assertionResults?: { fullName?: string; title?: string; status?: string }[] }[];
}

/** vitest's `pending`, `todo`, `disabled` (and anything else) map to `skipped`. */
const statusOf = (s: string | undefined): Status => (s === 'passed' || s === 'failed' ? s : 'skipped');

/** Read a vitest JSON report file; throws with the path when it is missing or not JSON. */
export function readVitestJson(path: string): VitestJson {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`${path}: no vitest JSON report`);
  }
  try {
    return JSON.parse(text) as VitestJson;
  } catch {
    throw new Error(`${path}: not valid JSON`);
  }
}

/** One file-level entry per file, then its per-test entries; paths repo-relative to `root`. */
export function normalize(json: VitestJson, root: string): TestEntry[] {
  const out: TestEntry[] = [];
  for (const result of json.testResults ?? []) {
    const file = relative(root, result.name).split(sep).join('/');
    out.push({ file, name: '', status: statusOf(result.status) });
    for (const test of result.assertionResults ?? []) {
      out.push({ file, name: test.fullName ?? test.title ?? '', status: statusOf(test.status) });
    }
  }
  return out;
}

/** Per-test counts (file-level entries excluded). */
export function testCounts(entries: readonly TestEntry[]): { passed: number; failed: number } {
  const tests = entries.filter((e) => e.name !== '');
  return { passed: tests.filter((e) => e.status === 'passed').length, failed: tests.filter((e) => e.status === 'failed').length };
}

/** Files whose file-level entry failed. */
export const failedFiles = (entries: readonly TestEntry[]): string[] => entries.filter((e) => e.name === '' && e.status === 'failed').map((e) => e.file);

/** Files the report has a file-level entry for. */
export const observedFiles = (entries: readonly TestEntry[]): Set<string> => new Set(entries.filter((e) => e.name === '').map((e) => e.file));
