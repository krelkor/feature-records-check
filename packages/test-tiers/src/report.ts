// The normalized test report (owner-4): vitest's JSON report turned into one
// `tests[{file,name,status}]` list. Every file gets one file-level entry
// (`name: ""`) with the file's own status, so a file that fails at import, at
// top level or in a hook is a `failed` entry even with no failed test (agy3-1).
// `test-tiers-nightly.json`, the `run-files` report and shadow scoring all read
// results through here. Every added field is optional to a reader, so a reader of the
// v0.3 shape (`fm-culprit.sh`) keeps working.
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import type { Tier } from './tiers.js';

export type Status = 'passed' | 'failed' | 'skipped';

export interface TestEntry {
  file: string;
  /** vitest's fullName (describe chain and title); "" for the file-level entry. */
  name: string;
  status: Status;
  /** Milliseconds: vitest's `duration` for a test; end minus start of the file's tests for the file-level entry. */
  ms?: number;
}

/** What the report knows of one test file, beside its file-level `tests` entry. */
export interface FileEntry {
  file: string;
  /** The file's one `tier-*` module tag; absent when it has none or an unknown one. */
  tier?: Tier;
  /** The file is protected from quarantine (`never_quarantine`, or its import graph reaches `never_quarantine_from`). */
  protected: boolean;
  ms: number;
  /** vitest's own environment, prepare, collect and setup time for the file; absent when vitest reported none. Hook time is not in it. */
  setup_ms?: number;
}

export interface NightlyReport {
  repo: string;
  head: string;
  tests: TestEntry[];
  files?: FileEntry[];
  quarantine?: { passed: number; failed: number };
}

interface VitestJson {
  testResults?: {
    name: string;
    status?: string;
    startTime?: number;
    endTime?: number;
    /** Added by json-reporter.ts from `TestModule.diagnostic()`; vitest's own JSON has none. */
    diagnostic?: Partial<Record<'environmentSetupDuration' | 'prepareDuration' | 'collectDuration' | 'setupDuration', number>>;
    assertionResults?: { fullName?: string; title?: string; status?: string; duration?: number }[];
  }[];
}

const SETUP_PARTS = ['environmentSetupDuration', 'prepareDuration', 'collectDuration', 'setupDuration'] as const;

/** Milliseconds, to 0.01 ms, never negative; undefined when `value` is not a finite number. */
const msOf = (value: number | undefined): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value * 100) / 100) : undefined);

const relFile = (root: string, name: string) => relative(root, name).split(sep).join('/');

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
    const file = relFile(root, result.name);
    out.push({ file, name: '', status: statusOf(result.status), ...ms(fileMs(result)) });
    for (const test of result.assertionResults ?? []) {
      out.push({ file, name: test.fullName ?? test.title ?? '', status: statusOf(test.status), ...ms(msOf(test.duration)) });
    }
  }
  return out;
}

const ms = (value: number | undefined) => (value === undefined ? {} : { ms: value });

const fileMs = (result: NonNullable<VitestJson['testResults']>[number]) =>
  typeof result.startTime === 'number' && typeof result.endTime === 'number' ? msOf(result.endTime - result.startTime) : undefined;

/**
 * One entry per file the report ran. `setup_ms` is the sum of vitest's own per-file environment,
 * prepare, collect and setup timings, and is absent when vitest reported none of them; it is never
 * derived from file time minus test time.
 */
export function fileEntries(json: VitestJson, root: string, facts: (file: string) => Pick<FileEntry, 'tier' | 'protected'>): FileEntry[] {
  return (json.testResults ?? []).map((result) => {
    const file = relFile(root, result.name);
    const parts = SETUP_PARTS.map((k) => result.diagnostic?.[k]);
    const setup = parts.every((p) => typeof p === 'number') ? msOf(parts.reduce((sum, p) => sum + p!, 0)) : undefined;
    return { file, ...facts(file), ms: fileMs(result) ?? 0, ...(setup === undefined ? {} : { setup_ms: setup }) };
  });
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
