export declare function git(root: string, args: string[]): string;
/** An empty or all-zeros base means "no base": plan everything (section 5 step 3). */
export declare const isNoBase: (base: string | undefined) => boolean;
export declare const headOf: (root: string) => string;
/**
 * The local gate's base: `git merge-base HEAD <ref>`, where <ref> is
 * refs/remotes/origin/HEAD when it exists, else refs/remotes/origin/main.
 * Empty when neither ref exists or the merge-base fails (section 3).
 */
export declare function resolveLocalBase(root: string): string;
/**
 * Files changed since `base`, relative to `root`: both sides of every rename
 * (--no-renames), plus, for a local run, uncommitted and untracked files.
 * Throws when git fails.
 */
export declare function changedFiles(root: string, base: string, local: boolean): string[];
/** The repo's name: GITHUB_REPOSITORY's name in CI, else the origin URL's last segment, else the top-level directory. */
export declare function repoName(root: string, env?: NodeJS.ProcessEnv): string;
