export interface Tree {
    /** What the tree is, for messages: the root path, or `<ref>` for a commit. */
    readonly label: string;
    /** File contents by repo-relative path, or undefined when absent. */
    read(path: string): string | undefined;
    /** Repo-relative files matching a glob and no exclude glob, sorted; node_modules and .git are never searched. */
    glob(pattern: string | readonly string[]): string[];
}
/** Repo-relative globs a Tree never matches, as vitest's `test.exclude` takes them. */
export type Exclude = string | readonly string[];
/** True when `path` equals `pattern` or matches it as a glob (paths such as `src/[id]/x.ts` match themselves). */
export declare function pathMatches(path: string, pattern: string): boolean;
export declare function workingTree(root: string, exclude?: Exclude): Tree;
/** The tree of commit `ref` in the repository at `root`. Throws when the ref does not resolve. */
export declare function commitTree(root: string, ref: string, exclude?: Exclude): Tree;
