// The v0.2 commands: `plan`, `run` (owner-3a: the blocking test run), `run-files`
// and `nightly-report`. `run` owns the vitest child: its argv, its env, and its
// exit status, which is the run's pass or fail (owner-4a).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { JSON_OUT_ENV, literalGlob } from './define.js';
import { headOf, repoName, resolveLocalBase } from './git.js';
import { computePlan, filesOf, githubOutputs, isScoped, type Lane, LANES, parsePlan, type Plan, rulesAt } from './plan.js';
import { isProtected, refusalsAgainst } from './quarantine.js';
import { type FileEntry, fileEntries, type NightlyReport, normalize, readVitestJson, testCounts } from './report.js';
import { loadTestTiers } from './rules.js';
import type { ResolvedTestTiers } from './schema.js';
import { openSession, type Session } from './session.js';
import { parseRouteReport, ROUTE_REPORT_ENV, ROUTES_ENV, scoreShadow, shadowLine } from './shadow.js';
import { QUARANTINE_TAG, testFileFacts, tierOfSource } from './tiers.js';
import { type Tree, workingTree } from './tree.js';

export const SHADOW_FILE = 'reports/test-tiers-shadow.json';

const fail = (lines: string[]): number => {
  for (const line of lines) console.error(line);
  return 1;
};

/** Own flags (`--x v` or `--x=v`) up to a `--`; everything else is returned in order as `rest`. */
function parseFlags(args: string[], own: readonly string[]): { flags: Map<string, string>; rest: string[]; error?: string } {
  const flags = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') {
      rest.push(...args.slice(i + 1));
      break;
    }
    const eq = a.indexOf('=');
    const name = eq > 0 ? a.slice(0, eq) : a;
    if (!own.includes(name)) {
      rest.push(a);
      continue;
    }
    if (eq > 0) flags.set(name, a.slice(eq + 1));
    else if (i + 1 < args.length) flags.set(name, args[++i]!);
    else return { flags, rest, error: `${name} needs a value` };
  }
  return { flags, rest };
}

const laneOf = (value: string | undefined): Lane | undefined => LANES.find((l) => l === value);

async function withSession<T>(root: string, use: (session: Session | undefined, error?: string) => Promise<T>): Promise<T> {
  let session: Session | undefined;
  let error: string | undefined;
  try {
    session = await openSession(root);
  } catch (err) {
    error = (err as Error).message;
  }
  try {
    return await use(session, error);
  } finally {
    await session?.close();
  }
}

// ---------------------------------------------------------------- plan

export async function planCommand(args: string[]): Promise<number> {
  const { flags, rest, error } = parseFlags(args, ['--base', '--lane', '--out', '--format']);
  if (error) return fail([`test-tiers plan: ${error}`]);
  if (rest.length) return fail([`test-tiers plan: unknown argument ${rest[0]}`]);
  const lane = laneOf(flags.get('--lane'));
  if (!lane) return fail(['test-tiers plan: --lane local|ci is required']);
  if (!flags.has('--base')) return fail(['test-tiers plan: --base <sha> is required (an empty value plans everything)']);
  const format = flags.get('--format') ?? 'json';
  if (format !== 'json' && format !== 'github') return fail([`test-tiers plan: --format json|github, not ${format}`]);
  const root = process.cwd();
  const plan = await withSession(root, (session) => computePlan({ root, lane, base: flags.get('--base')!, session }));
  const out = flags.get('--out');
  const json = `${JSON.stringify(plan, null, 2)}\n`;
  if (out) {
    mkdirSync(dirname(resolve(root, out)), { recursive: true });
    writeFileSync(resolve(root, out), json);
  }
  if (format === 'github') process.stdout.write(githubOutputs(plan));
  else if (!out) process.stdout.write(json);
  console.error(`test-tiers plan: ${plan.reason}; excluded ${plan.excluded.length}; full_sweep ${plan.full_sweep}; routes [${plan.routes.join(', ')}]`);
  return 0;
}

// ---------------------------------------------------------------- the vitest child

/** vitest's own binary, resolved from this package's `vitest` peer. Never the repo's `test` script. */
function vitestBin(): string {
  const pkg = createRequire(import.meta.url).resolve('vitest/package.json');
  return join(dirname(pkg), 'vitest.mjs');
}

function runVitest(root: string, argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [vitestBin(), ...argv], { cwd: root, env, stdio: 'inherit' });
    child.on('error', (err) => {
      console.error(`test-tiers: could not start vitest: ${err.message}`);
      done(1);
    });
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}

