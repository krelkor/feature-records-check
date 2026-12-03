// Fixture repos for the package's tests. Each fixture lives under test/.tmp and
// installs the package the way a consumer does: node_modules/@krelkor/test-tiers
// points at this package, so fixtures exercise the committed dist/.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const PKG = resolve(import.meta.dirname, '..');
const TMP = join(PKG, 'test', '.tmp');
const VITEST = join(PKG, 'node_modules', '.bin', 'vitest');
const CLI = join(PKG, 'dist', 'cli.js');

export const RULES = `touches:
  - id: example
    paths: ["src/**"]
test_tiers:
  version: 1
  lanes:
    local: { mode: off }
    ci: { mode: off }
  never_quarantine: ["tests/guards/**"]
  signals:
    integration: [runCli]
`;

export const VITEST_CONFIG = `import { defineConfig } from 'vitest/config';
import { defineTierProjects } from '@krelkor/test-tiers';
export default defineConfig({
  test: { ...defineTierProjects({ root: import.meta.dirname, include: ['tests/**/*.test.ts'] }) },
});
`;

// Tag lines live only in this helper: vitest reads `@module-tag` lines from the
// package's own test files too, so a test file must never spell one literally.
export const tagLine = (tag: string) => `// @module-tag ${tag}\n`;

export const fast = (name = 'adds') => `// @module-tag tier-fast
import { expect, it } from 'vitest';
it('${name}', () => expect(1 + 1).toBe(2));
`;

export const integration = `// @module-tag tier-integration
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
it('spawns node', () => expect(execFileSync(process.execPath, ['-e', 'process.stdout.write("hi")'], { encoding: 'utf8' })).toBe('hi'));
`;

/** A test file whose test carries the quarantine tag. */
export const quarantined = (tier = 'fast', passes = true) => `// @module-tag tier-${tier}
import { expect, it } from 'vitest';
it('flaky', { tags: ['quarantine'] }, () => expect(${passes ? 1 : 0}).toBe(1));
it('steady', () => expect(1).toBe(1));
`;

export function fixture(files: Record<string, string>): string {
  mkdirSync(TMP, { recursive: true });
  const dir = mkdtempSync(join(TMP, 'fx-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  mkdirSync(join(dir, 'node_modules', '@krelkor'), { recursive: true });
  symlinkSync(PKG, join(dir, 'node_modules', '@krelkor', 'test-tiers'), 'dir');
  return dir;
}

function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // GITHUB_* would change the repo name, event and default reporters inside fixtures when the suite runs in CI.
  for (const [k, v] of Object.entries(process.env)) if (!/^(VITEST|TEST_TIERS_|GITHUB_|NODE_OPTIONS$)/.test(k)) env[k] = v;
  return { ...env, NO_COLOR: '1', ...extra };
}

/** vitest started with --root <dir> from a cwd that holds no rules file (agy3-3). */
export function vitest(dir: string, args: string[], env: Record<string, string> = {}): SpawnSyncReturns<string> {
  return spawnSync(VITEST, [args[0] ?? 'run', '--root', dir, ...args.slice(1)], { cwd: tmpdir(), env: cleanEnv(env), encoding: 'utf8' });
}

export function cli(dir: string, args: string[], env: Record<string, string> = {}): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: cleanEnv(env), encoding: 'utf8' });
}

/** A command (such as `pnpm test`) in the fixture, with node_modules/.bin/test-tiers on PATH as a consumer has it. */
export function sh(dir: string, command: string, args: string[], env: Record<string, string> = {}): SpawnSyncReturns<string> {
  const bin = join(dir, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'test-tiers'), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`, { mode: 0o755 });
  const base = cleanEnv(env);
  return spawnSync(command, args, { cwd: dir, env: { ...base, PATH: `${bin}:${base.PATH ?? ''}` }, encoding: 'utf8' });
}

export function commit(dir: string, message: string): string {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

export function git(dir: string, args: string[]): string {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

export const output = (r: SpawnSyncReturns<string>) => `${r.stdout}\n${r.stderr}`;
