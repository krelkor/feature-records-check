// The selector (owner-3): diff -> test plan, section 5. One copy; CI and the
// local gate read its output and never plan themselves.
import { readExportList } from './export-literal.js';
import { changedFiles, headOf, isNoBase, repoName } from './git.js';
import { loadTestTiers } from './rules.js';
import { layoutGlob, pageGlob, pageSegments, routeMatches, trimAppDir } from './routes.js';
import type { Checked, ResolvedTestTiers } from './schema.js';
import { GraphError, type Session } from './session.js';
import { type Tier, TIERS, tierOfSource } from './tiers.js';
import { commitTree, pathMatches, type Tree, workingTree } from './tree.js';

export type Lane = 'local' | 'ci';
export type Mode = 'off' | 'shadow' | 'on';
export const LANES: readonly Lane[] = ['local', 'ci'];

export interface Plan {
  repo: string;
  base: string;
  head: string;
  lane: Lane;
  mode: Mode;
  everything: boolean;
  reason: string;
  excluded: string[];
  /** The diff's files (repo-relative); empty when no diff was read (the plan stopped before it). */
  changed: string[];
  full_sweep: boolean;
  routes: string[];
  has_browser: boolean;
  tiers: Record<Tier, 'whole' | 'selected'>;
}

/** Always paths every repo gets (section 1). */
export const GENERIC_ALWAYS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  'vitest.config.*',
  'vite.config.*',
  'vitest.*.config.*',
  'tsconfig*.json',
  '.github/workflows/**',
];

/** A plan is scoped when it is no full sweep and names routes: the one test for the child env and for route-miss scoring. */
export const isScoped = (plan: Pick<Plan, 'full_sweep' | 'routes'>): boolean => !plan.full_sweep && plan.routes.length > 0;

export interface RulesAt {
  /** Base's tree and rules; undefined when there is no base. */
  base?: { tree: Tree; checked: Checked } | { error: string };
  working: { tree: Tree; checked: Checked };
  /** The rules that apply: base's when they validate, else the working tree's. */
  effective?: { tree: Tree; resolved: ResolvedTestTiers; from: 'base' | 'working' };
}

/** Read `test_tiers` from base (section 2: the selector reads base) and from the working tree. */
export function rulesAt(root: string, base: string): RulesAt {
  const wtTree = workingTree(root);
  const working = { tree: wtTree, checked: loadTestTiers(wtTree) };
  let baseView: RulesAt['base'];
  if (!isNoBase(base)) {
    try {
      const tree = commitTree(root, base);
      baseView = { tree, checked: loadTestTiers(tree) };
    } catch {
      baseView = { error: `base ${base} does not resolve to a commit` };
    }
  }
  const effective =
    baseView && 'checked' in baseView && baseView.checked.resolved
      ? { tree: baseView.tree, resolved: baseView.checked.resolved, from: 'base' as const }
      : working.checked.resolved
        ? { tree: working.tree, resolved: working.checked.resolved, from: 'working' as const }
        : undefined;
  return { base: baseView, working, effective };
}

const tierOf = (tree: Tree, file: string): Tier | undefined => tierOfSource(tree.read(file) ?? '');

/** Repo files a pattern names: an exact path, or the files a glob matches. */
export const filesOf = (tree: Tree, pattern: string) => [...new Set([...(tree.read(pattern) !== undefined ? [pattern] : []), ...tree.glob(pattern)])];

const matchesAny = (file: string, patterns: readonly string[]) => patterns.some((p) => pathMatches(file, p));

export interface PlanInput {
  root: string;
  lane: Lane;
  /** The base commit; empty or zeros means no base. */
  base: string;
  /** The open vitest session, or undefined when the config failed to load. */
  session: Session | undefined;
  env?: NodeJS.ProcessEnv;
}