/** The child's env: no inherited routes, report paths, or JSON target unless `run` sets them. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env[ROUTES_ENV];
  delete env[ROUTE_REPORT_ENV];
  delete env[JSON_OUT_ENV];
  return { ...env, ...extra };
}

interface CallerArgs {
  filtered: boolean;
  tagsFilter: boolean;
  refused?: string;
}

/** Read the caller's vitest arguments with vitest's own CLI parser. */
async function readCallerArgs(args: string[]): Promise<CallerArgs> {
  const { parseCLI } = await import('vitest/node');
  let parsed: ReturnType<typeof parseCLI>;
  try {
    parsed = parseCLI(['vitest', 'run', ...args]);
  } catch {
    // vitest will report the bad argument itself; an unreadable run is never a baseline.
    return { filtered: true, tagsFilter: false };
  }
  const o = parsed.options as Record<string, unknown>;
  const refused = o.reporter !== undefined || o.reporters !== undefined || o.outputFile !== undefined
    ? 'test-tiers run: --reporter and --outputFile replace the repo\'s reporters; use --json-out <file> for the JSON report'
    : undefined;
  return { filtered: parsed.filter.length > 0 || o.testNamePattern !== undefined, tagsFilter: o.tagsFilter !== undefined, refused };
}

// ---------------------------------------------------------------- run

type FileFact = Pick<FileEntry, 'tier' | 'protected'>;

const protectionRules = (resolved: ResolvedTestTiers | undefined) => ({ protectedPatterns: resolved?.protectedPatterns ?? [], neverQuarantineGlobs: resolved?.neverQuarantineGlobs ?? [] });

type ProtectionRules = ReturnType<typeof protectionRules>;
const noGraph = async () => new Set<string>();

/** One file's tier and protection. A file whose import graph cannot be read is protected by its `never_quarantine` match alone, with a warning. */
async function factOf(file: string, tree: Tree, rules: ProtectionRules, deps: Session['deps']): Promise<FileFact> {
  let isProt: boolean;
  try {
    isProt = await isProtected(file, rules, deps);
  } catch (err) {
    console.error(`test-tiers run: ${(err as Error).message}; ${file} is protected by never_quarantine only`);
    isProt = await isProtected(file, rules, noGraph);
  }
  return { tier: tierOfSource(tree.read(file) ?? ''), protected: isProt };
}

/** Every test file's fact, read while the vitest session is open. */
async function fileFacts(session: Session | undefined, tree: Tree, resolved: ResolvedTestTiers | undefined): Promise<Map<string, FileFact>> {
  const rules = protectionRules(resolved);
  const out = new Map<string, FileFact>();
  for (const file of session?.testFiles ?? []) out.set(file, await factOf(file, tree, rules, session!.deps));
  return out;
}

/** `--results-out`: the normalized report of this run, written whatever vitest's status. */
async function writeResults(root: string, out: string, json: ReturnType<typeof readVitestJson>, facts: Map<string, FileFact>, tree: Tree, resolved: ResolvedTestTiers | undefined): Promise<void> {
  // A file the session did not list (no session): the `never_quarantine` match only, since no import graph is open.
  const rules = protectionRules(resolved);
  for (const { name } of json.testResults ?? []) {
    const file = normalize({ testResults: [{ name }] }, root)[0]!.file;
    if (!facts.has(file)) facts.set(file, await factOf(file, tree, rules, noGraph));
  }
  const report: NightlyReport = { repo: repoName(root), head: headOf(root), tests: normalize(json, root), files: fileEntries(json, root, (file) => facts.get(file)!) };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
}

