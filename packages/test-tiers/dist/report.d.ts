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
    quarantine?: {
        passed: number;
        failed: number;
    };
}
interface VitestJson {
    testResults?: {
        name: string;
        status?: string;
        assertionResults?: {
            fullName?: string;
            title?: string;
            status?: string;
        }[];
    }[];
}
/** Read a vitest JSON report file; throws with the path when it is missing or not JSON. */
export declare function readVitestJson(path: string): VitestJson;
/** One file-level entry per file, then its per-test entries; paths repo-relative to `root`. */
export declare function normalize(json: VitestJson, root: string): TestEntry[];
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
