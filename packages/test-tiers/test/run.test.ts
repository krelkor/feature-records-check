// G2: `plan`, `run`, `run-files` and `nightly-report` in fixture git repos,
// each running the committed dist/ the way a consumer does.
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, commit, fast, fixture, git, output, PKG, quarantined, sh, tagLine, VITEST_CONFIG } from './helpers.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const tiers = (body: string) => `test_tiers:\n  version: 1\n${body}`;
const RULES_OFF = tiers('  lanes:\n    local: { mode: off }\n    ci: { mode: off }\n  never_quarantine: ["tests/guards/**"]\n');

/** A committed fixture repo on `main`. */
function repo(files: Record<string, string>): string {
  const dir = fixture({ '.agents/pipeline.yaml': RULES_OFF, 'vitest.config.ts': VITEST_CONFIG, '.gitignore': 'node_modules\nreports\nseen-routes.txt\nout.json\nn.json\n', ...files });
  made.push(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  commit(dir, 'base');
  return dir;
}

const write = (dir: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
};

/** What the v0.3 reader (fm-culprit.sh) reads of a test entry: new fields are optional extras it ignores. */
const oldShape = <T extends { file: string; name: string; status: string }>(tests: T[]) => tests.map(({ file, name, status }) => ({ file, name, status }));

const readJson = <T = Record<string, unknown>>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;

function plan(dir: string, args: string[], env: Record<string, string> = {}) {
  const r = cli(dir, ['plan', ...args], env);
  expect(r.status, output(r)).toBe(0);
  return JSON.parse(r.stdout) as {
    reason: string;
    everything: boolean;
    excluded: string[];
    changed: string[];
    full_sweep: boolean;
    routes: string[];
    has_browser: boolean;
    mode: string;
    base: string;
    tiers: Record<string, string>;
  };
}

const shadowLine = (r: { stdout: string }) => r.stdout.split('\n').find((l) => l.startsWith('[tiers-shadow] ')) ?? '';

// ---------------------------------------------------------------- a next-app fixture with a route sweep

/** A browser entry that sweeps routes: TEST_TIERS_ROUTES scopes it, FAIL_ROUTES makes routes fail, and it reports failing routes. */
const SWEEP = `${tagLine('tier-browser')}
import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { AUDITED_ROUTES } from '../scripts/routes';
const failing = (process.env.FAIL_ROUTES ?? '').split(',').filter(Boolean);
it('sweeps routes', () => {
  const routes = process.env.TEST_TIERS_ROUTES ? process.env.TEST_TIERS_ROUTES.split(',') : [...AUDITED_ROUTES];
  writeFileSync(new URL('../seen-routes.txt', import.meta.url), process.env.TEST_TIERS_ROUTES ?? '<unset>');
  const bad = routes.filter((r) => failing.includes(r));
  if (process.env.TEST_TIERS_ROUTE_REPORT && !process.env.NO_ROUTE_REPORT) writeFileSync(process.env.TEST_TIERS_ROUTE_REPORT, JSON.stringify(bad));
  expect(bad).toEqual([]);
});
`;

const INTEGRATION_SELECTED = `${tagLine('tier-integration')}
import { expect, it } from 'vitest';
import { parse } from '../src/lib/parse';
it('parses', () => expect(parse('1')).toBe(1));
`;

function appRepo(lanes: string, extra = ''): string {
  return repo({
    '.agents/pipeline.yaml': `test_support: ["tests/**"]
number_changing: ["src/money/**"]
${tiers(`  lanes:
${lanes}
  always_paths: ["config/**"]
  refuse_selection_env: [NO_SELECTION]
  never_quarantine: ["tests/guards/**", "tests/sweep.test.ts"]
  selected:
    tests/sweep.test.ts: { routes: scoped }
    tests/parse.test.ts: { paths: ["data/**"] }
  routes:
    kind: next-app
    from: scripts/routes.ts#AUDITED_ROUTES
    app_dir: src/app
    pages: ["/plan"]
    full_sweep_paths: ["public/**", "src/app/globals.css"]
${extra}`)}`,
    'scripts/routes.ts': "export const AUDITED_ROUTES = ['/', '/cashflow'];\n",
    'src/app/layout.ts': 'export const layout = 1;\n',
    'src/app/globals.css': 'body {}\n',
    'src/app/page.ts': "import { home } from '../lib/home';\nexport default home;\n",
    'src/app/(app)/cashflow/page.ts': "import { cash } from '../../../lib/cash';\nexport default cash;\n",
    'src/app/plan/page.ts': "import { planned } from '../../lib/planned';\nexport default planned;\n",
    'src/lib/home.ts': 'export const home = 1;\n',
    'src/lib/cash.ts': 'export const cash = 2;\n',
    'src/lib/planned.ts': 'export const planned = 3;\n',
    'src/lib/parse.ts': 'export const parse = (s: string) => Number(s);\n',
    'src/lib/other.ts': 'export const other = 4;\n',
    'public/logo.svg': '<svg/>\n',
    'data/seed.csv': 'a\n',
    'tests/unit.test.ts': fast(),
    'tests/support/helper.ts': 'export const helper = 1;\n',
    'tests/sweep.test.ts': SWEEP,
    'tests/parse.test.ts': INTEGRATION_SELECTED,
  });
}

const SHADOW_BOTH = '    local: { mode: shadow, select: [integration, browser] }\n    ci: { mode: shadow, select: [integration, browser] }';
const ON_BOTH = '    local: { mode: on, select: [integration, browser] }\n    ci: { mode: on, select: [integration, browser] }';

describe('test-tiers plan', () => {
  it('selects the route whose page closure holds the change, and excludes the untouched selected entry', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/cash.ts': 'export const cash = 3;\n' });
    commit(dir, 'cash');
    const p = plan(dir, ['--base', base, '--lane', 'ci']);
    expect(p).toMatchObject({ reason: 'selected', everything: false, full_sweep: false, routes: ['/cashflow'], excluded: ['tests/parse.test.ts'], has_browser: true, mode: 'shadow' });
    expect(p.tiers).toEqual({ fast: 'whole', integration: 'selected', browser: 'selected' });
    expect(p.changed).toEqual(['src/lib/cash.ts']);
  });

  it('excludes the route entry and keeps has_browser false when nothing it reaches changed', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/other.ts': 'export const other = 5;\n' });
    commit(dir, 'other');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'selected', excluded: ['tests/parse.test.ts', 'tests/sweep.test.ts'], has_browser: false, routes: [] });
  });

  it.each([
    ['a layout', 'src/app/layout.ts', 'export const layout = 2;\n'],
    ['a full_sweep_paths stylesheet', 'src/app/globals.css', 'body { color: red }\n'],
    ['a public/** file', 'public/logo.svg', '<svg id="x"/>\n'],
    ['a non-test file under app_dir in no page closure', 'src/app/(app)/cashflow/unused.ts', 'export const u = 1;\n'],
  ])('full sweep on %s: every routes entry runs, routes unscoped', (_what, path, content) => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { [path]: content });
    commit(dir, 'sweep');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'selected', full_sweep: true, routes: [], excluded: ['tests/parse.test.ts'], has_browser: true });
  });

  it('a routes.pages hit selects the routes entry without adding a route (unscoped)', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/planned.ts': 'export const planned = 4;\n' });
    commit(dir, 'plan page');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'selected', full_sweep: false, routes: [], excluded: ['tests/parse.test.ts'], has_browser: true });
  });

  it('selects an entry through its own import graph and through a paths glob', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/parse.ts': 'export const parse = (s: string) => Number(s) + 0;\n' });
    commit(dir, 'graph');
    expect(plan(dir, ['--base', base, '--lane', 'ci']).excluded).toEqual(['tests/sweep.test.ts']);
    git(dir, ['reset', '-q', '--hard', base]);
    write(dir, { 'data/rows.csv': 'a\n' });
    commit(dir, 'paths');
    expect(plan(dir, ['--base', base, '--lane', 'ci']).excluded).toEqual(['tests/sweep.test.ts']);
  });

  it('the local lane counts uncommitted and untracked files; the ci lane does not', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'public/new.svg': '<svg/>\n' });
    expect(plan(dir, ['--base', base, '--lane', 'local'])).toMatchObject({ full_sweep: true });
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'empty-diff', everything: true });
  });

  it('applies the derived always set per file: a test_support helper forces everything, a test file under it does not', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'tests/unit.test.ts': fast('still adds') });
    commit(dir, 'test file');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'selected' });
    write(dir, { 'tests/support/helper.ts': 'export const helper = 2;\n' });
    commit(dir, 'helper');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'always-path:tests/support/helper.ts', everything: true, full_sweep: true });
  });

  it.each([
    ['always_paths', 'config/app.json', 'always-path:config/app.json'],
    ['a generic default', 'tsconfig.json', 'always-path:tsconfig.json'],
    ['the lockfile', 'pnpm-lock.yaml', 'always-path:pnpm-lock.yaml'],
  ])('plans everything on %s', (_what, path, reason) => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { [path]: '{}\n' });
    commit(dir, 'always');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason, everything: true });
  });

  it('an empty or all-zeros base plans everything with has_browser (schedule and workflow_dispatch)', () => {
    const dir = appRepo(SHADOW_BOTH);
    for (const base of ['', '0000000000000000000000000000000000000000']) {
      expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'no-base', everything: true, full_sweep: true, has_browser: true, excluded: [], base: '' });
    }
  });

  it('--format github writes the step outputs and --out writes the plan', () => {
    const dir = appRepo(SHADOW_BOTH);
    const r = cli(dir, ['plan', '--base', '', '--lane', 'ci', '--out', 'reports/plan.json', '--format', 'github']);
    expect(r.status, output(r)).toBe(0);
    expect(r.stdout).toBe('has_browser=true\neverything=true\nfull_sweep=true\n');
    expect(readJson(join(dir, 'reports/plan.json'))).toMatchObject({ reason: 'no-base', lane: 'ci' });
  });

  it('plans everything for mode off, a refused env, an empty diff and base rules without test_tiers', () => {
    const dir = appRepo('    local: { mode: off }\n    ci: { mode: shadow, select: [browser] }');
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    expect(plan(dir, ['--base', base, '--lane', 'local']).reason).toBe('mode-off');
    expect(plan(dir, ['--base', base, '--lane', 'ci']).reason).toBe('empty-diff');
    write(dir, { 'src/lib/other.ts': 'export const other = 9;\n' });
    commit(dir, 'other');
    expect(plan(dir, ['--base', base, '--lane', 'ci'], { NO_SELECTION: '1' }).reason).toBe('refused-env:NO_SELECTION');
    expect(plan(dir, ['--base', base, '--lane', 'ci']).reason).toBe('selected');
    const noRules = repo({ '.agents/pipeline.yaml': 'touches: {}\n', 'tests/unit.test.ts': fast() });
    write(noRules, { '.agents/pipeline.yaml': RULES_OFF.replace('ci: { mode: off }', 'ci: { mode: shadow }') });
    commit(noRules, 'adopt');
    expect(plan(noRules, ['--base', 'main~1', '--lane', 'ci']).reason).toBe('rules-missing');
  });

  it('reads test_tiers from base, so a change cannot switch its own lane on', () => {
    const dir = appRepo('    local: { mode: off }\n    ci: { mode: off }');
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    const rules = readFileSync(join(dir, '.agents/pipeline.yaml'), 'utf8').replace('ci: { mode: off }', 'ci: { mode: on, select: [browser] }');
    write(dir, { '.agents/pipeline.yaml': rules, 'src/lib/other.ts': 'export const other = 6;\n' });
    commit(dir, 'turn on');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'mode-off', mode: 'off' });
  });

  it('falls back to everything (graph-error) when the import graph cannot be read', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/parse.ts': 'export const parse = (s: string) => {{ Number(s);\n', 'src/lib/other.ts': 'export const other = 7;\n' });
    commit(dir, 'syntax error in a module the graph walks');
    expect(plan(dir, ['--base', base, '--lane', 'ci'])).toMatchObject({ reason: 'graph-error', everything: true });
  });
});

