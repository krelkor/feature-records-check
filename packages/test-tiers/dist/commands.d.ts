export declare const SHADOW_FILE = "reports/test-tiers-shadow.json";
export declare function planCommand(args: string[]): Promise<number>;
export declare function runCommand(args: string[]): Promise<number>;
export interface DepsEntry {
    file: string;
    tier?: string;
    /** Repo files the test reaches: its transitive source imports, plus each spawn target and its imports. Sorted. */
    imports: string[];
    /** Repo files the `selected` entry's `spawns` name (exact paths or glob matches). Sorted. */
    spawns: string[];
    /** False when something the test exercises lies outside this static graph (see the README). */
    complete: boolean;
}
/** `deps --json`: each test file's reach, for a consumer's covered-module set. */
export declare function depsCommand(args: string[]): Promise<number>;
export declare function runFilesCommand(args: string[]): Promise<number>;
export declare function nightlyReportCommand(args: string[]): number;
