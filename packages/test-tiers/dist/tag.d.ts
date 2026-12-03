import { type Exclude } from './tree.js';
/** Print one proposal line per untagged file matched by `globs` and no `exclude` glob under `root`; returns the untagged and matched counts. */
export declare function proposeTags(root: string, globs: readonly string[], write: boolean, exclude?: Exclude): {
    untagged: number;
    files: number;
};
