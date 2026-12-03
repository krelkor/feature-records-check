// A read-only view of a repository's files: the working tree, or one commit
// (a base ref). Every check reads files through a Tree, so the same rule runs
// against the working tree at config load and against base in `check --base`.
// A Tree owns the one exclude rule: every glob through it drops the paths its
// exclude globs match (vitest's `exclude`, default `configDefaults.exclude`).
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { configDefaults } from 'vitest/config';
import { git } from './git.js';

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

// Never walked, whatever the exclude list says: they are vitest's defaults and the walk's cost.
const IGNORED_DIR = /(^|[\\/])(node_modules|\.git)$/;

/** True when `path` equals `pattern` or matches it as a glob (paths such as `src/[id]/x.ts` match themselves). */
export function pathMatches(path: string, pattern: string): boolean {
  return path === pattern || matchesGlob(path, pattern);
}

const list = (patterns: string | readonly string[]) => (typeof patterns === 'string' ? [patterns] : [...patterns]);
const kept = (exclude: Exclude) => {
  const globs = list(exclude);
  return (path: string) => !globs.some((g) => matchesGlob(path, g));
};

export function workingTree(root: string, exclude: Exclude = configDefaults.exclude): Tree {
  const keep = kept(exclude);
  return {
    label: root,
    read(path) {
      const abs = join(root, path);
      if (!existsSync(abs) || !statSync(abs).isFile()) return undefined;
      return readFileSync(abs, 'utf8');
    },
    glob(pattern) {
      const found = globSync(list(pattern), { cwd: root, exclude: (p) => IGNORED_DIR.test(String(p)) })
        .map((p) => p.split('\\').join('/'))
        .filter((p) => keep(p) && statSync(join(root, p)).isFile());
      return [...new Set(found)].sort();
    },
  };
}

/** The tree of commit `ref` in the repository at `root`. Throws when the ref does not resolve. */
export function commitTree(root: string, ref: string, exclude: Exclude = configDefaults.exclude): Tree {
  const commit = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  const keep = kept(exclude);
  let files: string[] | undefined;
  const all = () => (files ??= git(root, ['ls-tree', '-r', '-z', '--name-only', commit]).split('\0').filter(Boolean));
  return {
    label: `<${ref}>`,
    read(path) {
      if (!all().includes(path)) return undefined;
      return git(root, ['show', `${commit}:${path}`]);
    },
    glob(pattern) {
      const patterns = list(pattern);
      return all()
        .filter((p) => keep(p) && patterns.some((g) => matchesGlob(p, g)))
        .sort();
    },
  };
}
