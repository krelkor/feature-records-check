import { type Plan } from './plan.js';
import { type TestEntry } from './report.js';
import type { TestTiers } from './schema.js';
export declare const ROUTE_REPORT_ENV = "TEST_TIERS_ROUTE_REPORT";
export declare const ROUTES_ENV = "TEST_TIERS_ROUTES";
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
    detail: {
        failed: string[];
        missed: string[];
        route_missed: string[];
        guard_missed: string[];
        unobserved: string[];
    };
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
export declare function scoreShadow(input: ShadowInput): ShadowRecord;
/** The `[tiers-shadow] …` log line G4 reads from local pipeline logs. */
export declare function shadowLine(r: ShadowRecord): string;
/** Parse the route report: a JSON array of failing route ids; anything else is no report. */
export declare function parseRouteReport(text: string | undefined): string[] | undefined;
