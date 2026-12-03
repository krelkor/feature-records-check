// The `test_tiers` rules-file section: one shared schema (section 4) and its
// validation rules. Each repo's rules-file validator delegates to validateTestTiers.
import { z } from 'zod';
import { readExportList } from './export-literal.js';
import { protectedUseProblems } from './quarantine.js';
import { pageGlob, pageSegments, routeMatches, trimAppDir } from './routes.js';
import { TIERS, testFileFacts, tierOfTag } from './tiers.js';
import { type Tree, workingTree } from './tree.js';

const globs = z.array(z.string().min(1));
const NON_FAST = ['integration', 'browser'] as const;

const lane = z.strictObject({
  mode: z.enum(['off', 'shadow', 'on']),
  select: z.array(z.enum(TIERS)).default([]),
});

export const testTiersSchema = z.strictObject({
  version: z.literal(1),
  lanes: z.strictObject({ local: lane, ci: lane }),
  always_from: z.array(z.string().min(1)).optional(),
  always_paths: globs.default([]),
  refuse_selection_env: z.array(z.string().min(1)).default([]),
  never_quarantine_from: z.array(z.string().min(1)).optional(),
  never_quarantine: globs.default([]),
  signals: z.strictObject({ integration: z.array(z.string().min(1)).optional(), browser: z.array(z.string().min(1)).optional() }).default({}),
  selected: z
    .record(
      z.string().min(1),
      z.strictObject({
        spawns: globs.optional(),
        paths: globs.optional(),
        routes: z.enum(['scoped', 'any']).optional(),
        inactive: z.string().trim().min(1, 'must be a non-empty reason').optional(),
      }),
    )
    .default({}),
  routes: z
    .strictObject({
      kind: z.literal('next-app'),
      from: z.string().min(1),
      app_dir: z.string().min(1),
      pages: z.array(z.string().startsWith('/')).default([]),
      full_sweep_paths: globs.default([]),
    })
    .optional(),
  commands: z
    .strictObject({
      install: z.string().min(1).default('pnpm install --frozen-lockfile'),
      run_files: z.string().min(1).default('pnpm exec test-tiers run-files --report {report} -- {files}'),
    })
    .default({ install: 'pnpm install --frozen-lockfile', run_files: 'pnpm exec test-tiers run-files --report {report} -- {files}' }),
});

export type TestTiers = z.output<typeof testTiersSchema>;

/** A validated section with its derived values resolved against one tree. */
export interface ResolvedTestTiers {
  testTiers: TestTiers;
  /** Rules-file keys whose globs are always paths (implicit default: whichever of touches, number_changing, test_support exist). */
  alwaysFrom: string[];
  /** Rules-file keys a quarantined test's import graph must not reach (default: number_changing, when it exists). */
  neverQuarantineFrom: string[];
  /** never_quarantine globs plus the files every module#EXPORT entry names. */
  protectedPatterns: string[];
  /** The globs the `alwaysFrom` keys hold (section 4, derived always set). */
  alwaysGlobs: string[];
  /** The globs the `neverQuarantineFrom` keys hold (section 6, import-graph refusal). */
  neverQuarantineGlobs: string[];
}

/** `missing` marks a tree with no rules file or no `test_tiers` section (plan reason `rules-missing`). */
export type Checked = { problems: string[]; resolved?: ResolvedTestTiers; missing?: true };

const KEY = 'test_tiers';

function issueLine(issue: z.core.$ZodIssue): string {
  const path = [KEY, ...issue.path.map(String)].join('.');
  if (issue.code === 'unrecognized_keys') return issue.keys.map((k) => `${path}.${k}: unknown key`).join('\n');
  return `${path}: ${issue.message}`;
}

function resolveKeys(field: string, given: string[] | undefined, defaults: readonly string[], rules: Record<string, unknown>, problems: string[]): string[] {
  if (given === undefined) return defaults.filter((k) => k in rules);
  for (const k of given) if (!(k in rules)) problems.push(`${KEY}.${field}: names ${k}, which is not a key of the rules file`);
  return given;
}

/**
 * The path globs a rules-file key holds, whatever its shape: a glob list
 * (`number_changing: [src/queries/**]`), or entries carrying `paths`
 * (`touches: { ledger: { paths: [...] } }`). Other fields are not paths.
 */
