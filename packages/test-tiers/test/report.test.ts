// The normalized report's timings, tier and protection, `run --results-out`, and `deps --json`,
// in fixture repos running the committed dist/ the way a consumer does.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, commit, fixture, git, output, tagLine, VITEST_CONFIG } from './helpers.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const RULES = `number_changing: ["src/money/**"]
test_tiers:
  version: 1
  lanes:
    local: { mode: off }
    ci: { mode: off }
  never_quarantine: ["tests/guards/**"]
  never_quarantine_from: [number_changing]
`;

const SPAWNS = `  selected:
    tests/spawner.test.ts: { spawns: ["scripts/child.js"] }
    tests/shell.test.ts: { spawns: ["scripts/run.sh"] }
`;

const sleeps = (name: string, ms: number) => `${tagLine('tier-fast')}import { expect, it } from 'vitest';
it('${name}', async () => { await new Promise((r) => setTimeout(r, ${ms})); expect(1).toBe(1); });
`;

function repo(files: Record<string, string>, rules = RULES): string {
  const dir = fixture({ '.agents/pipeline.yaml': rules, 'vitest.config.ts': VITEST_CONFIG, '.gitignore': 'node_modules\nreports\n', ...files });
  made.push(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  commit(dir, 'base');
  return dir;
}

const readJson = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;

interface Report {
  repo: string;
  head: string;
  tests: { file: string; name: string; status: string; ms?: number }[];
  files: { file: string; tier?: string; protected: boolean; ms: number; setup_ms?: number }[];
}

const FILES = {
  'tests/slow.test.ts': sleeps('slow', 300),
  'tests/quick.test.ts': sleeps('quick', 30),
  'tests/guards/money.test.ts': sleeps('guard', 5),
  'src/money/sum.ts': 'export const sum = (a: number, b: number) => a + b;\n',
  'tests/sum.test.ts': `${tagLine('tier-fast')}import { expect, it } from 'vitest';\nimport { sum } from '../src/money/sum';\nit('sums', () => expect(sum(1, 2)).toBe(3));\n`,
};

describe('run --results-out', () => {
  it('writes tests with ms and files with tier, protected, ms and setup_ms', () => {
    const dir = repo(FILES);
    const r = cli(dir, ['run', '--lane', 'ci', '--base', '', '--json-out', 'reports/vitest.json', '--results-out', 'reports/r.json']);
    expect(r.status, output(r)).toBe(0);
    const report = readJson<Report>(join(dir, 'reports/r.json'));
    const vitest = readJson<{ testResults: { name: string; startTime: number; endTime: number; assertionResults: { title: string; duration: number }[] }[] }>(join(dir, 'reports/vitest.json'));
    expect(report.head).toBe(git(dir, ['rev-parse', 'HEAD']).trim());

    for (const result of vitest.testResults) {
      const file = result.name.slice(dir.length + 1);
      for (const t of result.assertionResults) {
        const entry = report.tests.find((e) => e.file === file && e.name === t.title)!;
        expect(Math.abs(entry.ms! - t.duration), `${file} ${t.title}`).toBeLessThanOrEqual(0.01);
      }
      expect(report.tests.find((e) => e.file === file && e.name === '')!.ms).toBeCloseTo(result.endTime - result.startTime, 1);
    }
    expect(report.tests.find((e) => e.file === 'tests/slow.test.ts' && e.name === 'slow')!.ms).toBeGreaterThanOrEqual(290);
    expect(report.tests.find((e) => e.file === 'tests/quick.test.ts' && e.name === 'quick')!.ms).toBeLessThan(250);

    expect(report.files.map((f) => f.file).sort()).toEqual(['tests/guards/money.test.ts', 'tests/quick.test.ts', 'tests/slow.test.ts', 'tests/sum.test.ts']);
    for (const f of report.files) {
      expect(f.tier).toBe('fast');
      expect(f.ms).toBeGreaterThanOrEqual(0);
      // vitest's own environment, prepare, collect and setup time: reported here, never negative.
      expect(f.setup_ms, f.file).toBeGreaterThanOrEqual(0);
    }
  });

  it('marks a file protected by never_quarantine and one whose import graph reaches never_quarantine_from', () => {
    const dir = repo(FILES);
    expect(cli(dir, ['run', '--lane', 'ci', '--base', '', '--results-out', 'r.json']).status).toBe(0);
    const prot = Object.fromEntries(readJson<Report>(join(dir, 'r.json')).files.map((f) => [f.file, f.protected]));
    expect(prot).toEqual({ 'tests/guards/money.test.ts': true, 'tests/sum.test.ts': true, 'tests/slow.test.ts': false, 'tests/quick.test.ts': false });
  });

  it('writes the report when the run fails, and keeps setup_ms out of file time minus test time', () => {
    const dir = repo({
      'tests/boom.test.ts': `${tagLine('tier-fast')}import { beforeAll, it } from 'vitest';\nbeforeAll(async () => { await new Promise((r) => setTimeout(r, 600)); });\nit('fails', () => { throw new Error('no'); });\n`,
    });
    const r = cli(dir, ['run', '--lane', 'ci', '--base', '', '--results-out', 'r.json']);
    expect(r.status).toBe(1);
    const report = readJson<Report>(join(dir, 'r.json'));
    expect(report.tests.find((t) => t.name === '')).toMatchObject({ file: 'tests/boom.test.ts', status: 'failed' });
    // beforeAll time is in none of vitest's per-file timings, so setup_ms stays small instead of ~600.
    expect(report.files[0]!.setup_ms).toBeLessThan(500);
  });

  it('leaves setup_ms out when vitest reported no timing for the file', () => {
    const dir = repo({ 'tests/ok.test.ts': sleeps('ok', 1) });
    // A vitest JSON report from a plain json reporter has no diagnostic: nightly-report keeps working on it.
    mkdirSync(join(dir, 'reports'), { recursive: true });
    writeFileSync(join(dir, 'reports/v.json'), JSON.stringify({ testResults: [{ name: join(dir, 'tests/ok.test.ts'), status: 'passed', startTime: 10, endTime: 15, assertionResults: [{ fullName: 'ok', status: 'passed', duration: 4 }] }] }));
    const r = cli(dir, ['nightly-report', '--vitest-json', 'reports/v.json', '--out', 'n.json']);
    expect(r.status, output(r)).toBe(0);
    const report = readJson<Report>(join(dir, 'n.json'));
    expect(report.tests).toEqual([
      { file: 'tests/ok.test.ts', name: '', status: 'passed', ms: 5 },
      { file: 'tests/ok.test.ts', name: 'ok', status: 'passed', ms: 4 },
    ]);
    expect(report.files).toBeUndefined();
  });
});

describe('deps --json', () => {
  const DEPS = {
    'src/lib/a.ts': "import { b } from './b';\nexport const a = b;\n",
    'src/lib/b.ts': 'export const b = 1;\n',
    'scripts/child.js': "import { c } from '../src/lib/c';\nconsole.log(c);\n",
    'src/lib/c.ts': 'export const c = 2;\n',
    'tests/pure.test.ts': `${tagLine('tier-fast')}import { expect, it } from 'vitest';\nimport { a } from '../src/lib/a';\nit('a', () => expect(a).toBe(1));\n`,
    'tests/spawner.test.ts': `${tagLine('tier-integration')}import { execFileSync } from 'node:child_process';\nimport { expect, it } from 'vitest';\nit('runs', () => expect(typeof execFileSync).toBe('function'));\n`,
    'scripts/run.sh': 'echo hi\n',
    'tests/shell.test.ts': `${tagLine('tier-integration')}import { execFileSync } from 'node:child_process';\nimport { expect, it } from 'vitest';\nit('runs', () => expect(typeof execFileSync).toBe('function'));\n`,
    'tests/unspawned.test.ts': `${tagLine('tier-integration')}import { execFileSync } from 'node:child_process';\nimport { expect, it } from 'vitest';\nit('runs', () => expect(typeof execFileSync).toBe('function'));\n`,
    'tests/page.test.ts': `${tagLine('tier-browser')}import { expect, it } from 'vitest';\nit('page', () => expect(1).toBe(1));\n`,
  };

  it('prints each test file’s transitive imports and spawn targets, complete only inside the static graph', () => {
    const dir = repo(DEPS, RULES + SPAWNS);
    const r = cli(dir, ['deps', '--json']);
    expect(r.status, output(r)).toBe(0);
    const { files } = JSON.parse(r.stdout) as { files: { file: string; tier?: string; imports: string[]; spawns: string[]; complete: boolean }[] };
    const by = Object.fromEntries(files.map((f) => [f.file, f]));
    expect(by['tests/pure.test.ts']).toEqual({ file: 'tests/pure.test.ts', tier: 'fast', imports: ['src/lib/a.ts', 'src/lib/b.ts'], spawns: [], complete: true });
    expect(by['tests/spawner.test.ts']).toMatchObject({ spawns: ['scripts/child.js'], imports: ['scripts/child.js', 'src/lib/c.ts'], complete: true });
    expect(by['tests/shell.test.ts']).toMatchObject({ spawns: ['scripts/run.sh'], complete: false });
    expect(by['tests/unspawned.test.ts']).toMatchObject({ spawns: [], complete: false });
    expect(by['tests/page.test.ts']).toMatchObject({ imports: [], complete: false });
  });

  it('requires --json', () => {
    const dir = repo(DEPS);
    const r = cli(dir, ['deps']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--json is required');
  });
});