// ---------------------------------------------------------------- run

describe('test-tiers run: shadow scoring', () => {
  it('observes a route outside a scoped plan failing in the unscoped baseline as a route miss, and writes the CI record', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/cash.ts': 'export const cash = 3;\n' });
    commit(dir, 'cash');
    // An inherited TEST_TIERS_ROUTES never scopes the shadow baseline.
    const r = cli(dir, ['run', '--lane', 'ci', '--base', base], { FAIL_ROUTES: '/', TEST_TIERS_ROUTES: '/cashflow', GITHUB_EVENT_NAME: 'pull_request' });
    expect(r.status, output(r)).toBe(1);
    expect(readFileSync(join(dir, 'seen-routes.txt'), 'utf8')).toBe('<unset>');
    const line = shadowLine(r);
    expect(line).toContain('lane=ci event=pull_request reason=selected');
    expect(line).toContain('failed=1 missed=0 route_missed=1 guard_missed=1 unobserved=0');
    const record = readJson(join(dir, 'reports/test-tiers-shadow.json'));
    expect(record).toMatchObject({ event: 'pull_request', reason: 'selected', route_missed: 1, guard_missed: 1, detail: { route_missed: ['tests/sweep.test.ts'] } });
  });

  it('scores no route miss when the failing route is in the scoped plan', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/cash.ts': 'export const cash = 3;\n' });
    commit(dir, 'cash');
    const r = cli(dir, ['run', '--lane', 'ci', '--base', base], { FAIL_ROUTES: '/cashflow' });
    expect(r.status).toBe(1);
    expect(shadowLine(r)).toContain('failed=1 missed=0 route_missed=0');
  });

  it('counts a scoped entry that failed with no route report as a route miss', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/cash.ts': 'export const cash = 3;\n' });
    commit(dir, 'cash');
    const r = cli(dir, ['run', '--lane', 'ci', '--base', base], { FAIL_ROUTES: '/cashflow', NO_ROUTE_REPORT: '1' });
    expect(shadowLine(r)).toContain('route_missed=1');
  });

  it('a routes.pages-only plan scores no route miss (agy2-2)', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/planned.ts': 'export const planned = 4;\n' });
    commit(dir, 'plan page');
    const r = cli(dir, ['run', '--lane', 'ci', '--base', base], { FAIL_ROUTES: '/' });
    expect(r.status).toBe(1);
    expect(shadowLine(r)).toContain('failed=1 missed=0 route_missed=0 guard_missed=0');
  });

  it('a failing file the plan excluded is a file miss, and a guard miss when never_quarantine protects it', () => {
    const dir = appRepo(SHADOW_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/other.ts': 'export const other = 5;\n' });
    commit(dir, 'other');
    const r = cli(dir, ['run', '--lane', 'local', '--base', base], { FAIL_ROUTES: '/' });
    expect(r.status).toBe(1);
    expect(shadowLine(r)).toContain('event=local reason=selected');
    expect(shadowLine(r)).toContain('failed=1 missed=1 route_missed=0 guard_missed=1');
    expect(existsSync(join(dir, 'reports/test-tiers-shadow.json'))).toBe(false);
  });

  it('a filtered run (pnpm test <file>, -t) keeps the filter but writes no shadow record', () => {
    const dir = appRepo(SHADOW_BOTH);
    for (const args of [['tests/unit.test.ts'], ['-t', 'adds'], ['--', 'tests/unit.test.ts']]) {
      const r = cli(dir, ['run', '--lane', 'ci', '--base', '', ...args]);
      expect(r.status, output(r)).toBe(0);
      expect(r.stdout).toContain('1 passed');
      expect(shadowLine(r)).toBe('');
      expect(existsSync(join(dir, 'reports/test-tiers-shadow.json'))).toBe(false);
    }
  });

  it('an unfiltered shadow run with caller options still records, with no-base on an empty base', () => {
    const dir = appRepo(SHADOW_BOTH);
    const r = cli(dir, ['run', '--lane', 'ci', '--base', '', '--', '--maxWorkers=1', '--exclude', 'tests/parse.test.ts']);
    expect(r.status, output(r)).toBe(0);
    expect(shadowLine(r)).toContain('reason=no-base');
    expect(shadowLine(r)).toContain('unobserved=1');
  });
});

