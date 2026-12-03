// Fixture repos started the way consumers start vitest. Each runs the committed
// dist/ through node_modules/@krelkor/test-tiers.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fast, fixture, integration, output, quarantined, RULES, tagLine, VITEST_CONFIG, vitest } from './helpers.js';

const made: string[] = [];
const repo = (files: Record<string, string>) => {
  const dir = fixture({ '.agents/pipeline.yaml': RULES, 'vitest.config.ts': VITEST_CONFIG, ...files });
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function listed(dir: string): Record<string, string> {
  const r = vitest(dir, ['list', '--json']);
  expect(r.status, output(r)).toBe(0);
  const rows = JSON.parse(r.stdout) as { file: string; projectName: string }[];
  return Object.fromEntries(rows.map((row) => [row.file.slice(dir.length + 1), row.projectName]));
}

describe('defineTierProjects in a vitest.config.ts consumer', () => {
  it('puts each file in its tier project, started with --root from a cwd that holds no rules file (agy3-3)', () => {
    const dir = repo({
      'tests/unit.test.ts': fast(),
      'tests/app/(group)/[id]/spawn.test.ts': integration,
    });
    expect(listed(dir)).toEqual({ 'tests/unit.test.ts': 'tier-fast', 'tests/app/(group)/[id]/spawn.test.ts': 'tier-integration' });
    const r = vitest(dir, ['run']);
    expect(r.status, output(r)).toBe(0);
  });

  it('fails config load on an untagged file, naming the fixture file, from a foreign cwd (agy3-3)', () => {
    const dir = repo({ 'tests/unit.test.ts': fast(), 'tests/untagged.test.ts': "import { it } from 'vitest';\nit('x', () => {});\n" });
    const r = vitest(dir, ['run']);
    expect(r.status).not.toBe(0);
    expect(output(r)).toContain('tests/untagged.test.ts: no tier tag');
  });

  it('fails config load on two tier tags or an unknown tier tag', () => {
    const dir = repo({
      'tests/two.test.ts': tagLine('tier-integration') + fast(),
      'tests/odd.test.ts': tagLine('tier-slow') + "import { it } from 'vitest';\nit('x', () => {});\n",
    });
    const out = output(vitest(dir, ['run']));
    expect(out).toContain('tests/two.test.ts: 2 tier tags (tier-integration, tier-fast)');
    expect(out).toContain('tests/odd.test.ts: unknown tier tag tier-slow');
  });

  it('fails config load when the rules file has no test_tiers, naming the key (agy3-5)', () => {
    const dir = repo({ '.agents/pipeline.yaml': 'touches: []\n', 'tests/unit.test.ts': fast() });
    const r = vitest(dir, ['run']);
    expect(r.status).not.toBe(0);
    expect(output(r)).toContain('.agents/pipeline.yaml: test_tiers: missing');
  });

  it('fails config load when the rules file is missing, naming the path', () => {
    const dir = repo({ 'tests/unit.test.ts': fast() });
    rmSync(join(dir, '.agents'), { recursive: true });
    const r = vitest(dir, ['run']);
    expect(r.status).not.toBe(0);
    expect(output(r)).toContain(`${dir}/.agents/pipeline.yaml: not found`);
  });

  it('fails config load on an invalid test_tiers, one line per key', () => {
    const dir = repo({
      '.agents/pipeline.yaml': RULES.replace('local: { mode: off }', 'local: { mode: shadow, select: [fast] }').replace('version: 1', 'version: 1\n  bogus: true'),
      'tests/unit.test.ts': fast(),
    });
    const out = output(vitest(dir, ['run']));
    expect(out).toContain('test_tiers.bogus: unknown key');
  });
});

describe('a tiers-only rules file in a vite.config.ts consumer', () => {
  it('loads from vite.config.ts with no touches key and runs every tier', () => {
    const dir = repo({
      '.agents/pipeline.yaml': 'test_tiers:\n  version: 1\n  lanes:\n    local: { mode: off }\n    ci: { mode: off }\n',
      'vite.config.ts': VITEST_CONFIG.replace("include: ['tests/**/*.test.ts']", "include: ['src/**/*.test.ts']"),
      'src/a.test.ts': fast(),
      'src/b.test.ts': integration,
    });
    rmSync(join(dir, 'vitest.config.ts'));
    expect(listed(dir)).toEqual({ 'src/a.test.ts': 'tier-fast', 'src/b.test.ts': 'tier-integration' });
    const r = vitest(dir, ['run']);
    expect(r.status, output(r)).toBe(0);
  });
});

describe('reporters', () => {
  const guard = `export default class Guard {
  onTestRunEnd() { console.log('[guard] executed=0 min=1 - fail'); process.exitCode = 1; }
}
`;
  const config = VITEST_CONFIG.replace(
    "include: ['tests/**/*.test.ts']",
    "include: ['tests/**/*.test.ts'], reporters: ['default', [import.meta.dirname + '/guard-reporter.ts', {}]]",
  );

  it('keeps a configured reporter that fails the run when TEST_TIERS_JSON_OUT is set, and writes the JSON (pi3-3)', () => {
    const dir = repo({ 'vitest.config.ts': config, 'guard-reporter.ts': guard, 'tests/unit.test.ts': fast() });
    const out = join(dir, 'reports', 'vitest.json');
    const r = vitest(dir, ['run'], { TEST_TIERS_JSON_OUT: out });
    expect(r.status, output(r)).toBe(1);
    expect(output(r)).toContain('[guard] executed=0 min=1 - fail');
    expect(existsSync(out)).toBe(true);
    const json = JSON.parse(readFileSync(out, 'utf8')) as { numPassedTests: number; numFailedTests: number };
    expect(json).toMatchObject({ numPassedTests: 1, numFailedTests: 0 });
  });

  it('appends the json reporter to vitest default list when the repo names none', () => {
    const dir = repo({ 'tests/unit.test.ts': fast() });
    const out = join(dir, 'vitest.json');
    const r = vitest(dir, ['run'], { TEST_TIERS_JSON_OUT: out });
    expect(r.status, output(r)).toBe(0);
    expect(r.stdout).toContain('1 passed');
    expect(existsSync(out)).toBe(true);
  });
});

describe('quarantine', () => {
  it('declares the quarantine tag, so --tags-filter=!quarantine holds a failing quarantined test out', () => {
    const dir = repo({ 'tests/flaky.test.ts': quarantined('fast', false) });
    expect(vitest(dir, ['run']).status).toBe(1);
    const r = vitest(dir, ['run', '--tags-filter=!quarantine']);
    expect(r.status, output(r)).toBe(0);
  });

  it('refuses a quarantine in a never_quarantine glob at config load', () => {
    const dir = repo({ 'tests/guards/money.test.ts': quarantined() });
    const out = output(vitest(dir, ['run']));
    expect(out).toContain('tests/guards/money.test.ts: carries the quarantine tag but never_quarantine protects it (tests/guards/**)');
  });

  it('refuses a quarantine in a file a module#EXPORT entry names', () => {
    const dir = repo({
      '.agents/pipeline.yaml': RULES.replace('never_quarantine: ["tests/guards/**"]', 'never_quarantine: ["src/pins.ts#PINS"]'),
      'src/pins.ts': "export const PINS: ReadonlyArray<{ file: string; title: string }> = [\n  { file: 'tests/pinned.test.ts', title: 'flaky' },\n];\n",
      'tests/pinned.test.ts': quarantined(),
    });
    expect(output(vitest(dir, ['run']))).toContain('tests/pinned.test.ts: carries the quarantine tag but never_quarantine protects it');
  });

  it('refuses a sixth quarantined test', () => {
    const files: Record<string, string> = {};
    for (let i = 1; i <= 6; i++) files[`tests/q${i}.test.ts`] = quarantined();
    const out = output(vitest(repo(files), ['run']));
    expect(out).toContain('quarantine: 6 quarantined tests, at most 5 per repo');
  });

  it('accepts five quarantined tests', () => {
    const files: Record<string, string> = {};
    for (let i = 1; i <= 5; i++) files[`tests/q${i}.test.ts`] = quarantined();
    const r = vitest(repo(files), ['run']);
    expect(r.status, output(r)).toBe(0);
  });

  it('refuses a module-level quarantine tag', () => {
    const dir = repo({ 'tests/whole.test.ts': tagLine('quarantine') + fast() });
    expect(output(vitest(dir, ['run']))).toContain('tests/whole.test.ts: @module-tag quarantine quarantines the whole file');
  });
});

describe('signals', () => {
  it('refuses a fast file that imports node:child_process', () => {
    const dir = repo({ 'tests/spawn.test.ts': integration.replace('tier-integration', 'tier-fast') });
    expect(output(vitest(dir, ['run']))).toContain('tests/spawn.test.ts: tagged tier-fast but uses a node:child_process import, which signals tier-integration');
  });

  it("refuses a fast file that calls one of the repo's signal names", () => {
    const dir = repo({ 'tests/cli.test.ts': fast().replace("import { expect, it } from 'vitest';", "import { expect, it } from 'vitest';\nimport { runCli } from './helpers';") });
    expect(output(vitest(dir, ['run']))).toContain('tests/cli.test.ts: tagged tier-fast but uses runCli, which signals tier-integration');
  });

  it('refuses a fast file that imports Playwright', () => {
    const dir = repo({ 'tests/page.test.ts': fast().replace("import { expect, it } from 'vitest';", "import { expect, it } from 'vitest';\nimport { chromium } from 'playwright';") });
    expect(output(vitest(dir, ['run']))).toContain('a Playwright or Chromium import, which signals tier-browser');
  });
});

describe('exclude', () => {
  // A killed mutation run can leave a second copy of the suite inside the repo.
  const UNTAGGED = "import { it } from 'vitest';\nit('x', () => {});\n";
  const stray = {
    'stryker-tmp/a/tests/unit.test.ts': fast('stray'),
    'stryker-tmp/a/tests/untagged.test.ts': UNTAGGED,
    'reports/b/guards/money.test.ts': quarantined(),
  };
  const rules = RULES.replace('never_quarantine: ["tests/guards/**"]', 'never_quarantine: ["**/guards/**"]');
  const config = (exclude?: string) =>
    VITEST_CONFIG.replace("include: ['tests/**/*.test.ts']", `include: ['**/*.test.ts']${exclude === undefined ? '' : `, exclude: ${exclude}`}`);

  it('drops tagged, untagged and protected-quarantined copies under excluded dirs before validation and membership', () => {
    const dir = repo({ '.agents/pipeline.yaml': rules, 'vitest.config.ts': config("['**/node_modules/**', 'stryker-tmp/**', 'reports/**']"), 'tests/unit.test.ts': fast(), ...stray });
    expect(listed(dir)).toEqual({ 'tests/unit.test.ts': 'tier-fast' });
    const r = vitest(dir, ['run']);
    expect(r.status, output(r)).toBe(0);
  });

  it('still validates a file outside the exclusions (a single glob string)', () => {
    const dir = repo({ 'vitest.config.ts': config("'stryker-tmp/**'"), 'tests/unit.test.ts': fast(), 'tests/untagged.test.ts': UNTAGGED, 'stryker-tmp/a/tests/untagged.test.ts': UNTAGGED });
    const out = output(vitest(dir, ['run']));
    expect(out).toContain('tests/untagged.test.ts: no tier tag');
    expect(out).not.toContain('stryker-tmp/');
  });

  it("defaults to vitest's configDefaults.exclude, which does not cover a stray copy", () => {
    const dir = repo({ 'vitest.config.ts': config(), 'tests/unit.test.ts': fast(), ...stray });
    expect(output(vitest(dir, ['run']))).toContain('stryker-tmp/a/tests/untagged.test.ts: no tier tag');
    const guarded = repo({ '.agents/pipeline.yaml': rules, 'vitest.config.ts': config(), 'tests/unit.test.ts': fast(), ...stray });
    expect(output(vitest(guarded, ['run']))).toContain('reports/b/guards/money.test.ts: carries the quarantine tag but never_quarantine protects it');
  });
});
