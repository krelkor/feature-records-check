// A read-only view of a repository's files: the working tree, or one commit
// (a base ref). Every check reads files through a Tree, so the same rule runs
// against the working tree at config load and against base in `check --base`.
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';

export interface Tree {
  /** What the tree is, for messages: the root path, or `<ref>` for a commit. */
  readonly label: string;
  /** File contents by repo-relative path, or undefined when absent. */
  read(path: string): string | undefined;
  /** Repo-relative files matching a glob, sorted; node_modules and .git are never matched. */
  glob(pattern: string | readonly string[]): string[];
}

const IGNORED_DIR = /(^|[\\/])(node_modules|\.git)$/;

/** True when `path` equals `pattern` or matches it as a glob (paths such as `src/[id]/x.ts` match themselves). */
export function pathMatches(path: string, pattern: string): boolean {
  return path === pattern || matchesGlob(path, pattern);
}

export function workingTree(root: string): Tree {
  return {
    label: root,
    read(path) {
      const abs = join(root, path);
      if (!existsSync(abs) || !statSync(abs).isFile()) return undefined;
      return readFileSync(abs, 'utf8');
    },
    glob(pattern) {
      const patterns = typeof pattern === 'string' ? [pattern] : [...pattern];
      const found = globSync(patterns, { cwd: root, exclude: (p) => IGNORED_DIR.test(String(p)) })
        .map((p) => p.split('\\').join('/'))
        .filter((p) => statSync(join(root, p)).isFile());
      return [...new Set(found)].sort();
    },
  };
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** The tree of commit `ref` in the repository at `root`. Throws when the ref does not resolve. */
export function commitTree(root: string, ref: string): Tree {
  const commit = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  let files: string[] | undefined;
  const list = () => (files ??= git(root, ['ls-tree', '-r', '-z', '--name-only', commit]).split('\0').filter(Boolean));
  return {
    label: `<${ref}>`,
    read(path) {
      if (!list().includes(path)) return undefined;
      return git(root, ['show', `${commit}:${path}`]);
    },
    glob(pattern) {
      const patterns = typeof pattern === 'string' ? [pattern] : [...pattern];
      return list()
        .filter((p) => !p.split('/').some((seg) => seg === 'node_modules'))
        .filter((p) => patterns.some((g) => matchesGlob(p, g)))
        .sort();
    },
  };
}
