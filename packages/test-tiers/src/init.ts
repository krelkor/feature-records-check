// `test-tiers init` (owner-7): the tier scaffold of a repo. It writes the loader
// into the config vitest loads, the `test` script, the devDependency, the
// `test_tiers` section, the CI steps and `commands.test`. Every edit is computed
// first; when any would overwrite what it finds, init refuses and writes nothing.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMap, isScalar, isSeq, parse, parseDocument, Scalar, stringify, type YAMLMap } from 'yaml';
import { parseLiteral } from './export-literal.js';
import { pageGlob } from './routes.js';
import { checkTestTiers } from './schema.js';
import { lineIndent, maskSource, matchingClose, objectEntries, reindent } from './source-text.js';
import { proposeTags } from './tag.js';
import { DEFAULT_INCLUDE, RULES_FILE } from './tiers.js';
import { workingTree } from './tree.js';

export const TEST_SCRIPT = 'test-tiers run --lane local';
/** Where guard tests live by house convention; each glob that matches a test file seeds `never_quarantine`. */
const GUARD_GLOBS = ['tests/guards/**', 'tests/gates/**', '**/*.guard.test.*'];
/** vitest 4.1.x `configFiles`: the configs vitest looks for, in its order. */
const CONFIG_FILES = ['vitest.config', 'vite.config'].flatMap((name) => ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'].map((ext) => name + ext));
/** Test keys the loader returns; init never overwrites a repo's own. */
const LOADER_KEYS = ['projects', 'workspace', 'tags', 'strictTags'];
// The config's own `test` keys init moves into the call, so the spread does not replace them.
const MOVED_KEYS = ['include', 'exclude', 'reporters', 'sequence'];
/** A CI step that runs the suite: `pnpm test` (or npm/yarn) or vitest itself, with any trailing arguments. */
const TEST_RUN = /^(?:(?:pnpm|npm|yarn)(?:\s+run)?\s+test|(?:pnpm\s+(?:exec\s+)?|npx\s+)?vitest(?:\s+run)?)(?=\s|$)(.*)$/;

/** This package's name and the devDependency spec that pins its current release tag. */
function self(): { name: string; version: string; spec: string } {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    name: string;
    version: string;
    repository: { url: string; directory: string };
  };
  const repo = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(pkg.repository.url)![1];
  return { name: pkg.name, version: pkg.version, spec: `github:${repo}#test-tiers-v${pkg.version}&path:/${pkg.repository.directory}` };
}

interface Scaffold {
  writes: Map<string, string>;
  refusals: string[];
  done: string[];
  notes: string[];
}

// ---------------------------------------------------------------- the vitest config

interface ConfigResult {
  text: string;
  /** Test globs read from the moved `include` literal, or undefined when it is not a literal. */
  include?: string[];
  /** Exclude globs read from the moved `exclude` literal, or undefined when there is none or it is not a literal. */
  exclude?: string[];
  moved: string[];
}

const fail = (message: string): { refusal: string } => ({ refusal: message });

