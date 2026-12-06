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
    quarantine?: {
        passed: number;
        failed: number;
    };
}
interface VitestJson {
    testResults?: {
        name: string;
        status?: string;
        startTime?: number;
        endTime?: number;
        /** Added by json-reporter.ts from `TestModule.diagnostic()`; vitest's own JSON has none. */
        diagnostic?: Partial<Record<'environmentSetupDuration' | 'prepareDuration' | 'collectDuration' | 'setupDuration', number>>;
        assertionResults?: {
            fullName?: string;
            title?: string;
            status?: string;
            duration?: number;
        }[];
    }[];
}
/** Read a vitest JSON report file; throws with the path when it is missing or not JSON. */
export declare function readVitestJson(path: string): VitestJson;
/** One file-level entry per file, then its per-test entries; paths repo-relative to `root`. */
export declare function normalize(json: VitestJson, root: string): TestEntry[];
/**
 * One entry per file the report ran. `setup_ms` is the sum of vitest's own per-file environment,
 * prepare, collect and setup timings, and is absent when vitest reported none of them; it is never
 * derived from file time minus test time.
 */
export declare function fileEntries(json: VitestJson, root: string, facts: (file: string) => Pick<FileEntry, 'tier' | 'protected'>): FileEntry[];
/** Per-test counts (file-level entries excluded). */
export declare function testCounts(entries: readonly TestEntry[]): {
    passed: number;
    failed: number;
};
/** Files whose file-level entry failed. */
export declare const failedFiles: (entries: readonly TestEntry[]) => string[];
/** Files the report has a file-level entry for. */
export declare const observedFiles: (entries: readonly TestEntry[]) => Set<string>;
export {};
