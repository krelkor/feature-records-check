// Shadow scoring (section 5a): what the plan would have missed, judged on an
// unscoped baseline run. One record per unfiltered shadow run.
import { isScoped, type Plan } from './plan.js';
import { failedFiles, observedFiles, type TestEntry } from './report.js';
import type { TestTiers } from './schema.js';
import { pathMatches } from './tree.js';

export const ROUTE_REPORT_ENV = 'TEST_TIERS_ROUTE_REPORT';
export const ROUTES_ENV = 'TEST_TIERS_ROUTES';

export interface ShadowRecord {
  repo: string;
  lane: string;
  event: string;
  reason: string;
  base: string;
  head: string;
  /** Test files the plan would have run. */
  selected: number;
  /** Files that failed in the baseline. */
  failed: number;
  /** Failed files the plan excluded. */
  missed: number;
  /** `routes: scoped` entries that failed on a route outside a scoped plan, or failed with no route report. */
  route_missed: number;
  /** Misses (file or route) on a file `never_quarantine` protects. */
  guard_missed: number;
  /** Test files the baseline did not execute: never evidence either way. */
  unobserved: number;
  detail: { failed: string[]; missed: string[]; route_missed: string[]; guard_missed: string[]; unobserved: string[] };
}

export interface ShadowInput {
  plan: Plan;
  event: string;
  entries: readonly TestEntry[];
  testFiles: readonly string[];
  rules: Pick<TestTiers, 'selected'>;
  protectedPatterns: readonly string[];
  /** The failing route ids the scoped entries reported, or undefined when no valid report was written. */
  routeReport: string[] | undefined;
}

export function scoreShadow(input: ShadowInput): ShadowRecord {
  const { plan, entries, testFiles, rules, protectedPatterns, routeReport } = input;
  const failed = failedFiles(entries).sort();
  const observed = observedFiles(entries);
  const excluded = new Set(plan.excluded);
  const missed = failed.filter((f) => excluded.has(f));
  const routeMissed: string[] = [];
  if (isScoped(plan)) {
    const planned = new Set(plan.routes);
    for (const file of failed) {
      if (excluded.has(file) || rules.selected[file]?.routes !== 'scoped') continue;
      if (routeReport === undefined || routeReport.some((r) => !planned.has(r))) routeMissed.push(file);
    }
  }
  const guardMissed = [...new Set([...missed, ...routeMissed])].filter((f) => protectedPatterns.some((p) => pathMatches(f, p))).sort();
  const unobserved = testFiles.filter((f) => !observed.has(f));
  return {
    repo: plan.repo,
    lane: plan.lane,
    event: input.event,
    reason: plan.reason,
    base: plan.base,
    head: plan.head,
    selected: testFiles.filter((f) => !excluded.has(f)).length,
    failed: failed.length,
    missed: missed.length,
    route_missed: routeMissed.length,
    guard_missed: guardMissed.length,
    unobserved: unobserved.length,
    detail: { failed, missed, route_missed: routeMissed, guard_missed: guardMissed, unobserved },
  };
}

/** The `[tiers-shadow] …` log line G4 reads from local pipeline logs. */
export function shadowLine(r: ShadowRecord): string {
  const fields = ['repo', 'lane', 'event', 'reason', 'head', 'selected', 'failed', 'missed', 'route_missed', 'guard_missed', 'unobserved'] as const;
  return `[tiers-shadow] ${fields.map((k) => `${k}=${r[k]}`).join(' ')}`;
}

/** Parse the route report: a JSON array of failing route ids; anything else is no report. */
export function parseRouteReport(text: string | undefined): string[] | undefined {
  if (text === undefined) return undefined;
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
  } catch {
    return undefined;
  }
}