describe('test-tiers run: mode on', () => {
  it('runs the plan: excludes unselected entries and scopes routes only for a scoped plan', () => {
    const dir = appRepo(ON_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/cash.ts': 'export const cash = 3;\n' });
    commit(dir, 'cash');
    const json = join(dir, 'reports/vitest.json');
    const r = cli(dir, ['run', '--lane', 'ci', '--base', base, '--json-out', 'reports/vitest.json']);
    expect(r.status, output(r)).toBe(0);
    expect(readFileSync(join(dir, 'seen-routes.txt'), 'utf8')).toBe('/cashflow');
    const files = readJson<{ testResults: { name: string }[] }>(json).testResults.map((t) => t.name.slice(dir.length + 1)).sort();
    expect(files).toEqual(['tests/sweep.test.ts', 'tests/unit.test.ts']);
    expect(shadowLine(r)).toBe('');
  });

  it('runs the route entry unscoped on a full sweep', () => {
    const dir = appRepo(ON_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/app/layout.ts': 'export const layout = 2;\n' });
    commit(dir, 'layout');
    const r = cli(dir, ['run', '--lane', 'ci', '--base', base]);
    expect(r.status, output(r)).toBe(0);
    expect(readFileSync(join(dir, 'seen-routes.txt'), 'utf8')).toBe('<unset>');
  });

  it('reads the plan from --plan, so CI computes one plan and every step reads it', () => {
    const dir = appRepo(ON_BOTH);
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { 'src/lib/other.ts': 'export const other = 5;\n' });
    commit(dir, 'other');
    expect(cli(dir, ['plan', '--base', base, '--lane', 'ci', '--out', 'reports/plan.json']).status).toBe(0);
    const r = cli(dir, ['run', '--lane', 'ci', '--plan', 'reports/plan.json', '--json-out', 'reports/vitest.json']);
    expect(r.status, output(r)).toBe(0);
    const files = readJson<{ testResults: { name: string }[] }>(join(dir, 'reports/vitest.json')).testResults.map((t) => t.name.slice(dir.length + 1));
    expect(files).toEqual(['tests/unit.test.ts']);
    expect(cli(dir, ['run', '--lane', 'local', '--plan', 'reports/plan.json']).stderr).toContain('is a ci plan, not local');
  });
});

describe('test-tiers run: the local gate', () => {
  it('with no flags in a linked worktree that has origin/main but no origin/HEAD, resolves the merge-base', () => {
    const dir = appRepo(SHADOW_BOTH);
    git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    const wt = `${dir}-wt`;
    made.push(wt);
    git(dir, ['worktree', 'add', '-q', '-b', 'feature', wt]);
    mkdirSync(join(wt, 'node_modules', '@krelkor'), { recursive: true });
    symlinkSync(PKG, join(wt, 'node_modules', '@krelkor', 'test-tiers'), 'dir');
    write(wt, { 'src/lib/other.ts': 'export const other = 5;\n' });
    commit(wt, 'other');
    const r = cli(wt, ['run', '--lane', 'local']);
    expect(r.status, output(r)).toBe(0);
    expect(shadowLine(r)).toContain('lane=local event=local reason=selected');
  });

  it('with no remote ref plans everything as no-base', () => {
    const dir = appRepo(SHADOW_BOTH);
    const r = cli(dir, ['run', '--lane', 'local']);
    expect(r.status, output(r)).toBe(0);
    expect(shadowLine(r)).toContain('reason=no-base');
  });
});

describe('test-tiers run: quarantine', () => {
  it('holds a failing quarantined test out by default; a caller --tags-filter suppresses the default', () => {
    const dir = repo({ 'tests/flaky.test.ts': quarantined('fast', false) });
    const r = cli(dir, ['run', '--lane', 'local']);
    expect(r.status, output(r)).toBe(0);
    const caller = cli(dir, ['run', '--lane', 'local', '--', '--tags-filter=quarantine']);
    expect(caller.status).toBe(1);
    expect(output(caller)).toContain('flaky');
  });

  it("refuses a change that loosens never_quarantine and quarantines a protected test, against base's rules", () => {
    const dir = repo({ 'tests/guards/money.test.ts': fast() });
    const base = git(dir, ['rev-parse', 'HEAD']).trim();
    write(dir, { '.agents/pipeline.yaml': RULES_OFF.replace('never_quarantine: ["tests/guards/**"]', 'never_quarantine: []'), 'tests/guards/money.test.ts': quarantined() });
    commit(dir, 'loosen and quarantine');
    expect(cli(dir, ['run', '--lane', 'local', '--base', '']).status).toBe(0);
    const r = cli(dir, ['run', '--lane', 'local', '--base', base]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`tests/guards/money.test.ts: carries the quarantine tag but never_quarantine protects it (tests/guards/**); fix the test instead (against ${base}'s test_tiers)`);
    expect(r.stdout).not.toContain('Test Files');
  });

  it('refuses a quarantined test whose import graph reaches never_quarantine_from, in mode off too', () => {
    const dir = repo({
      '.agents/pipeline.yaml': `number_changing: ["src/money/**"]\n${RULES_OFF}`,
      'src/money/calc.ts': 'export const total = (a: number) => a;\n',
      'tests/total.test.ts': `${tagLine('tier-fast')}import { expect, it } from 'vitest';\nimport { total } from '../src/money/calc';\nit('totals', { tags: ['quarantine'] }, () => expect(total(1)).toBe(1));\n`,
    });
    const r = cli(dir, ['run', '--lane', 'local']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('tests/total.test.ts: carries the quarantine tag but its import graph reaches src/money/calc.ts, which never_quarantine_from (number_changing) protects');
  });

  it('pnpm test is run: it passes with a failing quarantined test and fails when a protected test is quarantined (pi3-5)', () => {
    const dir = repo({
      'package.json': JSON.stringify({ name: 'fx', private: true, type: 'module', scripts: { test: 'test-tiers run --lane local' } }),
      'tests/flaky.test.ts': quarantined('fast', false),
      'tests/guards/money.test.ts': fast(),
    });
    const ok = sh(dir, 'pnpm', ['test']);
    expect(ok.status, output(ok)).toBe(0);
    write(dir, { 'tests/guards/money.test.ts': quarantined() });
    const refused = sh(dir, 'pnpm', ['test']);
    expect(refused.status).not.toBe(0);
    expect(output(refused)).toContain('tests/guards/money.test.ts: carries the quarantine tag but never_quarantine protects it');
  });

  it('pnpm test <file> runs only that file and writes no shadow record', () => {
    const dir = repo({
      '.agents/pipeline.yaml': RULES_OFF.replace('local: { mode: off }', 'local: { mode: shadow }'),
      'package.json': JSON.stringify({ name: 'fx', private: true, type: 'module', scripts: { test: 'test-tiers run --lane local' } }),
      'tests/a.test.ts': fast('a'),
      'tests/b.test.ts': fast('b'),
    });
    const all = sh(dir, 'pnpm', ['test']);
    expect(all.status, output(all)).toBe(0);
    expect(shadowLine(all)).toContain('reason=no-base');
    const one = sh(dir, 'pnpm', ['test', 'tests/a.test.ts']);
    expect(one.status, output(one)).toBe(0);
    expect(one.stdout).toContain('Test Files  1 passed (1)');
    expect(shadowLine(one)).toBe('');
  });
});

describe('test-tiers run: reporters and exit status', () => {
  const guard = `export default class Guard {
  onTestRunEnd() { console.log('[guard] executed=0 min=1 - fail'); process.exitCode = 1; }
}
`;

  it('a configured reporter that fails an all-passing suite makes run exit 1, and the JSON is still written (pi3-3)', () => {
    const dir = repo({
      'vitest.config.ts': VITEST_CONFIG.replace("include: ['tests/**/*.test.ts']", "include: ['tests/**/*.test.ts'], reporters: ['default', [import.meta.dirname + '/guard-reporter.ts', {}]]"),
      'guard-reporter.ts': guard,
      'tests/unit.test.ts': fast(),
    });
    const r = cli(dir, ['run', '--lane', 'ci', '--base', '', '--json-out', 'reports/vitest.json']);
    expect(r.status, output(r)).toBe(1);
    expect(r.stdout).toContain('[guard] executed=0 min=1 - fail');
    expect(readJson(join(dir, 'reports/vitest.json'))).toMatchObject({ numPassedTests: 1, numFailedTests: 0 });
  });

  it('refuses a caller --reporter or --outputFile, pointing at --json-out', () => {
    const dir = repo({ 'tests/unit.test.ts': fast() });
    for (const args of [['--reporter=json'], ['--', '--reporter', 'dot'], ['--outputFile', 'x.json']]) {
      const r = cli(dir, ['run', '--lane', 'local', ...args]);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('use --json-out <file>');
    }
  });

  it('fails when vitest exits 0 but wrote no JSON report: a config whose own reporters key replaces the composed list', () => {
    const dir = repo({
      'vitest.config.ts': VITEST_CONFIG.replace("include: ['tests/**/*.test.ts'] }) }", "include: ['tests/**/*.test.ts'] }), reporters: ['default'] }"),
      'tests/unit.test.ts': fast(),
    });
    const r = cli(dir, ['run', '--lane', 'local']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('wrote no JSON report');
    expect(r.stderr).toContain('defineTierProjects');
  });

  it('a nested vitest that inherits TEST_TIERS_JSON_OUT does not replace the outer report', () => {
    const inner = { '.agents/pipeline.yaml': RULES_OFF, 'vitest.config.ts': VITEST_CONFIG, 'tests/inner.test.ts': fast('inner') };
    const nested = `${tagLine('tier-integration')}
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
const bin = join(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs');
it('runs a nested vitest', () => {
  const r = spawnSync(process.execPath, [bin, 'run', '--root', join(import.meta.dirname, '..', 'inner')], { env: process.env, encoding: 'utf8' });
  expect(r.status).toBe(0);
});
`;
    const files: Record<string, string> = { 'tests/nested.test.ts': nested, 'tests/unit.test.ts': fast() };
    for (const [p, c] of Object.entries(inner)) files[`inner/${p}`] = c;
    const dir = repo({ ...files, 'vitest.config.ts': VITEST_CONFIG.replace("include: ['tests/**/*.test.ts']", "include: ['tests/**/*.test.ts']") });
    const r = cli(dir, ['run', '--lane', 'ci', '--base', '', '--json-out', 'reports/vitest.json']);
    expect(r.status, output(r)).toBe(0);
    const names = readJson<{ testResults: { name: string }[] }>(join(dir, 'reports/vitest.json')).testResults.map((t) => t.name.slice(dir.length + 1)).sort();
    expect(names).toEqual(['tests/nested.test.ts', 'tests/unit.test.ts']);
  });
});

// ---------------------------------------------------------------- run-files and nightly-report

const TOP_THROW = `${tagLine('tier-fast')}import { it } from 'vitest';\nthrow new Error('top-level boom');\nit('never', () => {});\n`;
const HOOK_THROW = `${tagLine('tier-fast')}import { beforeAll, it } from 'vitest';\nbeforeAll(() => { throw new Error('hook boom'); });\nit('t1', () => {});\n`;

describe('test-tiers run-files', () => {
  it('runs exactly the named files and gives a failed file-level entry for a top-level throw and a failing beforeAll (agy3-1)', () => {
    const dir = repo({ 'tests/top.test.ts': TOP_THROW, 'tests/hook.test.ts': HOOK_THROW, 'tests/ok.test.ts': fast('ok'), 'tests/other.test.ts': fast('other') });
    const r = cli(dir, ['run-files', '--report', 'reports/files.json', '--', 'tests/top.test.ts', 'tests/hook.test.ts', 'tests/ok.test.ts']);
    expect(r.status).toBe(1);
    const report = readJson<{ repo: string; head: string; tests: { file: string; name: string; status: string }[] }>(join(dir, 'reports/files.json'));
    expect(report.head).toBe(git(dir, ['rev-parse', 'HEAD']).trim());
    expect(oldShape(report.tests).sort((a, b) => (a.file + a.name).localeCompare(b.file + b.name))).toEqual([
      { file: 'tests/hook.test.ts', name: '', status: 'failed' },
      { file: 'tests/hook.test.ts', name: 't1', status: 'skipped' },
      { file: 'tests/ok.test.ts', name: '', status: 'passed' },
      { file: 'tests/ok.test.ts', name: 'ok', status: 'passed' },
      { file: 'tests/top.test.ts', name: '', status: 'failed' },
    ]);
  });

  it('holds quarantined tests out and runs with no retry', () => {
    const dir = repo({ 'tests/flaky.test.ts': quarantined('fast', false) });
    const r = cli(dir, ['run-files', '--report', 'out.json', '--', 'tests/flaky.test.ts']);
    expect(r.status, output(r)).toBe(0);
    expect(oldShape(readJson<{ tests: { file: string; name: string; status: string }[] }>(join(dir, 'out.json')).tests)).toEqual([
      { file: 'tests/flaky.test.ts', name: '', status: 'passed' },
      { file: 'tests/flaky.test.ts', name: 'flaky', status: 'skipped' },
      { file: 'tests/flaky.test.ts', name: 'steady', status: 'passed' },
    ]);
  });
});

describe('test-tiers nightly-report', () => {
  it('normalizes the suite report with file-level entries and the quarantine counts', () => {
    const dir = repo({ 'tests/top.test.ts': TOP_THROW, 'tests/hook.test.ts': HOOK_THROW, 'tests/flaky.test.ts': quarantined('fast', false), 'tests/ok.test.ts': `${tagLine('tier-fast')}import { describe, expect, it } from 'vitest';\ndescribe('group', () => { it('adds', () => expect(2).toBe(2)); it.todo('later'); });\n` });
    expect(cli(dir, ['run', '--lane', 'ci', '--base', '', '--json-out', 'reports/vitest.json']).status).toBe(1);
    // The nightly quarantine step: vitest run --tags-filter=quarantine with TEST_TIERS_JSON_OUT.
    const q = sh(dir, process.execPath, [join(PKG, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--tags-filter=quarantine', '--retry=2'], { TEST_TIERS_JSON_OUT: join(dir, 'reports/quarantine.json') });
    expect(q.status).toBe(1);
    const r = cli(dir, ['nightly-report', '--vitest-json', 'reports/vitest.json', '--quarantine-json', 'reports/quarantine.json', '--out', 'reports/test-tiers-nightly.json'], { GITHUB_REPOSITORY: 'owner/fixture-repo' });
    expect(r.status, output(r)).toBe(0);
    const report = readJson<{ repo: string; head: string; tests: { file: string; name: string; status: string }[]; quarantine: unknown }>(join(dir, 'reports/test-tiers-nightly.json'));
    expect(report.repo).toBe('fixture-repo');
    expect(report.head).toBe(git(dir, ['rev-parse', 'HEAD']).trim());
    expect(report.quarantine).toEqual({ passed: 0, failed: 1 });
    expect(oldShape(report.tests)).toEqual(
      expect.arrayContaining([
        { file: 'tests/top.test.ts', name: '', status: 'failed' },
        { file: 'tests/hook.test.ts', name: '', status: 'failed' },
        { file: 'tests/hook.test.ts', name: 't1', status: 'skipped' },
        { file: 'tests/ok.test.ts', name: '', status: 'passed' },
        { file: 'tests/ok.test.ts', name: 'group adds', status: 'passed' },
        { file: 'tests/ok.test.ts', name: 'group later', status: 'skipped' },
        { file: 'tests/flaky.test.ts', name: 'flaky', status: 'skipped' },
      ]),
    );
    expect(report.tests.filter((t) => t.status === 'failed').map((t) => t.file).sort()).toEqual(['tests/hook.test.ts', 'tests/top.test.ts']);
  });

  it('keeps the nightly report when the quarantine report is missing', () => {
    const dir = repo({ 'tests/ok.test.ts': fast() });
    expect(cli(dir, ['run', '--lane', 'ci', '--base', '', '--json-out', 'reports/vitest.json']).status).toBe(0);
    const r = cli(dir, ['nightly-report', '--vitest-json', 'reports/vitest.json', '--quarantine-json', 'reports/none.json', '--out', 'n.json']);
    expect(r.status, output(r)).toBe(0);
    expect(r.stderr).toContain('quarantine counts left out');
    expect(readJson(join(dir, 'n.json'))).not.toHaveProperty('quarantine');
  });

  it('fails without the suite report', () => {
    const dir = repo({ 'tests/ok.test.ts': fast() });
    expect(cli(dir, ['nightly-report', '--vitest-json', 'reports/vitest.json', '--out', 'n.json']).status).toBe(1);
  });
});
