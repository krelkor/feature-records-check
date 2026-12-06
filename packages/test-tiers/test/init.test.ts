// `test-tiers init` in fixture repos: each case scaffolds a repo shape, then the
// scaffold is loaded the way a consumer loads it (vitest and `test-tiers check`).
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, fast, fixture, integration, output, PKG, vitest } from './helpers.js';

const made: string[] = [];
const repo = (files: Record<string, string>) => {
  const dir = fixture({ 'package.json': PACKAGE, ...files });
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const PACKAGE = `${JSON.stringify({ name: 'app', private: true, scripts: { test: 'vitest run', lint: 'eslint .' }, devDependencies: { vitest: '4.1.6' } }, null, 2)}\n`;
const version = (JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { version: string }).version;
const SPEC = `github:krelkor/feature-records-check#test-tiers-v${version}&path:/packages/test-tiers`;
/** A fixture test file without its first line, the tag line. */
const untagged = (body: string) => body.split('\n').slice(1).join('\n');
const read = (dir: string, file: string) => readFileSync(join(dir, file), 'utf8');

/** Every file under `dir` (node_modules aside) with its contents, to prove a refusal wrote nothing. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules') continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

/** Each listed file's vitest project, after tagging the proposals. */
function tagAndList(dir: string): Record<string, string> {
  const tagged = cli(dir, ['tag', '--classify', '--write']);
  expect(tagged.status, output(tagged)).toBe(0);
  const r = vitest(dir, ['list', '--json']);
  expect(r.status, output(r)).toBe(0);
  const rows = JSON.parse(r.stdout) as { file: string; projectName: string }[];
  return Object.fromEntries(rows.map((row) => [row.file.slice(dir.length + 1), row.projectName]));
}

describe('test-tiers init: a repo with no vitest config', () => {
  it('creates vitest.config.ts, sets the test script and devDependency, writes test_tiers, and proposes tiers as a dry run', () => {
    const dir = repo({
      'tests/unit.test.ts': untagged(fast()),
      'tests/spawn.test.ts': untagged(integration),
      'tests/guards/money.test.ts': untagged(fast()),
    });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);

    expect(read(dir, 'vitest.config.ts')).toContain('...defineTierProjects({');
    expect(r.stdout).toContain('vitest.config.ts: created with defineTierProjects');
    const pkg = JSON.parse(read(dir, 'package.json')) as { scripts: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.scripts).toEqual({ test: 'test-tiers run --lane local', lint: 'eslint .' });
    expect(pkg.devDependencies).toEqual({ vitest: '4.1.6', '@krelkor/test-tiers': SPEC });
    expect(r.stdout).toContain('scripts.test was `vitest run`, now `test-tiers run --lane local`');

    const rules = parse(read(dir, '.agents/pipeline.yaml')) as { test_tiers: unknown };
    expect(rules.test_tiers).toEqual({ version: 1, lanes: { local: { mode: 'off' }, ci: { mode: 'off' } }, never_quarantine: ['tests/guards/**'] });
    expect(r.stdout).toContain('never_quarantine seeded for review: tests/guards/** (1 test file)');

    // The proposal is a dry run: the files stay untagged until --write.
    expect(r.stdout).toContain('tier-integration\ttests/spawn.test.ts\t(a node:child_process import)');
    expect(read(dir, 'tests/unit.test.ts')).toBe(untagged(fast()));
    expect(r.stdout).toContain('.github/workflows: not found');
    expect(r.stdout).toContain('.no-mistakes.yaml: not found');

    expect(tagAndList(dir)).toEqual({ 'tests/guards/money.test.ts': 'tier-fast', 'tests/spawn.test.ts': 'tier-integration', 'tests/unit.test.ts': 'tier-fast' });
    const check = cli(dir, ['check']);
    expect(check.status, output(check)).toBe(0);
  });

  it('seeds never_quarantine from every guard glob that holds a test file, and from none when there is none', () => {
    const dir = repo({
      'tests/gates/lint.test.ts': fast(),
      'src/money.guard.test.ts': fast(),
      'tests/guards/README.md': 'not a test\n',
      'tests/unit.test.ts': fast(),
    });
    expect(cli(dir, ['init']).status).toBe(0);
    expect((parse(read(dir, '.agents/pipeline.yaml')) as { test_tiers: { never_quarantine: string[] } }).test_tiers.never_quarantine).toEqual([
      'tests/gates/**',
      '**/*.guard.test.*',
    ]);

    const none = repo({ 'tests/unit.test.ts': fast() });
    const r = cli(none, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(read(none, '.agents/pipeline.yaml')).toContain('  never_quarantine: []\n');
    expect(r.stdout).toContain('no guard tests found for never_quarantine');
  });
});

describe('test-tiers init: an existing vitest.config.ts', () => {
  const GUARD = "export default class Guard {\n  onTestRunEnd() { console.log('[guard] seen'); }\n}\n";
  // The personalfinance shape: shared options, an __dirname alias, a commented reporters list
  // holding an expression, plus a regex and braces in strings and comments the edit must skip.
  const CONFIG = `import { defineConfig } from 'vitest/config';
import path from 'path';

// test: { this comment is not the test block }
export default defineConfig({
  resolve: { alias: [{ find: /^~\\/(.*)$/, replacement: path.resolve(__dirname, 'src/$1') }] },
  test: {
    maxWorkers: 2,
    include: ['tests/**/*.test.ts'],
    env: { BRACES: '{ not code }' },
    // The guard reporter: 'default' stays first.
    reporters: ['default', [path.resolve(__dirname, './guard-reporter.ts'), {}]],
  },
});
`;

  it('moves include and reporters into the call, keeps the shared options, and the repo reporter still runs', () => {
    const dir = repo({ 'vitest.config.ts': CONFIG, 'guard-reporter.ts': GUARD, 'tests/unit.test.ts': untagged(fast()), 'other/skip.test.ts': fast() });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(r.stdout).toContain('vitest.config.ts (the config vitest loads): defineTierProjects added; moved include and reporters into it');
    expect(read(dir, 'vitest.config.ts')).toBe(`import { defineConfig } from 'vitest/config';
import path from 'path';
import { defineTierProjects } from '@krelkor/test-tiers';

// test: { this comment is not the test block }
export default defineConfig({
  resolve: { alias: [{ find: /^~\\/(.*)$/, replacement: path.resolve(__dirname, 'src/$1') }] },
  test: {
    maxWorkers: 2,
    env: { BRACES: '{ not code }' },
    ...defineTierProjects({
      root: __dirname, // the config's own directory, never process.cwd()
      include: ['tests/**/*.test.ts'],
      // The guard reporter: 'default' stays first.
      reporters: ['default', [path.resolve(__dirname, './guard-reporter.ts'), {}]],
    }),
  },
});
`);
    expect(tagAndList(dir)).toEqual({ 'tests/unit.test.ts': 'tier-fast' });
    const out = join(dir, 'reports', 'vitest.json');
    const run = vitest(dir, ['run'], { TEST_TIERS_JSON_OUT: out });
    expect(run.status, output(run)).toBe(0);
    expect(run.stdout).toContain('[guard] seen');
    expect(existsSync(out)).toBe(true);
  });

  it('moves exclude into the call and discovers test files with it, so a stray copy seeds nothing and joins no tier', () => {
    const config = `import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    exclude: ['**/node_modules/**', 'stryker-tmp/**'],
  },
});
`;
    const dir = repo({ 'vitest.config.ts': config, 'tests/unit.test.ts': untagged(fast()), 'stryker-tmp/src/money.guard.test.ts': untagged(fast()) });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(r.stdout).toContain('moved include and exclude into it');
    expect(r.stdout).toContain('1 untagged of 1 test files');
    expect(read(dir, 'vitest.config.ts')).toContain(`    ...defineTierProjects({
      root: import.meta.dirname, // the config's own directory, never process.cwd()
      include: ['**/*.test.ts'],
      exclude: ['**/node_modules/**', 'stryker-tmp/**'],
    }),`);
    expect(read(dir, '.agents/pipeline.yaml')).toContain('  never_quarantine: []\n');
    expect(tagAndList(dir)).toEqual({ 'tests/unit.test.ts': 'tier-fast' });
  });

  it('moves sequence into the call, so the spread keeps the repo\'s sequence options next to the tier sequencer', () => {
    const config = `import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    sequence: { hooks: 'list' },
  },
});
`;
    const dir = repo({ 'vitest.config.ts': config, 'tests/unit.test.ts': untagged(fast()) });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(r.stdout).toContain('moved include and sequence into it');
    expect(read(dir, 'vitest.config.ts')).toContain(`  test: {
    ...defineTierProjects({
      root: import.meta.dirname, // the config's own directory, never process.cwd()
      include: ['tests/**/*.test.ts'],
      sequence: { hooks: 'list' },
    }),
  },`);
    expect(tagAndList(dir)).toEqual({ 'tests/unit.test.ts': 'tier-fast' });
  });

  it('refuses, writing nothing, when test_tiers, test.projects or the loader is already there', () => {
    const cases: Record<string, string>[] = [
      { 'vitest.config.ts': CONFIG, '.agents/pipeline.yaml': 'test_tiers:\n  version: 1\n' },
      { 'vitest.config.ts': CONFIG.replace('maxWorkers: 2,', "maxWorkers: 2,\n    projects: ['packages/*'],") },
      { 'vitest.config.ts': CONFIG.replace('maxWorkers: 2,', 'maxWorkers: 2,\n    ...defineTierProjects({ root: __dirname, include: [] }),') },
    ];
    const expected = ['.agents/pipeline.yaml: test_tiers is already set; init will not overwrite it', 'vitest.config.ts: test.projects is already set', 'vitest.config.ts: already calls defineTierProjects'];
    cases.forEach((files, i) => {
      const dir = repo({ 'guard-reporter.ts': GUARD, 'tests/unit.test.ts': fast(), ...files });
      const before = snapshot(dir);
      const r = cli(dir, ['init']);
      expect(r.status, output(r)).toBe(1);
      expect(r.stderr).toContain(expected[i]);
      expect(r.stderr).toContain('test-tiers init: refused; nothing written');
      expect(snapshot(dir)).toEqual(before);
    });
  });
});

describe('test-tiers init: a vite.config.ts consumer', () => {
  it('edits vite.config.ts (no vitest.config.ts beside it), appends test_tiers to an existing rules file, and names a config that spreads its test', () => {
    // The vocaas shape: the loader goes in vite.config.ts; the mutation config spreads base.test.
    const vite = `import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  test: {
    include: ['tests/**/*.test.ts'],
    env: { PARAKEET_URL: '' },
  },
});
`;
    const mutation = "import { defineConfig } from 'vitest/config';\nimport base from './vite.config.ts';\n\nexport default defineConfig({ ...base, test: { ...base.test, include: ['tests/core/**/*.test.ts'] } });\n";
    const rules = '# The rules file.\ntouches:\n  - id: example\n    paths: ["src/**"] # comment kept\n';
    const dir = repo({ 'vite.config.ts': vite, 'vitest.mutation.config.ts': mutation, '.agents/pipeline.yaml': rules, 'tests/a.test.ts': untagged(fast()), 'tests/b.test.ts': untagged(integration) });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(existsSync(join(dir, 'vitest.config.ts'))).toBe(false);
    expect(read(dir, 'vite.config.ts')).toContain(`  test: {
    env: { PARAKEET_URL: '' },
    ...defineTierProjects({
      root: import.meta.dirname, // the config's own directory, never process.cwd()
      include: ['tests/**/*.test.ts'],
    }),
  },`);
    expect(read(dir, 'vitest.mutation.config.ts')).toBe(mutation);
    expect(r.stdout).toContain("vitest.mutation.config.ts spreads vite.config.ts's test, so it now inherits the tier projects: add `projects: undefined`");
    expect(read(dir, '.agents/pipeline.yaml').startsWith(rules)).toBe(true);
    expect(r.stdout).toContain('.agents/pipeline.yaml: test_tiers appended');
    expect(tagAndList(dir)).toEqual({ 'tests/a.test.ts': 'tier-fast', 'tests/b.test.ts': 'tier-integration' });
  });

  it('adds a test block to a vite config that has none, with the vitest types reference', () => {
    const vite = "import { defineConfig } from 'vite'\n\nexport default defineConfig({\n  plugins: [],\n})\n";
    const dir = repo({ 'vite.config.ts': vite, 'src/a.test.ts': untagged(fast()) });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(read(dir, 'vite.config.ts')).toBe(`/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import { defineTierProjects } from '@krelkor/test-tiers'

export default defineConfig({
  plugins: [],
  test: {
    ...defineTierProjects({
      root: import.meta.dirname, // the config's own directory, never process.cwd()
      include: ['**/*.{test,spec}.?(c|m)[jt]s?(x)'],
    }),
  },
})
`);
    expect(tagAndList(dir)).toEqual({ 'src/a.test.ts': 'tier-fast' });
  });
});

describe('test-tiers init: CI steps and commands.test', () => {
  const WORKFLOW = `name: CI
on:
  pull_request:
  schedule:
    - cron: '17 3 * * *'
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: pnpm install --frozen-lockfile
      # The suite, two workers.
      - name: Test
        timeout-minutes: 25
        run: pnpm test --maxWorkers=2 $EXTRA_ARGS
        env:
          APP_ALLOW_CI: '1'
      # Lint after.
      - run: pnpm lint
`;

  it('puts the plan step before the suite step, runs the suite through test-tiers run, and adds the shadow and nightly steps', () => {
    const dir = repo({ '.github/workflows/ci.yml': WORKFLOW, 'tests/unit.test.ts': fast() });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    const text = read(dir, '.github/workflows/ci.yml');
    const steps = (parse(text) as { jobs: { check: { steps: Record<string, unknown>[] } } }).jobs.check.steps;
    expect(steps.map((s) => s.name ?? s.run ?? s.uses)).toEqual([
      'actions/checkout@v4',
      'pnpm install --frozen-lockfile',
      'Test plan',
      'Test',
      'Upload test results',
      'Upload shadow result',
      'Quarantined tests (non-blocking)',
      'Nightly report',
      'Upload nightly report',
      'pnpm lint',
    ]);
    expect(steps[2]).toEqual({
      name: 'Test plan',
      id: 'plan',
      run: 'pnpm exec test-tiers plan --lane ci --base "${{ github.event.pull_request.base.sha }}" --out reports/test-tiers-plan.json --format github >> "$GITHUB_OUTPUT"',
    });
    expect(steps[3]).toEqual({
      name: 'Test',
      'timeout-minutes': 25,
      run: 'pnpm exec test-tiers run --lane ci --plan reports/test-tiers-plan.json --json-out reports/vitest.json --results-out reports/test-results.json --maxWorkers=2 $EXTRA_ARGS',
      env: { APP_ALLOW_CI: '1' },
    });
    expect(steps[4]).toEqual({
      name: 'Upload test results',
      if: 'always()',
      uses: 'actions/upload-artifact@v4',
      with: {
        name: 'test-results-${{ github.run_attempt }}',
        path: 'reports/test-tiers-plan.json\nreports/test-results.json\n',
        'if-no-files-found': 'ignore',
        'retention-days': 7,
      },
    });
    expect(steps[5]).toMatchObject({ if: "always() && github.event_name == 'pull_request'", 'continue-on-error': true, with: { name: 'test-tiers-shadow', path: 'reports/test-tiers-shadow.json' } });
    expect(steps[6]).toEqual({
      name: 'Quarantined tests (non-blocking)',
      if: "always() && github.event_name == 'schedule'",
      'continue-on-error': true,
      env: { APP_ALLOW_CI: '1', TEST_TIERS_JSON_OUT: 'reports/quarantine.json' },
      run: 'pnpm exec vitest run --tags-filter=quarantine --retry=2',
    });
    expect(steps[7]).toMatchObject({ run: 'pnpm exec test-tiers nightly-report --vitest-json reports/vitest.json --quarantine-json reports/quarantine.json --out reports/test-tiers-nightly.json' });
    expect(steps[8]).toMatchObject({ with: { name: 'test-tiers-nightly', path: 'reports/test-tiers-nightly.json' } });
    // The suite step keeps its own comment, and the next step's comment stays with it.
    expect(text).toContain('      # The suite, two workers.\n      - name: Test\n');
    expect(text).toContain('      # Lint after.\n      - run: pnpm lint\n');
    expect(text).not.toContain('--reporter');
    expect(r.stdout).not.toContain('no schedule trigger');
  });

  it('edits a bare `- run: pnpm test` step and notes a workflow with no schedule trigger', () => {
    const workflow = 'on: [pull_request]\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm test\n';
    const dir = repo({ '.github/workflows/ci.yml': workflow, 'tests/unit.test.ts': fast() });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    const steps = (parse(read(dir, '.github/workflows/ci.yml')) as { jobs: { check: { steps: { name?: string; run?: string }[] } } }).jobs.check.steps;
    expect(steps.map((s) => s.name ?? s.run)).toEqual([
      'Test plan',
      'pnpm exec test-tiers run --lane ci --plan reports/test-tiers-plan.json --json-out reports/vitest.json --results-out reports/test-results.json',
      'Upload test results',
      'Upload shadow result',
      'Quarantined tests (non-blocking)',
      'Nightly report',
      'Upload nightly report',
    ]);
    expect(steps[4]).toMatchObject({ env: { TEST_TIERS_JSON_OUT: 'reports/quarantine.json' } });
    expect(r.stdout).toContain('.github/workflows/ci.yml: no schedule trigger, so the nightly steps never run');
  });

  it('leaves the workflows alone and says so when more than one step runs the tests', () => {
    const workflow = 'on: [pull_request]\njobs:\n  a:\n    steps:\n      - run: pnpm test\n  b:\n    steps:\n      - run: pnpm vitest run\n';
    const dir = repo({ '.github/workflows/ci.yml': workflow, 'tests/unit.test.ts': fast() });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(read(dir, '.github/workflows/ci.yml')).toBe(workflow);
    expect(r.stdout).toContain('2 workflow steps run the tests');
  });

  it('refuses when a workflow already runs test-tiers plan', () => {
    const dir = repo({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: pnpm exec test-tiers plan --lane ci --base ""\n', 'tests/unit.test.ts': fast() });
    const r = cli(dir, ['init']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('.github/workflows/ci.yml: already runs test-tiers plan');
    expect(existsSync(join(dir, 'vitest.config.ts'))).toBe(false);
  });

  it('adds commands.test to .no-mistakes.yaml when absent, keeping the rest, and keeps one that is set', () => {
    const noMistakes = '# Gate config.\ncommands:\n  lint: pnpm lint # the lint gate\ngates: []\n';
    const dir = repo({ '.no-mistakes.yaml': noMistakes, 'tests/unit.test.ts': fast() });
    const r = cli(dir, ['init']);
    expect(r.status, output(r)).toBe(0);
    expect(read(dir, '.no-mistakes.yaml')).toBe('# Gate config.\ncommands:\n  test: pnpm test\n  lint: pnpm lint # the lint gate\ngates: []\n');

    const set = '# Gate config.\ncommands:\n  test: pnpm test\n';
    const kept = repo({ '.no-mistakes.yaml': set, 'tests/unit.test.ts': fast() });
    expect(cli(kept, ['init']).status).toBe(0);
    expect(read(kept, '.no-mistakes.yaml')).toBe(set);

    const none = repo({ '.no-mistakes.yaml': '# Gate config.\nagent: claude\n', 'tests/unit.test.ts': fast() });
    expect(cli(none, ['init']).status).toBe(0);
    expect(read(none, '.no-mistakes.yaml')).toBe('# Gate config.\nagent: claude\ncommands:\n  test: pnpm test\n');
  });
});

describe('test-tiers init --browser next-app', () => {
  it('adds the routes block from --routes-from and the app dir it finds, and the section passes config load', () => {
    const dir = repo({
      'src/app/page.tsx': 'export default function Page() { return null; }\n',
      'src/routes.ts': "export const ROUTES = ['/'];\n",
      'tests/unit.test.ts': fast(),
    });
    const r = cli(dir, ['init', '--browser', 'next-app', '--routes-from', 'src/routes.ts#ROUTES']);
    expect(r.status, output(r)).toBe(0);
    expect((parse(read(dir, '.agents/pipeline.yaml')) as { test_tiers: { routes: unknown } }).test_tiers.routes).toEqual({ kind: 'next-app', from: 'src/routes.ts#ROUTES', app_dir: 'src/app' });
    const check = cli(dir, ['check']);
    expect(check.status, output(check)).toBe(0);
  });

  it('needs --routes-from, and refuses a routes export that does not resolve', () => {
    const dir = repo({ 'src/app/page.tsx': 'export default function Page() { return null; }\n', 'tests/unit.test.ts': fast() });
    const missing = cli(dir, ['init', '--browser', 'next-app']);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('--browser next-app needs --routes-from <file>#<EXPORT>');
    const bad = cli(dir, ['init', '--browser', 'next-app', '--routes-from', 'src/routes.ts#ROUTES']);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('test_tiers.routes.from: src/routes.ts#ROUTES: src/routes.ts does not exist');
    expect(existsSync(join(dir, '.agents'))).toBe(false);
  });
});
