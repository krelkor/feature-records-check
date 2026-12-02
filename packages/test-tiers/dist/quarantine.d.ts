import { type TestFileFacts } from './tiers.js';
export interface FileFacts {
    file: string;
    facts: TestFileFacts;
}
/** A quarantine tag in a file that `never_quarantine` (globs and resolved `module#EXPORT` files) matches. */
export declare function protectedUseProblems(entries: readonly FileFacts[], protectedPatterns: readonly string[]): string[];
/** Every quarantine refusal over a repo's full test file set. */
export declare function quarantineProblems(entries: readonly FileFacts[], protectedPatterns: readonly string[]): string[];
