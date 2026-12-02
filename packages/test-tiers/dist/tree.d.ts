export interface Tree {
    /** What the tree is, for messages: the root path, or `<ref>` for a commit. */
    readonly label: string;
    /** File contents by repo-relative path, or undefined when absent. */
    read(path: string): string | undefined;
    /** Repo-relative files matching a glob, sorted; node_modules and .git are never matched. */
    glob(pattern: string | readonly string[]): string[];
}
/** True when `path` equals `pattern` or matches it as a glob (paths such as `src/[id]/x.ts` match themselves). */
export declare function pathMatches(path: string, pattern: string): boolean;
export declare function workingTree(root: string): Tree;
/** The tree of commit `ref` in the repository at `root`. Throws when the ref does not resolve. */
export declare function commitTree(root: string, ref: string): Tree;
