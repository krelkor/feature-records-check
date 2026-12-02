// validateTestTiers: the section 4 validation rules, one case each.
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { testTiersSchema, validateTestTiers } from '../src/index.js';
import { fixture, integration, quarantined, tagLine } from './helpers.js';

const dir = fixture({
  'tests/unit.test.ts': tagLine('tier-fast'),
  'tests/spawn.test.ts': integration,
  'tests/page.test.ts': tagLine('tier-browser'),
  'tests/guards/money.test.ts': quarantined(),
  'scripts/app.ts': '',
  'src/app/layout.tsx': '',
  'src/app/page.tsx': '',
  'src/app/(app)/plan/page.tsx': '',
  'src/app/ingest/[id]/page.tsx': '',
  'scripts/routes.ts': "export const ROUTES = ['/', '/plan'] as const;\nexport const COMPUTED = ['/'].map((r) => r);\n",
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const base = { version: 1, lanes: { local: { mode: 'off' }, ci: { mode: 'off' } } };
const validate = (extra: Record<string, unknown>, rules: Record<string, unknown> = {}) => validateTestTiers({ ...base, ...extra }, { repoRoot: dir, rules });

describe('validateTestTiers', () => {
  it('accepts the minimal section and fills the defaults', () => {
    expect(validate({})).toEqual([]);
    expect(testTiersSchema.parse(base).commands.run_files).toBe('pnpm exec test-tiers run-files --report {report} -- {files}');
  });

  it('rule 1: version is 1', () => {
    expect(validate({ version: 2 })).toEqual([expect.stringMatching(/^test_tiers\.version: /)]);
  });

  it('rule 2: a lane never selects fast', () => {
    expect(validate({ lanes: { local: { mode: 'shadow', select: ['fast', 'browser'] }, ci: { mode: 'off' } } })).toEqual([
      'test_tiers.lanes.local.select: fast is never selectable; it runs whole on every run',
    ]);
  });

  it('rule 3: a selected key is an existing integration or browser test file', () => {
    expect(validate({ selected: { 'tests/spawn.test.ts': {}, 'tests/page.test.ts': {} } })).toEqual([]);
    expect(validate({ selected: { 'tests/unit.test.ts': {}, 'tests/nope.test.ts': {} } })).toEqual([
      'test_tiers.selected.tests/unit.test.ts: must be a test file tagged tier-integration or tier-browser',
      'test_tiers.selected.tests/nope.test.ts: no such test file',
    ]);
  });

  it('rule 4: spawns and paths entries exist or match a file', () => {
    expect(validate({ selected: { 'tests/spawn.test.ts': { spawns: ['scripts/app.ts'], paths: ['src/app/**'] } } })).toEqual([]);
    expect(validate({ selected: { 'tests/spawn.test.ts': { spawns: ['scripts/gone.ts'], paths: ['nowhere/**'] } } })).toEqual([
      'test_tiers.selected.tests/spawn.test.ts.spawns: scripts/gone.ts matches no file',
      'test_tiers.selected.tests/spawn.test.ts.paths: nowhere/** matches no file',
    ]);
  });

  it('rule 5: always_from and never_quarantine_from name existing rules-file keys', () => {
    expect(validate({ always_from: ['touches'], never_quarantine_from: ['number_changing'] }, { touches: [], number_changing: [] })).toEqual([]);
    expect(validate({ always_from: ['touches'], never_quarantine_from: ['core'] })).toEqual([
      'test_tiers.always_from: names touches, which is not a key of the rules file',
      'test_tiers.never_quarantine_from: names core, which is not a key of the rules file',
    ]);
    // Omitted: the implicit defaults resolve to whichever keys exist, possibly none.
    expect(validate({})).toEqual([]);
  });

  it('rule 6: routes.from resolves to a literal array, pages are pages under app_dir, routes: needs a routes block', () => {
    const routes = { kind: 'next-app', from: 'scripts/routes.ts#ROUTES', app_dir: 'src/app', pages: ['/plan', '/ingest/abc'] };
    expect(validate({ routes, selected: { 'tests/page.test.ts': { routes: 'scoped' } } })).toEqual([]);
    expect(validate({ routes: { ...routes, from: 'scripts/routes.ts#COMPUTED', pages: ['/nowhere'] } })).toEqual([
      expect.stringMatching(/^test_tiers\.routes\.from: scripts\/routes\.ts#COMPUTED: COMPUTED is not a plain literal/),
      'test_tiers.routes.pages: /nowhere is not a page under src/app',
    ]);
    expect(validate({ selected: { 'tests/page.test.ts': { routes: 'any' } } })).toEqual(['test_tiers.selected.tests/page.test.ts.routes: needs a test_tiers.routes block']);
  });

  it('rule 6: a never_quarantine module#EXPORT entry must resolve', () => {
    expect(validate({ never_quarantine: ['scripts/routes.ts#MISSING'] })).toEqual(['test_tiers.never_quarantine: scripts/routes.ts#MISSING: no `export const MISSING`']);
  });

  it('rule 7: no quarantined test in a never_quarantine file', () => {
    expect(validate({ never_quarantine: ['tests/guards/**'] })).toEqual([
      'tests/guards/money.test.ts: carries the quarantine tag but never_quarantine protects it (tests/guards/**); fix the test instead',
    ]);
  });

  it('rule 8: inactive is a non-empty reason', () => {
    expect(validate({ selected: { 'tests/spawn.test.ts': { inactive: '  ' } } })).toEqual(['test_tiers.selected.tests/spawn.test.ts.inactive: must be a non-empty reason']);
  });

  it('rule 9: commands.run_files carries {files} and {report} as whole words', () => {
    expect(validate({ commands: { run_files: 'pnpm exec x --report={report} {files}' } })).toEqual(['test_tiers.commands.run_files: must contain {report} as a whole word']);
  });

  it('rule 10: unknown keys are errors, at any depth', () => {
    expect(validate({ extra: 1, lanes: { local: { mode: 'off', speed: 1 }, ci: { mode: 'off' } } })).toEqual(
      expect.arrayContaining(['test_tiers.extra: unknown key', 'test_tiers.lanes.local.speed: unknown key']),
    );
  });
});