export async function computePlan(input: PlanInput): Promise<Plan> {
  const { root, lane, base, session } = input;
  const env = input.env ?? process.env;
  const rules = rulesAt(root, base);
  const wt = rules.working.tree;
  const t = rules.effective?.resolved.testTiers;
  const mode: Mode = t?.lanes[lane].mode ?? 'off';
  const select = (t?.lanes[lane].select ?? []).filter((x): x is Exclude<Tier, 'fast'> => x !== 'fast');

  const testFiles = session?.testFiles ?? [];
  const browserFiles = testFiles.filter((f) => tierOf(wt, f) === 'browser');
  let changed: string[] = [];
  const base0 = { repo: repoName(root, env), base: isNoBase(base) ? '' : base, head: headOf(root), lane, mode };
  const everything = (reason: string): Plan => ({
    ...base0,
    everything: true,
    reason,
    excluded: [],
    changed,
    full_sweep: true,
    routes: [],
    // Unknown means everything: with no session the browser work runs too.
    has_browser: session ? browserFiles.length > 0 : true,
    tiers: { fast: 'whole', integration: 'whole', browser: 'whole' },
  });

  // Steps 1-4. With no valid rules anywhere there is no mode to read: say why.
  if (!t) return everything((rules.base && 'checked' in rules.base ? rules.base.checked : rules.working.checked).missing ? 'rules-missing' : 'rules-invalid');
  const refused = (t?.refuse_selection_env ?? []).find((name) => !!env[name]);
  if (refused) return everything(`refused-env:${refused}`);
  if (mode === 'off') return everything('mode-off');
  if (isNoBase(base)) return everything('no-base');
  if (!rules.base || 'error' in rules.base) return everything('diff-failed');
  try {
    changed = changedFiles(root, base, lane === 'local');
  } catch {
    return everything('diff-failed');
  }
  if (changed.length === 0) return everything('empty-diff');
  const baseChecked = rules.base.checked;
  if (!baseChecked.resolved) return everything(baseChecked.missing ? 'rules-missing' : 'rules-invalid');
  if (!session) return everything('graph-error');
  const resolved = baseChecked.resolved;
  const bt = resolved.testTiers;
  const baseTree = rules.base.tree;

  try {
    const closure = async (file: string) => new Set([file, ...(await session.deps(file))]);
    const testSet = new Set(testFiles);

    // Step 5: the derived always set, per file.
    const setupClosure = new Set<string>();
    for (const f of session.setupFiles) for (const d of await closure(f)) setupClosure.add(d);
    const always = changed.find(
      (f) =>
        matchesAny(f, GENERIC_ALWAYS) ||
        matchesAny(f, bt.always_paths) ||
        (matchesAny(f, resolved.alwaysGlobs) && !testSet.has(f)) ||
        setupClosure.has(f),
    );
    if (always !== undefined) return everything(`always-path:${always}`);

    // Step 6: routes (next-app).
    let fullSweep = false;
    let pagesHit = false;
    const routes: string[] = [];
    if (bt.routes) {
      const appDir = trimAppDir(bt.routes.app_dir);
      const pages = wt.glob(pageGlob(appDir));
      const pageClosures = new Map<string, Set<string>>();
      for (const p of pages) pageClosures.set(p, await closure(p));
      const inAnyPage = (f: string) => [...pageClosures.values()].some((c) => c.has(f));
      const layoutClosure = new Set<string>();
      for (const l of wt.glob(layoutGlob(appDir))) for (const d of await closure(l)) layoutClosure.add(d);
      const pageFor = (route: string) => pages.filter((p) => routeMatches(route, pageSegments(appDir, p)));
      const audited = readExportList(baseTree, bt.routes.from);
      // An unreadable route list cannot scope: sweep everything.
      if (!audited.ok) fullSweep = true;
      const extraPages = bt.routes.pages.flatMap(pageFor);
      for (const f of changed) {
        if (matchesAny(f, bt.routes.full_sweep_paths) || layoutClosure.has(f) || (f.startsWith(`${appDir}/`) && !testSet.has(f) && !inAnyPage(f))) fullSweep = true;
        if (extraPages.some((p) => pageClosures.get(p)?.has(f))) pagesHit = true;
      }
      if (!fullSweep && audited.ok) {
        for (const route of audited.strings) {
          if (pageFor(route).some((p) => changed.some((f) => pageClosures.get(p)?.has(f)))) routes.push(route);
        }
      }
    }
    const routeHit = fullSweep || pagesHit || routes.length > 0;

    // Every file runs except the active `selected` entries of a selected tier that the diff does not reach.
    const changedSet = new Set(changed);
    const touches = (files: Iterable<string>) => [...files].some((f) => changedSet.has(f));
    const excluded: string[] = [];
    for (const [file, entry] of Object.entries(bt.selected)) {
      if (entry.inactive || !testSet.has(file)) continue;
      const tier = tierOf(wt, file);
      if (!tier || tier === 'fast' || !select.includes(tier)) continue;
      let hit = touches(await closure(file));
      for (const spawn of entry.spawns ?? []) {
        if (hit) break;
        for (const f of filesOf(wt, spawn)) if (!hit && touches(await closure(f))) hit = true;
      }
      if (!hit && entry.paths) hit = changed.some((f) => matchesAny(f, entry.paths!));
      if (!hit && entry.routes) hit = routeHit;
      if (!hit) excluded.push(file);
    }
    excluded.sort();
    const tiers = Object.fromEntries(TIERS.map((tier) => [tier, tier !== 'fast' && select.includes(tier) ? 'selected' : 'whole'])) as Plan['tiers'];
    return {
      ...base0,
      everything: false,
      reason: 'selected',
      excluded,
      changed,
      full_sweep: fullSweep,
      routes: fullSweep ? [] : routes,
      has_browser: browserFiles.some((f) => !excluded.includes(f)),
      tiers,
    };
  } catch (err) {
    if (err instanceof GraphError) return everything('graph-error');
    throw err;
  }
}

/** `--format github`: the step outputs. Routes never go through a step output. */
export const githubOutputs = (plan: Plan): string => `has_browser=${plan.has_browser}\neverything=${plan.everything}\nfull_sweep=${plan.full_sweep}\n`;

/** Read and check a plan file written by `plan --out`. */
export function parsePlan(text: string, where: string): Plan {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${where}: not valid JSON`);
  }
  const p = value as Partial<Plan>;
  const ok =
    !!p &&
    typeof p === 'object' &&
    typeof p.base === 'string' &&
    LANES.includes(p.lane as Lane) &&
    ['off', 'shadow', 'on'].includes(p.mode as string) &&
    typeof p.everything === 'boolean' &&
    typeof p.reason === 'string' &&
    Array.isArray(p.excluded) &&
    typeof p.full_sweep === 'boolean' &&
    Array.isArray(p.routes);
  if (!ok) throw new Error(`${where}: not a test-tiers plan`);
  // Plans written before `changed` existed have none.
  return { ...p, changed: Array.isArray(p.changed) ? p.changed : [] } as Plan;
}
