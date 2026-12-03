/** Print one proposal line per untagged file matched by `globs` under `root`; returns the untagged and matched counts. */
export declare function proposeTags(root: string, globs: readonly string[], write: boolean): {
    untagged: number;
    files: number;
};