/** Add `...defineTierProjects({...})` to the config source, moving its `include`, `exclude`, `reporters` and `sequence` into the call. */
export function addLoader(src: string, file: string, packageName: string): ConfigResult | { refusal: string } {
  let masked = maskSource(src);
  if (/(?<![\w$])defineTierProjects\b/.test(masked)) return fail(`${file}: already calls defineTierProjects`);
  const quote = /^import\b[^'"]*(['"])/m.exec(masked)?.[1] ?? "'";
  const root = /(?<![\w$.])__dirname\b/.test(masked) && !/\bimport\.meta\.dirname\b/.test(masked) ? '__dirname' : 'import.meta.dirname';
  const keys = [...masked.matchAll(/(?<![\w$.])test\s*:/g)];
  if (keys.length > 1) return fail(`${file}: ${keys.length} \`test:\` keys; add the loader by hand (README, "The loader")`);

  const testObject = (m: string): [number, number] | undefined => {
    const key = /(?<![\w$.])test\s*:\s*/.exec(m);
    if (!key || m[key.index + key[0].length] !== '{') return undefined;
    const open = key.index + key[0].length;
    return [open, matchingClose(m, open)];
  };

  let text = src;
  const moved: { key: string; text: string }[] = [];
  let include: string[] | undefined = DEFAULT_INCLUDE;
  let exclude: string[] | undefined;
  if (keys.length === 1) {
    const braces = testObject(masked);
    if (!braces || braces[1] < 0) return fail(`${file}: \`test\` is not an object literal; add the loader by hand (README, "The loader")`);
    const entries = objectEntries(masked, ...braces);
    const clash = entries.find((e) => e.key && LOADER_KEYS.includes(e.key));
    if (clash) return fail(`${file}: test.${clash.key} is already set; init will not overwrite it`);
    const removals: [number, number][] = [];
    for (const e of entries.filter((x) => x.key && MOVED_KEYS.includes(x.key))) {
      const keyPos = e.start + masked.slice(e.start).search(/\S/);
      // A comment that ends the previous entry's line stays there; the comments above this key move with it.
      const nl = src.indexOf('\n', e.start);
      const from = nl >= 0 && nl < keyPos ? nl : e.start;
      moved.push({ key: e.key!, text: src.slice(from, e.end).replace(/^\n/, '').trimEnd() });
      removals.push([from, src[e.end] === ',' ? e.end + 1 : e.end]);
      if (e.key === 'include' || e.key === 'exclude') {
        const colon = masked.indexOf(':', keyPos);
        const value = colon >= 0 && colon < e.end ? parseLiteral(src.slice(colon + 1, e.end)) : undefined;
        const globs = typeof value === 'string' ? [value] : Array.isArray(value) && value.every((v) => typeof v === 'string') ? (value as string[]) : undefined;
        if (e.key === 'include') include = globs;
        else exclude = globs;
      }
    }
    for (const [from, to] of removals.sort((a, b) => b[0] - a[0])) text = text.slice(0, from) + text.slice(to);
    masked = maskSource(text);
    const [open, close] = testObject(masked)!;
    text = appendEntry(text, masked, open, close, (indent) => spreadCall(indent, root, quote, moved));
  } else {
    const containers = [...masked.matchAll(/\bdefineConfig\s*\(\s*\{/g), ...masked.matchAll(/\bexport\s+default\s*\{/g)];
    if (containers.length !== 1) return fail(`${file}: no test block and no single \`defineConfig({ … })\` object to add one to; add the loader by hand (README, "The loader")`);
    const open = containers[0]!.index + containers[0]![0].length - 1;
    text = appendEntry(text, masked, open, matchingClose(masked, open), (indent) => `test: {\n${indent}  ${spreadCall(`${indent}  `, root, quote, [])},\n${indent}}`);
    if (/from\s*['"]vite['"]/.test(text) && !/<reference\s+types=["']vitest/.test(text)) text = `/// <reference types="vitest/config" />\n${text}`;
  }
  text = addImport(text, quote, packageName);
  return { text, include, exclude, moved: moved.map((m) => m.key) };
}

function spreadCall(indent: string, root: string, quote: string, moved: { key: string; text: string }[]): string {
  const inner = `${indent}  `;
  const props = [`${inner}root: ${root}, // the config's own directory, never process.cwd()`];
  if (!moved.some((m) => m.key === 'include')) props.push(`${inner}include: [${DEFAULT_INCLUDE.map((g) => quote + g + quote).join(', ')}],`);
  for (const m of moved) props.push(`${reindent(m.text, inner)},`);
  return `...defineTierProjects({\n${props.join('\n')}\n${indent}})`;
}

/** Append an entry as the last one of the object literal at `open`..`close`. */
function appendEntry(src: string, masked: string, open: number, close: number, entry: (indent: string) => string): string {
  const entries = objectEntries(masked, open, close);
  const outer = lineIndent(src, open);
  let indent = `${outer}  `;
  if (entries.length) {
    const keyPos = entries[0]!.start + masked.slice(entries[0]!.start).search(/\S/);
    const lineStart = src.lastIndexOf('\n', keyPos - 1) + 1;
    if (src.slice(lineStart, keyPos).trim() === '') indent = src.slice(lineStart, keyPos);
  }
  const body = `\n${indent}${entry(indent)},`;
  let last = close - 1;
  while (last > open && /\s/.test(masked[last]!)) last--;
  const lineEnd = src.indexOf('\n', last + 1);
  const closeOnOwnLine = lineEnd >= 0 && lineEnd < close;
  const comma = last === open || masked[last] === ',' ? '' : ',';
  if (closeOnOwnLine) return src.slice(0, last + 1) + comma + src.slice(last + 1, lineEnd) + body + src.slice(lineEnd);
  return `${src.slice(0, last + 1)}${comma}${body}\n${outer}${src.slice(close)}`;
}

function addImport(src: string, quote: string, packageName: string): string {
  const masked = maskSource(src);
  const imports = [...masked.matchAll(/^import\b/gm)];
  const line = (semi: string) => `import { defineTierProjects } from ${quote}${packageName}${quote}${semi}`;
  if (imports.length === 0) {
    // After leading comments, so a `/// <reference>` directive stays first.
    const first = masked.search(/\S/);
    const at = first < 0 ? src.length : src.lastIndexOf('\n', first) + 1;
    return `${src.slice(0, at)}${line(';')}\n${src.slice(at)}`;
  }
  const start = imports.at(-1)!.index;
  const open = start + masked.slice(start).search(/['"`]/);
  let end = masked.indexOf(masked[open]!, open + 1) + 1;
  const semi = masked[end] === ';' ? ';' : '';
  if (semi) end++;
  return `${src.slice(0, end)}\n${line(semi)}${src.slice(end)}`;
}

const NEW_CONFIG = (packageName: string) => `import { defineConfig } from 'vitest/config';
import { defineTierProjects } from '${packageName}';

export default defineConfig({
  test: {
    // Shared test options go here; each tier project extends them.
    ...defineTierProjects({
      root: import.meta.dirname, // the config's own directory, never process.cwd()
      include: [${DEFAULT_INCLUDE.map((g) => `'${g}'`).join(', ')}],
    }),
  },
});
`;

/** The globs init finds test files with: the loader's `include`, and its `exclude` (undefined: the Tree's default). */
interface Discovery {
  include: readonly string[];
  exclude?: readonly string[];
}

function scaffoldConfig(root: string, packageName: string, s: Scaffold): Discovery | undefined {
  const found = CONFIG_FILES.find((f) => existsSync(join(root, f)));
  if (!found) {
    s.writes.set('vitest.config.ts', NEW_CONFIG(packageName));
    s.done.push('vitest.config.ts: created with defineTierProjects (no vitest or vite config found)');
    return { include: DEFAULT_INCLUDE };
  }
  if (/\.c[jt]s$/.test(found)) {
    s.refusals.push(`${found}: a CommonJS config; add the loader by hand (README, "The loader")`);
    return undefined;
  }
  const result = addLoader(readFileSync(join(root, found), 'utf8'), found, packageName);
  if ('refusal' in result) {
    s.refusals.push(result.refusal);
    return undefined;
  }
  s.writes.set(found, result.text);
  s.done.push(`${found} (the config vitest loads): defineTierProjects added${result.moved.length ? `; moved ${result.moved.join(' and ')} into it` : ''}`);
  if (!result.include) s.notes.push(`${found}: test.include is not a literal, so init looked for test files with vitest's default include`);
  if (result.moved.includes('exclude') && !result.exclude) s.notes.push(`${found}: test.exclude is not a literal, so init looked for test files with vitest's default exclude`);

  // A config that spreads this one's test (Stryker's, say) would inherit the tier projects.
  const stem = found.replace(/\.[^.]+$/, '');
  for (const other of readdirSync(root).filter((f) => /^vitest\..+\.config\.[cm]?[jt]s$/.test(f)).sort()) {
    const text = readFileSync(join(root, other), 'utf8');
    const masked = maskSource(text);
    const imports = new RegExp(`from\\s*['"]\\./${stem.replace('.', '\\.')}(?:\\.[cm]?[jt]s)?['"]`).test(text);
    if (imports && /\.\.\.\s*[\w$]+\.test\b/.test(masked) && !/\bprojects\s*:/.test(masked)) {
      s.notes.push(`${other} spreads ${found}'s test, so it now inherits the tier projects: add \`projects: undefined\` to its test block (it keeps its own include); init does not edit it`);
    }
  }
  return { include: result.include ?? DEFAULT_INCLUDE, exclude: result.exclude };
}

// ---------------------------------------------------------------- package.json

function scaffoldPackage(root: string, me: ReturnType<typeof self>, s: Scaffold): void {
  const path = join(root, 'package.json');
  if (!existsSync(path)) {
    s.refusals.push('package.json: not found; run init at the repo root');
    return;
  }
  const text = readFileSync(path, 'utf8');
  let pkg: Record<string, Record<string, string> | undefined>;
  try {
    pkg = JSON.parse(text) as typeof pkg;
  } catch (err) {
    s.refusals.push(`package.json: not valid JSON: ${(err as Error).message}`);
    return;
  }
  const changes: string[] = [];
  const scripts = (pkg.scripts ??= {});
  if (scripts.test !== TEST_SCRIPT) {
    changes.push(`scripts.test was ${scripts.test === undefined ? 'unset' : `\`${scripts.test}\``}, now \`${TEST_SCRIPT}\``);
    scripts.test = TEST_SCRIPT;
  }
  const installed = pkg.dependencies?.[me.name] ?? pkg.devDependencies?.[me.name];
  if (installed === undefined) {
    (pkg.devDependencies ??= {})[me.name] = me.spec;
    changes.push(`devDependencies ${me.name}: ${me.spec}`);
  } else if (!installed.includes(`test-tiers-v${me.version}`)) {
    s.notes.push(`package.json: kept ${me.name} at ${installed}; this init is v${me.version}`);
  }
  if (pkg.dependencies?.vitest === undefined && pkg.devDependencies?.vitest === undefined) {
    s.notes.push('package.json: vitest is not a dependency; add vitest >=4.1.0 <5 (the package\'s peer)');
  }
  if (!changes.length) return;
  const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? '  ';
  s.writes.set('package.json', JSON.stringify(pkg, null, indent) + (text.endsWith('\n') ? '\n' : ''));
  s.done.push(`package.json: ${changes.join('; ')}`);
}

// ---------------------------------------------------------------- test_tiers

function scaffoldRules(root: string, { include, exclude }: Discovery, browser: { from: string } | undefined, s: Scaffold): void {
  const path = join(root, RULES_FILE);
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  let rules: Record<string, unknown> = {};
  if (existing !== undefined) {
    try {
      rules = (parse(existing) ?? {}) as Record<string, unknown>;
    } catch (err) {
      s.refusals.push(`${RULES_FILE}: not valid YAML: ${(err as Error).message.split('\n')[0]}`);
      return;
    }
    if (typeof rules !== 'object' || Array.isArray(rules)) {
      s.refusals.push(`${RULES_FILE}: not a YAML mapping`);
      return;
    }
    if ('test_tiers' in rules) {
      s.refusals.push(`${RULES_FILE}: test_tiers is already set; init will not overwrite it`);
      return;
    }
  }

  const tree = workingTree(root, exclude);
  const testFiles = new Set(tree.glob(include));
  const seeds = GUARD_GLOBS.map((glob) => ({ glob, files: tree.glob(glob).filter((f) => testFiles.has(f)).length })).filter((x) => x.files > 0);
  const lines = [
    'test_tiers:',
    '  version: 1',
    '  lanes: # off runs everything; a lane moves to shadow, then on, only by its promotion criteria',
    '    local: { mode: off }',
    '    ci: { mode: off }',
  ];
  if (seeds.length) lines.push('  never_quarantine: # seeded by test-tiers init from the guard tests it found; review', ...seeds.map((x) => `    - ${JSON.stringify(x.glob)}`));
  else lines.push('  never_quarantine: []');
  let appDir: string | undefined;
  if (browser) {
    appDir = ['src/app', 'app'].find((d) => tree.glob(pageGlob(d)).length > 0);
    if (!appDir) {
      s.refusals.push('--browser next-app: no page files under src/app or app');
      return;
    }
    lines.push('  routes:', '    kind: next-app', `    from: ${JSON.stringify(browser.from)}`, `    app_dir: ${appDir}`);
  }
  const section = `${lines.join('\n')}\n`;

  // The section init writes must pass the same validation as config load.
  const problems = checkTestTiers((parse(section) as { test_tiers: unknown }).test_tiers, tree, rules).problems;
  if (problems.length) {
    s.refusals.push(...problems.map((p) => `${RULES_FILE}: ${p}`));
    return;
  }
  s.writes.set(RULES_FILE, existing === undefined ? section : `${existing}${existing === '' || existing.endsWith('\n') ? '' : '\n'}${section}`);
  const seeded = seeds.length ? `never_quarantine seeded for review: ${seeds.map((x) => `${x.glob} (${x.files} test file${x.files === 1 ? '' : 's'})`).join(', ')}` : 'no guard tests found for never_quarantine';
  s.done.push(`${RULES_FILE}: test_tiers ${existing === undefined ? 'written (new file)' : 'appended'}, both lanes off; ${seeded}${appDir ? `; routes from ${browser!.from}, app_dir ${appDir}` : ''}`);
}

// ---------------------------------------------------------------- CI steps

/** A YAML scalar for `value`: plain when that reads back the same, quoted otherwise. */
const yamlValue = (value: unknown) => stringify(value, { lineWidth: 0 }).trimEnd();

/** Section 8's steps around the suite step: the plan before it, the shadow upload and nightly steps after. */
function ciSteps(dash: string, env: Record<string, unknown>): { before: string; after: string } {
  const key = ' '.repeat(dash.length);
  const step = (lines: string[]) => lines.map((l, i) => (i === 0 ? dash : key) + l).join('\n') + '\n';
  const quarantineEnv = { ...env, TEST_TIERS_JSON_OUT: 'reports/quarantine.json' };
  const nightly = "if: always() && github.event_name == 'schedule'";
  return {
    before: step([
      'name: Test plan',
      'id: plan',
      '# Off a pull request the base is empty: the plan is everything (reason no-base).',
      'run: pnpm exec test-tiers plan --lane ci --base "${{ github.event.pull_request.base.sha }}" --out reports/test-tiers-plan.json --format github >> "$GITHUB_OUTPUT"',
    ]),
    after: [
      step([
        'name: Upload test results',
        'if: always()',
        'uses: actions/upload-artifact@v4',
        'with:',
        '  name: test-results-${{ github.run_attempt }}',
        '  path: |',
        '    reports/test-tiers-plan.json',
        '    reports/test-results.json',
        '  if-no-files-found: ignore',
        '  retention-days: 7',
      ]),
      step([
        'name: Upload shadow result',
        "if: always() && github.event_name == 'pull_request'",
        'continue-on-error: true',
        'uses: actions/upload-artifact@v4',
        'with: { name: test-tiers-shadow, path: reports/test-tiers-shadow.json, if-no-files-found: ignore }',
      ]),
      step([
        'name: Quarantined tests (non-blocking)',
        nightly,
        'continue-on-error: true',
        'env:',
        ...Object.entries(quarantineEnv).map(([k, v]) => `  ${k}: ${yamlValue(v)}`),
        'run: pnpm exec vitest run --tags-filter=quarantine --retry=2',
      ]),
      step([
        'name: Nightly report',
        nightly,
        'run: pnpm exec test-tiers nightly-report --vitest-json reports/vitest.json --quarantine-json reports/quarantine.json --out reports/test-tiers-nightly.json',
      ]),
      step([
        'name: Upload nightly report',
        nightly,
        'uses: actions/upload-artifact@v4',
        'with: { name: test-tiers-nightly, path: reports/test-tiers-nightly.json }',
      ]),
    ].join(''),
  };
}

interface SuiteStep {
  file: string;
  text: string;
  step: YAMLMap;
  run: Scalar;
  tail: string;
}

function scaffoldCi(root: string, s: Scaffold): void {
  const dir = join(root, '.github', 'workflows');
  const by = 'add the CI steps from the README ("CI steps") by hand';
  if (!existsSync(dir)) {
    s.notes.push(`.github/workflows: not found; ${by}`);
    return;
  }
  const hits: SuiteStep[] = [];
  const schedules = new Map<string, boolean>();
  for (const name of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const file = `.github/workflows/${name}`;
    const text = readFileSync(join(dir, name), 'utf8');
    if (/\btest-tiers\s+plan\b/.test(text)) {
      s.refusals.push(`${file}: already runs test-tiers plan; init will not add the CI steps twice`);
      continue;
    }
    const doc = parseDocument(text);
    if (doc.errors.length) continue;
    const on = (doc.toJS() as { on?: unknown } | null)?.on;
    schedules.set(file, !!on && typeof on === 'object' && !Array.isArray(on) && 'schedule' in on);
    const jobs = doc.get('jobs');
    if (!isMap(jobs)) continue;
    for (const job of jobs.items) {
      const steps = isMap(job.value) ? job.value.get('steps') : undefined;
      if (!isSeq(steps)) continue;
      for (const step of steps.items) {
        if (!isMap(step)) continue;
        const run = step.get('run', true);
        if (!isScalar(run) || typeof run.value !== 'string') continue;
        const m = TEST_RUN.exec(run.value.trim());
        if (m) hits.push({ file, text, step, run, tail: m[1]! });
      }
    }
  }
  if (hits.length !== 1) {
    const found = hits.map((h) => `${h.file} (\`${String(h.run.value).trim()}\`)`).join(', ');
    s.notes.push(hits.length ? `${hits.length} workflow steps run the tests: ${found}; ${by}` : `no workflow step runs the tests (\`pnpm test\`); ${by}`);
    return;
  }
  const { file, text, step, run, tail } = hits[0]!;
  const [start, end] = step.range!;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const dash = text.slice(lineStart, start);
  if (!/^[ \t]*-[ \t]+$/.test(dash) || ![Scalar.PLAIN, Scalar.QUOTE_DOUBLE, Scalar.QUOTE_SINGLE].includes(run.type as string)) {
    s.notes.push(`${file}: the test step's layout is not one init edits; ${by}`);
    return;
  }
  // The plan step goes above the suite step's own leading comments.
  let before = lineStart;
  for (;;) {
    const prev = text.lastIndexOf('\n', before - 2) + 1;
    if (before === 0 || !/^[ \t]*#/.test(text.slice(prev, before))) break;
    before = prev;
  }
  const after = text[end - 1] === '\n' ? end : text.indexOf('\n', end) < 0 ? text.length : text.indexOf('\n', end) + 1;
  const env = ((step.toJSON() as { env?: Record<string, unknown> }).env ?? {}) as Record<string, unknown>;
  const steps = ciSteps(dash, env);
  const command = `pnpm exec test-tiers run --lane ci --plan reports/test-tiers-plan.json --json-out reports/vitest.json --results-out reports/test-results.json${tail}`;
  const [runStart, runEnd] = run.range!;
  const out =
    text.slice(0, before) +
    steps.before +
    text.slice(before, runStart) +
    yamlValue(command) +
    text.slice(runEnd, after) +
    (after === text.length && !text.endsWith('\n') ? '\n' : '') +
    steps.after +
    text.slice(after);
  if (parseDocument(out).errors.length) {
    s.refusals.push(`${file}: init's CI edit does not parse; ${by}`);
    return;
  }
  s.writes.set(file, out);
  s.done.push(`${file}: the test plan step before \`${String(run.value).trim()}\`, which now runs \`test-tiers run --lane ci\`; the shadow upload and nightly steps after it`);
  if (!schedules.get(file)) s.notes.push(`${file}: no schedule trigger, so the nightly steps never run; add \`on: schedule: [{ cron: ... }]\``);
}

// ---------------------------------------------------------------- .no-mistakes.yaml

function scaffoldNoMistakes(root: string, s: Scaffold): void {
  const file = '.no-mistakes.yaml';
  const path = join(root, file);
  if (!existsSync(path)) {
    s.notes.push(`${file}: not found; when the repo adopts no-mistakes, set commands.test: pnpm test`);
    return;
  }
  const text = readFileSync(path, 'utf8');
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) {
    s.notes.push(`${file}: not a YAML mapping; set commands.test: pnpm test by hand`);
    return;
  }
  const commands = doc.get('commands', true);
  if (commands === undefined) {
    s.writes.set(file, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}commands:\n  test: pnpm test\n`);
  } else if (isMap(commands) && !commands.flow && commands.items.length > 0) {
    if (commands.has('test')) {
      if (commands.get('test') !== 'pnpm test') s.notes.push(`${file}: kept commands.test \`${String(commands.get('test'))}\`; the house gate is \`pnpm test\``);
      return;
    }
    const firstKey = commands.items[0]!.key as Scalar;
    const lineStart = text.lastIndexOf('\n', firstKey.range![0] - 1) + 1;
    const indent = text.slice(lineStart, firstKey.range![0]);
    s.writes.set(file, `${text.slice(0, lineStart)}${indent}test: pnpm test\n${text.slice(lineStart)}`);
  } else {
    s.notes.push(`${file}: commands is not a block mapping; set commands.test: pnpm test by hand`);
    return;
  }
  s.done.push(`${file}: commands.test: pnpm test`);
}

// ---------------------------------------------------------------- the command

export function initCommand(args: string[]): number {
  let browser: string | undefined;
  let routesFrom: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--browser' && args[i + 1]) browser = args[++i];
    else if (args[i] === '--routes-from' && args[i + 1]) routesFrom = args[++i];
    else {
      console.error(`test-tiers init: unknown argument ${args[i]}`);
      return 1;
    }
  }
  if (browser !== undefined && browser !== 'next-app') {
    console.error(`test-tiers init: --browser next-app is the one browser kind, not ${browser}`);
    return 1;
  }
  if ((browser === undefined) !== (routesFrom === undefined)) {
    console.error('test-tiers init: --browser next-app needs --routes-from <file>#<EXPORT>, the exported list of routes the browser tests visit');
    return 1;
  }

  const root = process.cwd();
  const me = self();
  const s: Scaffold = { writes: new Map(), refusals: [], done: [], notes: [] };
  scaffoldPackage(root, me, s);
  const discovery = scaffoldConfig(root, me.name, s) ?? { include: DEFAULT_INCLUDE };
  scaffoldRules(root, discovery, routesFrom === undefined ? undefined : { from: routesFrom }, s);
  scaffoldCi(root, s);
  scaffoldNoMistakes(root, s);

  if (s.refusals.length) {
    for (const r of s.refusals) console.error(`test-tiers init: ${r}`);
    console.error('test-tiers init: refused; nothing written');
    return 1;
  }
  for (const [file, content] of s.writes) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  for (const line of s.done) console.log(`test-tiers init: ${line}`);
  for (const line of s.notes) console.log(`test-tiers init: note: ${line}`);
  console.log('test-tiers init: proposed tiers (dry run; review, then run `pnpm exec test-tiers tag --classify --write`):');
  const { untagged, files } = proposeTags(root, discovery.include, false, discovery.exclude);
  console.log(`test-tiers init: ${untagged} untagged of ${files} test files`);
  return 0;
}
