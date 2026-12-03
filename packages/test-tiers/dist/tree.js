// A read-only view of a repository's files: the working tree, or one commit
// (a base ref). Every check reads files through a Tree, so the same rule runs
// against the working tree at config load and against base in `check --base`.
// A Tree owns the one exclude rule: every glob through it drops the paths its
// exclude globs match (vitest's `exclude`, default `configDefaults.exclude`).
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, matchesGlob } from 'node:path';
import { git } from './git.js';
// Never walked, whatever the exclude list says: they are vitest's defaults and the walk's cost.
const IGNORED_DIR = /(^|[\\/])(node_modules|\.git)$/;
/** True when `path` equals `pattern` or matches it as a glob (paths such as `src/[id]/x.ts` match themselves). */
export function pathMatches(path, pattern) {
    return path === pattern || matchesGlob(path, pattern);
}
// vitest/config loads vite, so it is read on first use, never at import: the package
// root must load no vitest runtime. Its CommonJS build loads synchronously (it requires
// vite, an ES module, which Node >=22.12 allows).
let vitestExclude;
const defaultExclude = () => (vitestExclude ??= createRequire(import.meta.url)('vitest/config').configDefaults.exclude);
const list = (patterns) => (typeof patterns === 'string' ? [patterns] : [...patterns]);
const kept = (exclude) => {
    const globs = list(exclude);
    return (path) => !globs.some((g) => matchesGlob(path, g));
};
export function workingTree(root, exclude = defaultExclude()) {
    const keep = kept(exclude);
    return {
        label: root,
        read(path) {
            const abs = join(root, path);
            if (!existsSync(abs) || !statSync(abs).isFile())
                return undefined;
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
export function commitTree(root, ref, exclude = defaultExclude()) {
    const commit = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
    const keep = kept(exclude);
    let files;
    const all = () => (files ??= git(root, ['ls-tree', '-r', '-z', '--name-only', commit]).split('\0').filter(Boolean));
    return {
        label: `<${ref}>`,
        read(path) {
            if (!all().includes(path))
                return undefined;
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
