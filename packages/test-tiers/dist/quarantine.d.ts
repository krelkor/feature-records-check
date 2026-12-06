import { type TestFileFacts } from './tiers.js';
export interface FileFacts {
    file: string;
    facts: TestFileFacts;
}
/**
 * Is this test file protected from quarantine: named by `never_quarantine`, or its import graph
 * reaches a `never_quarantine_from` glob? The one test the refusals and the report share.
 */
export declare function isProtected(file: string, rules: {
    protectedPatterns: readonly string[];
    neverQuarantineGlobs: readonly string[];
}, deps: (file: string) => Promise<Set<string>>): Promise<boolean>;
/** A quarantine tag in a file that `never_quarantine` (globs and resolved `module#EXPORT` files) matches. */
export declare function protectedUseProblems(entries: readonly FileFacts[], protectedPatterns: readonly string[]): string[];
/**
 * A quarantined test whose file's import graph reaches a `never_quarantine_from`
 * glob (section 6, in `run` only). Only files with a quarantined test are walked.
 */
export declare function importGraphProblems(entries: readonly FileFacts[], protectedGlobs: readonly string[], keys: readonly string[], deps: (file: string) => Promise<Set<string>>): Promise<string[]>;
/**
 * Every refusal against one rules set (base's, for `check --base` and `run`):
 * the glob, `module#EXPORT` and cap refusals, then the import-graph refusal.
 * A graph that cannot be read refuses rather than skips, and only when a test is quarantined.
 */
export declare function refusalsAgainst(entries: readonly FileFacts[], rules: {
    protectedPatterns: readonly string[];
    neverQuarantineGlobs: readonly string[];
    neverQuarantineFrom: readonly string[];
}, deps: (file: string) => Promise<Set<string>>): Promise<string[]>;
/** Every quarantine refusal over a repo's full test file set. */
export declare function quarantineProblems(entries: readonly FileFacts[], protectedPatterns: readonly string[]): string[];