export function keyGlobs(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(keyGlobs);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return 'paths' in record ? keyGlobs(record.paths) : Object.values(record).flatMap(keyGlobs);
  }
  return [];
}

/**
 * Validate a `test_tiers` value against one tree. `rules` is the whole parsed
 * rules file (for `always_from` and `never_quarantine_from` keys).
 */
export function checkTestTiers(value: unknown, tree: Tree, rules: Record<string, unknown>): Checked {
  const parsed = testTiersSchema.safeParse(value);
  if (!parsed.success) return { problems: parsed.error.issues.map(issueLine).join('\n').split('\n') };
  const t = parsed.data;
  const problems: string[] = [];

  for (const name of ['local', 'ci'] as const) {
    if (t.lanes[name].select.includes('fast')) problems.push(`${KEY}.lanes.${name}.select: fast is never selectable; it runs whole on every run`);
  }

  const alwaysFrom = resolveKeys('always_from', t.always_from, ['touches', 'number_changing', 'test_support'], rules, problems);
  const neverQuarantineFrom = resolveKeys('never_quarantine_from', t.never_quarantine_from, ['number_changing'], rules, problems);

  const exists = (pattern: string) => tree.read(pattern) !== undefined || tree.glob(pattern).length > 0;
  for (const [file, entry] of Object.entries(t.selected)) {
    const where = `${KEY}.selected.${file}`;
    const code = tree.read(file);
    if (code === undefined) problems.push(`${where}: no such test file`);
    else {
      const tiers = testFileFacts(code).tierTags.map(tierOfTag);
      if (tiers.length !== 1 || !NON_FAST.some((n) => n === tiers[0])) problems.push(`${where}: must be a test file tagged tier-integration or tier-browser`);
    }
    for (const field of ['spawns', 'paths'] as const) {
      for (const p of entry[field] ?? []) if (!exists(p)) problems.push(`${where}.${field}: ${p} matches no file`);
    }
    if (entry.routes && !t.routes) problems.push(`${where}.routes: needs a test_tiers.routes block`);
  }

  if (t.routes) {
    const from = readExportList(tree, t.routes.from);
    if (!from.ok) problems.push(`${KEY}.routes.from: ${from.error}`);
    const appDir = trimAppDir(t.routes.app_dir);
    const pages = tree.glob(pageGlob(appDir)).map((p) => pageSegments(appDir, p));
    if (pages.length === 0) problems.push(`${KEY}.routes.app_dir: ${appDir} holds no page files`);
    for (const route of t.routes.pages) {
      if (!pages.some((segs) => routeMatches(route, segs))) problems.push(`${KEY}.routes.pages: ${route} is not a page under ${appDir}`);
    }
  }

  const protectedPatterns: string[] = [];
  for (const entry of t.never_quarantine) {
    if (!entry.includes('#')) {
      protectedPatterns.push(entry);
      continue;
    }
    const list = readExportList(tree, entry);
    if (list.ok) protectedPatterns.push(...list.strings);
    else problems.push(`${KEY}.never_quarantine: ${list.error}`);
  }
  // Rule 7: no quarantined test in a protected file.
  const protectedFiles = tree.glob(protectedPatterns).concat(protectedPatterns.filter((p) => tree.read(p) !== undefined));
  problems.push(...protectedUseProblems([...new Set(protectedFiles)].map((file) => ({ file, facts: testFileFacts(tree.read(file) ?? '') })), protectedPatterns));

  const words = t.commands.run_files.split(/\s+/);
  for (const placeholder of ['{files}', '{report}']) {
    if (!words.includes(placeholder)) problems.push(`${KEY}.commands.run_files: must contain ${placeholder} as a whole word`);
  }

  const globsOf = (keys: string[]) => [...new Set(keys.flatMap((k) => keyGlobs(rules[k])))];
  return problems.length
    ? { problems }
    : { problems, resolved: { testTiers: t, alwaysFrom, neverQuarantineFrom, protectedPatterns, alwaysGlobs: globsOf(alwaysFrom), neverQuarantineGlobs: globsOf(neverQuarantineFrom) } };
}

/**
 * Validate a repo's `test_tiers` section. Returns one line per problem, each
 * naming its key; an empty list means valid. `rules` is the parsed rules file.
 */
export function validateTestTiers(value: unknown, options: { repoRoot: string; rules: Record<string, unknown> }): string[] {
  return checkTestTiers(value, workingTree(options.repoRoot), options.rules).problems;
}
