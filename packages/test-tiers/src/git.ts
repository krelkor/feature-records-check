// Git reads the commands share: one exec helper, the head, the base a local run
// resolves for itself, the changed files, and the repo's name.
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';

export function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function tryGit(root: string, args: string[]): string | undefined {
  try {
    return git(root, args).trim();
  } catch {
    return undefined;
  }
}

/** An empty or all-zeros base means "no base": plan everything (section 5 step 3). */
export const isNoBase = (base: string | undefined): boolean => !base || /^0+$/.test(base);

export const headOf = (root: string): string => tryGit(root, ['rev-parse', 'HEAD']) ?? '';

/**
 * The local gate's base: `git merge-base HEAD <ref>`, where <ref> is
 * refs/remotes/origin/HEAD when it exists, else refs/remotes/origin/main.
 * Empty when neither ref exists or the merge-base fails (section 3).
 */
export function resolveLocalBase(root: string): string {
  for (const ref of ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main']) {
    if (tryGit(root, ['rev-parse', '--verify', '--quiet', ref]) === undefined) continue;
    return tryGit(root, ['merge-base', 'HEAD', ref]) ?? '';
  }
  return '';
}

/**
 * Files changed since `base`, relative to `root`: both sides of every rename
 * (--no-renames), plus, for a local run, uncommitted and untracked files.
 * Throws when git fails.
 */
export function changedFiles(root: string, base: string, local: boolean): string[] {
  const lines = (out: string) => out.split('\n').filter(Boolean);
  const files = lines(git(root, ['diff', '--name-only', '--no-renames', '--relative', `${base}...HEAD`]));
  if (local) {
    files.push(...lines(git(root, ['diff', '--name-only', '--no-renames', '--relative', 'HEAD'])));
    files.push(...lines(git(root, ['ls-files', '--others', '--exclude-standard'])));
  }
  return [...new Set(files)].sort();
}

/** The repo's name: GITHUB_REPOSITORY's name in CI, else the origin URL's last segment, else the top-level directory. */
export function repoName(root: string, env: NodeJS.ProcessEnv = process.env): string {
  const fromGithub = env.GITHUB_REPOSITORY?.split('/')[1];
  if (fromGithub) return fromGithub;
  const url = tryGit(root, ['remote', 'get-url', 'origin']);
  if (url) return basename(url.replace(/\/+$/, '')).replace(/\.git$/, '');
  return basename(tryGit(root, ['rev-parse', '--show-toplevel']) ?? root);
}