export async function runCommand(args: string[]): Promise<number> {
  const { flags, rest, error } = parseFlags(args, ['--lane', '--plan', '--base', '--json-out', '--results-out']);
  if (error) return fail([`test-tiers run: ${error}`]);
  const lane = laneOf(flags.get('--lane'));
  if (!lane) return fail(['test-tiers run: --lane local|ci is required']);
  if (flags.has('--plan') && flags.has('--base')) return fail(['test-tiers run: give --plan or --base, not both']);
  const caller = await readCallerArgs(rest);
  if (caller.refused) return fail([caller.refused]);
  const root = process.cwd();

  let given: Plan | undefined;
  if (flags.has('--plan')) {
    const path = resolve(root, flags.get('--plan')!);
    if (!existsSync(path)) return fail([`test-tiers run: ${path}: not found`]);
    try {
      given = parsePlan(readFileSync(path, 'utf8'), path);
    } catch (err) {
      return fail([`test-tiers run: ${(err as Error).message}`]);
    }
    if (given.lane !== lane) return fail([`test-tiers run: ${path} is a ${given.lane} plan, not ${lane}`]);
  }

  const prepared = await withSession(root, async (session, sessionError) => {
    let plan: Plan;
    if (given) plan = given;
    else {
      const base = flags.has('--base') ? flags.get('--base')! : resolveLocalBase(root);
      plan = await computePlan({ root, lane, base, session });
    }

    // Quarantine refusals against base's test_tiers, in every mode (section 3).
    const rules = rulesAt(root, plan.base);
    const problems: string[] = [];
    if (session && rules.effective) {
      const wt = rules.working.tree;
      const entries = session.testFiles.map((file) => ({ file, facts: testFileFacts(wt.read(file) ?? '') }));
      const { resolved, from } = rules.effective;
      const against = from === 'base' ? ` (against ${plan.base}'s test_tiers)` : '';
      problems.push(...(await refusalsAgainst(entries, resolved, session.deps)).map((p) => p + against));
    }
    if (sessionError) console.error(`test-tiers run: vitest config did not load in-process (${sessionError.split('\n')[0]}); running everything`);
    const facts = flags.has('--results-out') ? await fileFacts(session, rules.working.tree, rules.effective?.resolved) : new Map<string, FileFact>();
    return { plan, problems, testFiles: session?.testFiles ?? [], rules, facts };
  });
  if (prepared.problems.length) return fail(prepared.problems);
  const { plan, testFiles, rules, facts } = prepared;

  const scratch = mkdtempSync(join(tmpdir(), 'test-tiers-run-'));
  try {
    const jsonOut = flags.has('--json-out') ? resolve(root, flags.get('--json-out')!) : join(scratch, 'vitest.json');
    mkdirSync(dirname(jsonOut), { recursive: true });
    rmSync(jsonOut, { force: true });
    const routeReport = join(scratch, 'routes.json');
    const extra: Record<string, string> = { [JSON_OUT_ENV]: jsonOut };
    if (plan.mode === 'on' && isScoped(plan)) extra[ROUTES_ENV] = plan.routes.join(',');
    if (plan.mode === 'shadow') extra[ROUTE_REPORT_ENV] = routeReport;
    const argv = [
      'run',
      ...(plan.mode === 'on' ? plan.excluded.flatMap((f) => ['--exclude', literalGlob(f)]) : []),
      ...(caller.tagsFilter ? [] : [`--tags-filter=!${QUARANTINE_TAG}`]),
      ...rest,
    ];
    const status = await runVitest(root, argv, childEnv(extra));

    if (!existsSync(jsonOut)) {
      if (status === 0) {
        return fail([`test-tiers run: vitest exited 0 but wrote no JSON report to ${jsonOut}; the vitest config must spread defineTierProjects(...) and keep no reporters key of its own`]);
      }
      return status;
    }
    if (flags.has('--results-out')) await writeResults(root, resolve(root, flags.get('--results-out')!), readVitestJson(jsonOut), facts, rules.working.tree, rules.effective?.resolved);
    if (plan.mode === 'shadow' && !caller.filtered) {
      const effective = rules.effective;
      const record = scoreShadow({
        plan,
        event: lane === 'ci' ? (process.env.GITHUB_EVENT_NAME ?? 'ci') : 'local',
        entries: normalize(readVitestJson(jsonOut), root),
        testFiles,
        rules: { selected: effective?.resolved.testTiers.selected ?? {} },
        protectedPatterns: effective?.resolved.protectedPatterns ?? [],
        routeReport: parseRouteReport(existsSync(routeReport) ? readFileSync(routeReport, 'utf8') : undefined),
      });
      console.log(shadowLine(record));
      if (lane === 'ci') {
        mkdirSync(join(root, dirname(SHADOW_FILE)), { recursive: true });
        writeFileSync(join(root, SHADOW_FILE), `${JSON.stringify(record, null, 2)}\n`);
      }
    }
    return status;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- deps

const MODULE_FILE = /\.[cm]?[jt]sx?$/;

export interface DepsEntry {
  file: string;
  tier?: string;
  /** Repo files the test reaches: its transitive source imports, plus each spawn target and its imports. Sorted. */
  imports: string[];
  /** Repo files the `selected` entry's `spawns` name (exact paths or glob matches). Sorted. */
  spawns: string[];
  /** False when something the test exercises lies outside this static graph (see the README). */
  complete: boolean;
}

/** `deps --json`: each test file's reach, for a consumer's covered-module set. */
export async function depsCommand(args: string[]): Promise<number> {
  if (args.length !== 1 || args[0] !== '--json') return fail(['test-tiers deps: --json is required (and takes no other argument)']);
  const root = process.cwd();
  const tree = workingTree(root);
  const selected = loadTestTiers(tree).resolved?.testTiers.selected ?? {};
  let session: Session;
  try {
    session = await openSession(root);
  } catch (err) {
    return fail([`test-tiers deps: vitest config failed to load: ${(err as Error).message}`]);
  }
  try {
    const files: DepsEntry[] = [];
    for (const file of session.testFiles) {
      const tier = tierOfSource(tree.read(file) ?? '');
      const globs = selected[file]?.spawns ?? [];
      const targets = [...new Set(globs.flatMap((g) => filesOf(tree, g)))].sort();
      const reach = new Set(await session.deps(file));
      for (const target of targets) for (const f of [target, ...(MODULE_FILE.test(target) ? await session.deps(target) : [])]) reach.add(f);
      reach.delete(file);
      // Outside the static graph: a browser test's pages (served by a running app), an integration test with no
      // declared `spawns` (it runs something this graph cannot name), and a spawn target that is not a JS/TS module.
      const complete = tier !== 'browser' && !(tier === 'integration' && targets.length === 0) && targets.every((t) => MODULE_FILE.test(t));
      files.push({ file, ...(tier ? { tier } : {}), imports: [...reach].sort(), spawns: targets, complete });
    }
    process.stdout.write(`${JSON.stringify({ files }, null, 2)}\n`);
    return 0;
  } catch (err) {
    return fail([`test-tiers deps: ${(err as Error).message}`]);
  } finally {
    await session.close();
  }
}

// ---------------------------------------------------------------- run-files

export async function runFilesCommand(args: string[]): Promise<number> {
  const { flags, rest, error } = parseFlags(args, ['--report']);
  if (error) return fail([`test-tiers run-files: ${error}`]);
  const report = flags.get('--report');
  if (!report) return fail(['test-tiers run-files: --report <out.json> is required']);
  if (rest.length === 0) return fail(['test-tiers run-files: name the files after --']);
  const root = process.cwd();
  const files = rest.map((f) => resolve(root, f));
  const scratch = mkdtempSync(join(tmpdir(), 'test-tiers-files-'));
  try {
    const jsonOut = join(scratch, 'vitest.json');
    // Exactly these files, once; quarantined tests are held out as in the nightly suite step.
    const status = await runVitest(root, ['run', '--retry=0', `--tags-filter=!${QUARANTINE_TAG}`, '--', ...files], childEnv({ [JSON_OUT_ENV]: jsonOut }));
    let entries;
    try {
      entries = normalize(readVitestJson(jsonOut), root);
    } catch (err) {
      return fail([`test-tiers run-files: ${(err as Error).message}; no report written`]);
    }
    const wanted = new Set(rest.map((f) => normalize({ testResults: [{ name: resolve(root, f) }] }, root)[0]!.file));
    const out: NightlyReport = { repo: repoName(root), head: headOf(root), tests: entries.filter((e) => wanted.has(e.file)) };
    mkdirSync(dirname(resolve(root, report)), { recursive: true });
    writeFileSync(resolve(root, report), `${JSON.stringify(out, null, 2)}\n`);
    return status;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- nightly-report

export function nightlyReportCommand(args: string[]): number {
  const { flags, rest, error } = parseFlags(args, ['--vitest-json', '--quarantine-json', '--out']);
  if (error) return fail([`test-tiers nightly-report: ${error}`]);
  if (rest.length) return fail([`test-tiers nightly-report: unknown argument ${rest[0]}`]);
  const vitestJson = flags.get('--vitest-json');
  const out = flags.get('--out');
  if (!vitestJson || !out) return fail(['test-tiers nightly-report: --vitest-json <file> and --out <file> are required']);
  const root = process.cwd();
  let tests;
  try {
    tests = normalize(readVitestJson(resolve(root, vitestJson)), root);
  } catch (err) {
    return fail([`test-tiers nightly-report: ${(err as Error).message}`]);
  }
  const report: NightlyReport = { repo: repoName(root), head: headOf(root), tests };
  const q = flags.get('--quarantine-json');
  if (q !== undefined) {
    // The quarantine step is non-blocking: its missing report never costs the nightly report.
    try {
      report.quarantine = testCounts(normalize(readVitestJson(resolve(root, q)), root));
    } catch (err) {
      console.error(`test-tiers nightly-report: ${(err as Error).message}; quarantine counts left out`);
    }
  }
  mkdirSync(dirname(resolve(root, out)), { recursive: true });
  writeFileSync(resolve(root, out), `${JSON.stringify(report, null, 2)}\n`);
  return 0;
}
