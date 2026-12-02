// The `test-tiers` command from dist/cli.js, run in fixture repos.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, fast, fixture, git, integration, output, quarantined, RULES, tagLine, VITEST_CONFIG, vitest } from './helpers.js';

const made: string[] = [];
const repo = (files: Record<string, string>) => {
  const dir = fixture({ '.agents/pipeline.yaml': RULES, 'vitest.config.ts': VITEST_CONFIG, '.gitignore': 'node_modules\n', ...files });
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function commitAll(dir: string, message: string) {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
}

describe('test-tiers check', () => {
  it('passes a valid repo and counts the files the vitest config resolves', () => {
    const r = cli(repo({ 'tests/unit.test.ts': fast(), 'tests/spawn.test.ts': integration }), ['check']);
    expect(r.status, output(r)).toBe(0);
    expect(r.stdout).toContain('test-tiers check: ok (2 test files)');
  });

  it('reports the config-load problems and exits 1', () => {
    const r = cli(repo({ 'tests/untagged.test.ts': "import { it } from 'vitest';\nit('x', () => {});\n" }), ['check']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('tests/untagged.test.ts: no tier tag');
  });

  it('runs the per-file checks even when the vitest config does not call defineTierProjects', () => {
    const plain = "import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['tests/**/*.test.ts'] } });\n";
    const r = cli(repo({ 'vitest.config.ts': plain, 'tests/unit.test.ts': fast(), 'tests/untagged.test.ts': "import { it } from 'vitest';\nit('x', () => {});\n" }), ['check']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('tests/untagged.test.ts: no tier tag');
  });

  it('with --base, refuses a change that loosens never_quarantine and quarantines a protected test in one go', () => {
    const dir = repo({ 'tests/guards/money.test.ts': fast() });
    git(dir, ['init', '-q', '-b', 'main']);
    commitAll(dir, 'base');
    writeFileSync(join(dir, '.agents/pipeline.yaml'), RULES.replace('never_quarantine: ["tests/guards/**"]', 'never_quarantine: []'));
    writeFileSync(join(dir, 'tests/guards/money.test.ts'), quarantined());
    commitAll(dir, 'loosen and quarantine');

    expect(cli(dir, ['check']).status).toBe(0);
    const r = cli(dir, ['check', '--base', 'main~1']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("tests/guards/money.test.ts: carries the quarantine tag but never_quarantine protects it (tests/guards/**); fix the test instead (against main~1's test_tiers)");
  });

  it("with --base, reads a module#EXPORT entry from base, not the working tree", () => {
    const rules = RULES.replace('never_quarantine: ["tests/guards/**"]', 'never_quarantine: ["src/pins.ts#PINS"]');
    const dir = repo({ '.agents/pipeline.yaml': rules, 'src/pins.ts': "export const PINS = [{ file: 'tests/pinned.test.ts' }];\n", 'tests/pinned.test.ts': fast() });
    git(dir, ['init', '-q', '-b', 'main']);
    commitAll(dir, 'base');
    writeFileSync(join(dir, 'src/pins.ts'), 'export const PINS = [];\n');
    writeFileSync(join(dir, 'tests/pinned.test.ts'), quarantined());

    expect(cli(dir, ['check']).status).toBe(0);
    const r = cli(dir, ['check', '--base', 'main']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('tests/pinned.test.ts: carries the quarantine tag but never_quarantine protects it');
  });

  it('with --base, fails when base has no test_tiers', () => {
    const dir = repo({ '.agents/pipeline.yaml': 'touches: []\n', 'tests/unit.test.ts': fast() });
    git(dir, ['init', '-q', '-b', 'main']);
    commitAll(dir, 'base');
    writeFileSync(join(dir, '.agents/pipeline.yaml'), RULES);
    const r = cli(dir, ['check', '--base', 'main']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('<main>/.agents/pipeline.yaml: test_tiers: missing');
  });

  it('refuses an unknown base ref', () => {
    const dir = repo({ 'tests/unit.test.ts': fast() });
    git(dir, ['init', '-q', '-b', 'main']);
    commitAll(dir, 'base');
    const r = cli(dir, ['check', '--base', 'nope']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--base nope does not resolve to a commit');
  });
});

describe('test-tiers tag --classify', () => {
  const untagged = (body: string) => body.split('\n').slice(1).join('\n');

  it('proposes a tier per untagged file from the signals, and writes only with --write', () => {
    const dir = repo({
      'tests/unit.test.ts': untagged(fast()),
      'tests/spawn.test.ts': untagged(integration),
      'tests/cli.test.ts': "import { runCli } from './helpers';\n",
      'tests/page.test.ts': "import { chromium } from 'playwright';\n",
      'tests/done.test.ts': fast(),
    });
    const dry = cli(dir, ['tag', '--classify']);
    expect(dry.status, output(dry)).toBe(0);
    expect(dry.stdout.trim().split('\n').sort()).toEqual([
      'tier-browser\ttests/page.test.ts\t(a Playwright or Chromium import)',
      'tier-fast\ttests/unit.test.ts',
      'tier-integration\ttests/cli.test.ts\t(runCli)',
      'tier-integration\ttests/spawn.test.ts\t(a node:child_process import)',
    ]);
    expect(readFileSync(join(dir, 'tests/unit.test.ts'), 'utf8')).toBe(untagged(fast()));

    expect(cli(dir, ['tag', '--classify', '--write', 'tests/unit.test.ts', 'tests/spawn.test.ts']).status).toBe(0);
    expect(readFileSync(join(dir, 'tests/unit.test.ts'), 'utf8')).toBe(tagLine('tier-fast') + untagged(fast()));
    expect(readFileSync(join(dir, 'tests/spawn.test.ts'), 'utf8')).toBe(tagLine('tier-integration') + untagged(integration));
  });

  it('leaves a written file passing config load', () => {
    const dir = repo({ 'tests/unit.test.ts': untagged(fast()), 'tests/spawn.test.ts': untagged(integration) });
    expect(cli(dir, ['tag', '--classify', '--write']).status).toBe(0);
    const r = vitest(dir, ['run']);
    expect(r.status, output(r)).toBe(0);
  });

  it('requires --classify', () => {
    expect(cli(repo({}), ['tag']).status).toBe(1);
  });
});
