# @krelkor/test-tiers

House test tiers for vitest. Every test file declares one tier, and the repo's `.agents/pipeline.yaml` holds a `test_tiers` section. The package holds the shared rules and code. Each repo supplies only its data: tier tags, signal names and never-quarantine globs.

v0.1 has the loader, the shared schema, and the `check` and `tag --classify` commands. v0.2 adds test selection (`plan`), the blocking test run (`run`), `run-files` and `nightly-report`. v0.3 adds `init`, the scaffold for a new or adopting repo. v0.3.1 adds the loader's `exclude`, so test discovery skips what the repo's vitest `exclude` skips. v0.3.2 adds the tier sequencer, so tier projects run their files in vitest's usual order rather than grouped by tier. v0.3.3 keeps vitest out of the package root, so a CommonJS script run by tsx can require the package for `validateTestTiers` again: the tier sequencer loads `vitest/node` only when vitest shards, and vitest's default `exclude` loads on first use. v0.4.0 puts time, tier and quarantine protection in the normalized report, the changed files in the plan, a results file (`run --results-out`) on every run, and `deps --json`; the CI steps upload the plan and results as a per-attempt artifact.

## Install

Install it as a pnpm git dependency, pinned by tag, then run `pnpm exec test-tiers init` (see [`init`](#init)):

```json
"devDependencies": {
  "@krelkor/test-tiers": "github:krelkor/feature-records-check#test-tiers-v0.4.0&path:/packages/test-tiers"
},
"scripts": {
  "test": "test-tiers run --lane local"
}
```

From v0.2 the repo's `test` script is `test-tiers run --lane local`, so every caller that says `pnpm test` (rules-file gate rows, `commands.test`, docs, workers) is a blocking run: it gets the quarantine filter, the quarantine refusals against base's rules, and the lane's mode. `pnpm exec vitest run` stays available as a diagnostic and is never a gate. A repo bumps the tag in `package.json` and `pnpm-lock.yaml` in one change; the lockfile is an always path, so that change runs everything.

`vitest` is a peer dependency (`>=4.1.0 <5`, because test tags need 4.1). Node 22.17 or later. The package ships compiled `dist/`, because Node does not run TypeScript under `node_modules`.

## Tiers

| Tier | Tag line | Meaning |
|---|---|---|
| fast | `// @module-tag tier-fast` | in-process; always runs whole |
| integration | `// @module-tag tier-integration` | spawns processes, git, a CLI or a lint engine |
| browser | `// @module-tag tier-browser` | drives a browser |

Every test file carries exactly one tier tag. A repo may leave a tier unused. Quarantine is a test-level tag: `it('…', { tags: ['quarantine'] }, …)`.

## The loader

Call it from the config vitest loads: `vitest.config.*`, or `vite.config.*` when the repo has no vitest config.

```ts
import { configDefaults, defineConfig } from 'vitest/config';
import { defineTierProjects } from '@krelkor/test-tiers';

export default defineConfig({
  test: {
    maxWorkers: 2, // shared options stay here; each tier project extends them
    ...defineTierProjects({
      root: import.meta.dirname, // required: the config's own directory, never process.cwd()
      include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
      exclude: [...configDefaults.exclude, 'stryker-tmp/**'], // optional; default configDefaults.exclude
      overrides: { integration: { fileParallelism: false } },
      reporters: ['default', './scripts/my-reporter.ts'], // the repo's own list, if any
    }),
  },
});
```

It returns `projects` (one per tier in use, named `tier-fast`, `tier-integration` and `tier-browser`), `tags` (the three tier tags and `quarantine`), `strictTags: true`, `sequence` and `reporters`. Do not keep a separate `reporters` or `sequence` key next to the spread: it would replace the composed value.

**Exclude.** `exclude` takes vitest's `exclude` globs (a string or a list, relative to `root`); the default is vitest's `configDefaults.exclude`. Test discovery drops a matching file before any check, so it is neither validated nor a member of a tier project; the `never_quarantine` checks skip it too. Pass the repo's exclude here, not in a separate `test.exclude` next to the spread, which the loader never sees: a stray copy of the suite (a killed mutation run's, say) would then fail config load or join the tiers. `node_modules` and `.git` are never searched. The commands that list files without loading the config (`tag --classify`, and the rules checks in `check` and `plan`) use the default.

**Sequence.** The returned `sequence.sequencer` is the tier sequencer. Vitest's own sequencer sorts files by project name first, which with tier projects would run every `tier-browser` file first and every `tier-integration` file last. The tier sequencer keeps vitest's order without that step: `sequence.groupOrder`, then isolated projects, then files with no cached result, failed files and the longest files (or, with no cached durations, the largest), across all tiers. So turning tiers on does not change which files run together. Pass the repo's own sequence options as `sequence` in the call: they are kept over the loader's default, and when they set `sequencer` or `shuffle` the tier sequencer is not installed, so the repo's choice wins. With the tier sequencer installed, the command-line `--sequence.shuffle` shuffles tests within each file but not the file order; set `shuffle` in the call to shuffle files.

At every config load, in every vitest run, it fails with one line per problem when:
- `<root>/.agents/pipeline.yaml` is missing, or it has no `test_tiers` section, or the section is invalid. The checks never switch off;
- a test file matched by `include` has no tier tag, more than one, or an unknown `tier-*` tag;
- a `tier-fast` file shows a non-fast signal: a `node:child_process` import, `new ESLint(`, a Playwright or Chromium import, or one of the repo's `signals` names;
- a quarantined test sits in a file that `never_quarantine` protects, a file carries `@module-tag quarantine`, or the repo has more than 5 quarantined tests.

**Reporters.** When `TEST_TIERS_JSON_OUT` is set, the loader appends `['json', { outputFile }]` to the repo's reporters, or to vitest's default list when the repo names none. A JSON report therefore never replaces a repo reporter, and a reporter that sets `process.exitCode = 1` still fails the run. Never pass `--reporter` on the command line for this: vitest's CLI reporters replace the configured list.

## `test_tiers` (the rules-file section)

```yaml
test_tiers:
  version: 1
  lanes:                                   # off | shadow | on; select never holds fast
    local: { mode: off }
    ci:    { mode: off }
  # always_from: [touches]                 # default: whichever of touches, number_changing, test_support exist
  always_paths: []
  refuse_selection_env: []
  # never_quarantine_from: [number_changing]   # default, when the key exists
  never_quarantine: ["tests/guards/**", "scripts/pins.ts#PINNED_TESTS"]   # globs, or module#EXPORT
  signals: { integration: [runCli], browser: [] }
  selected: {}                             # <test file>: { spawns, paths, routes: scoped|any, inactive }
  # routes: { kind: next-app, from: <file>#<EXPORT>, app_dir: src/app, pages: [], full_sweep_paths: [] }
  # commands: { install: ..., run_files: ... }   # defaults in the schema
```

A repo's own rules-file validator adds `test_tiers` to its allowed keys and delegates:

```ts
import { validateTestTiers } from '@krelkor/test-tiers';
const problems = validateTestTiers(rules.test_tiers, { repoRoot, rules }); // string[], one line per key
```

The validation rules:
1. `version` is 1.
2. A lane's `select` never holds `fast`.
3. Every `selected` key is an existing test file tagged `tier-integration` or `tier-browser`.
4. Every `spawns` and `paths` entry exists, or is a glob that matches a file.
5. Every key that `always_from` and `never_quarantine_from` name exists in the rules file.
6. `routes.from` and each `module#EXPORT` entry is an exported literal: a string array, or an array of objects with a `file` string, read statically. `routes: scoped|any` needs a `routes` block, and each `routes.pages` entry is a page under `app_dir`.
7. No quarantined test sits in a file that `never_quarantine` matches.
8. `inactive` is a non-empty reason.
9. `commands.run_files` contains `{files}` and `{report}`, each as a whole word.
10. Unknown keys are errors.

## Commands

```text
test-tiers check [--base <ref>]
    Validates test_tiers, loads the repo's vitest config (running the config-load checks), and runs the same
    per-file checks over the test files that config resolves, so it also catches a config that skips the loader.
    With --base, also validates <ref>'s test_tiers and applies the quarantine refusals against <ref>'s rules,
    so a change cannot loosen never_quarantine and quarantine a protected test at once. Exit 1, one line per problem.
test-tiers tag --classify [--write] [<glob>...]
    Proposes a tier for every untagged test file from the signals (default glob: vitest's default include).
    Dry run unless --write, which inserts the tag line at the top of each file.
test-tiers plan --base <sha> --lane local|ci [--out <plan.json>] [--format json|github]
    The test plan for base...HEAD (the local lane adds uncommitted and untracked files). --format github
    prints has_browser, everything and full_sweep as step outputs. An empty or all-zeros base plans everything.
test-tiers run --lane local|ci [--plan <plan.json> | --base <sha>] [--json-out <file>] [--results-out <file>] [--] [<vitest args>...]
    One vitest run. With neither --plan nor --base, the base is `git merge-base HEAD origin/HEAD`, else
    origin/main, else none (everything). Exits with vitest's own status. --results-out writes the
    normalized report (below) on every run, whatever the status.
test-tiers deps --json
    Each test file's transitive source imports and spawn targets (below).
test-tiers run-files --report <out.json> -- <file>...
    Runs exactly these files once (--retry=0, quarantined tests held out) and writes their normalized result.
    The culprit finder's default runner.
test-tiers nightly-report --vitest-json <file> [--quarantine-json <file>] --out test-tiers-nightly.json
    Turns vitest's JSON report into the nightly artifact.
test-tiers init [--browser next-app --routes-from <file>#<EXPORT>]
    Scaffolds tiers into the repo at the current directory (below). Refuses, writing nothing, when it would
    overwrite what it finds.
```

### `init`

Run once at the repo root, after installing the package. It computes every edit first. When any edit would overwrite something already there, it prints one line per refusal and writes nothing. Otherwise it writes:

- **The loader**, into the config vitest loads: a `vitest.config.*`, else a `vite.config.*`, in vitest's own lookup order, or a new `vitest.config.ts` when there is none. So it never creates a `vitest.config.ts` beside a `vite.config.*`. It adds `...defineTierProjects({ root, include, exclude, reporters, sequence })` as the last entry of `test`, and moves the config's own `include`, `exclude`, `reporters` and `sequence` (with the comments above them) into the call. init finds test files with the moved `include` and `exclude` when they are literals, and with vitest's defaults (plus a note) when they are not. The other `test` options stay as shared options that each tier project extends. `root` is `import.meta.dirname`, or `__dirname` when the config already uses that. A config with no `test` block gets one, and a config that imports `defineConfig` from `vite` also gets the `vitest/config` types reference.
- **`package.json`**: `scripts.test` becomes `test-tiers run --lane local`, and init prints the old value. When the package is not yet a dependency, it is added as a devDependency pinned to this release's tag.
- **`.agents/pipeline.yaml`**: a `test_tiers` section, appended to the file or written as a new file, with both lanes `off`. `never_quarantine` is seeded with each of `tests/guards/**`, `tests/gates/**` and `**/*.guard.test.*` that holds a test file, and init prints them for review. The section passes the same validation as config load before it is written.
- **CI**: when exactly one workflow step runs the suite (`pnpm test`, or vitest itself), it gets the [CI steps](#ci-steps) around it. The step itself keeps its name, env and timeout, and its trailing arguments are kept, so `pnpm test --maxWorkers=2` becomes `pnpm exec test-tiers run --lane ci --plan … --json-out … --results-out … --maxWorkers=2`. The step's env is also copied to the quarantine step.
- **`.no-mistakes.yaml`**: `commands.test: pnpm test`, when the file exists and has no `commands.test`.

Then it proposes a tier for every test file, as `tag --classify` does, but only as a dry run. Review the proposal and run `pnpm exec test-tiers tag --classify --write`. Until the files are tagged, config load fails on each untagged file.

It refuses when `test_tiers` exists, when the config already calls `defineTierProjects` or sets `test.projects`, `workspace`, `tags` or `strictTags`, when a workflow already runs `test-tiers plan`, when the config is CommonJS, or when it cannot find exactly one `test` object (or one `defineConfig({ … })` to add one to). Edit by hand from [The loader](#the-loader) in those cases. In some cases it changes nothing and prints a note, and you finish that part by hand:
- no workflow step runs the tests, or more than one does;
- the workflow has no `schedule` trigger, so the nightly steps never run;
- a `vitest.*.config.*` spreads the loaded config's `test`, as a Stryker config does. That config then inherits the tier projects, and needs `projects: undefined` in its own `test` block.

`--browser next-app --routes-from <file>#<EXPORT>` adds the `routes` block (`kind: next-app`, `app_dir` = whichever of `src/app` and `app` holds pages). `from` names the exported list of routes the browser tests visit.

### Plans

`test_tiers` is read from the base commit, so a change cannot weaken its own selection. The plan is everything (`everything: true`, `full_sweep: true`) unless every step below passes; `reason` names the step that stopped it:

| reason | when |
|---|---|
| `rules-missing`, `rules-invalid` | base (or, with no valid base rules, the working tree) has no valid `test_tiers` |
| `refused-env:<VAR>` | a `refuse_selection_env` variable is set |
| `mode-off` | the lane's mode is `off` |
| `no-base` | the base is empty or all zeros (scheduled and manual CI runs, or a local run with no origin ref) |
| `diff-failed`, `empty-diff` | `git diff` failed or found nothing |
| `always-path:<file>` | a changed file is a generic always path (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, vitest and vite configs, `tsconfig*.json`, `.github/workflows/**`), matches `always_paths`, is in a `setupFiles`/`globalSetup` closure, or matches an `always_from` key's globs without being a test file |
| `graph-error` | vitest's import graph could not be read |
| `selected` | the plan below |

A selected plan runs every tier not in the lane's `select` whole, and `fast` always whole. In a selected tier every file runs except an active `selected` entry that the change does not reach through its own import graph, a `spawns` closure, a `paths` glob, or (for an entry with `routes:`) a selected route, a `routes.pages` closure or a full sweep. Excluded files are named, so an unknown file still runs.

Routes (`kind: next-app`): a route from `routes.from` is selected when its page's import closure holds a changed file. A change to a `full_sweep_paths` file, a layout closure, or a non-test file under `app_dir` that no page imports is a **full sweep**: every `routes:` entry runs, unscoped. The plan is **scoped** only when it is no full sweep and names routes.

Plan JSON:

```json
{"repo":"app","base":"<sha>","head":"<sha>","lane":"ci","mode":"shadow","everything":false,"reason":"selected",
 "excluded":["tests/slow.test.ts"],"changed":["src/lib/cash.ts"],"full_sweep":false,"routes":["/cashflow"],"has_browser":true,
 "tiers":{"fast":"whole","integration":"whole","browser":"selected"}}
```

`changed` is the diff's files (the list the plan was selected from). It is empty when the plan stopped before reading a diff (`mode-off`, `no-base`, `rules-*`, `refused-env:*`, `diff-failed`); a plan file written before v0.4.0 reads as `changed: []`.

### `run`

- **Mode.** `off` runs everything. `shadow` runs the baseline (everything, routes never scoped) and scores what the plan would have missed. `on` runs the plan: `--exclude` for each excluded file, and `TEST_TIERS_ROUTES` (comma-joined) only for a scoped plan. In every other case `run` deletes `TEST_TIERS_ROUTES` from the child's environment, so an inherited value never scopes a run.
- **Quarantine.** `run` adds `--tags-filter=!quarantine` unless the caller passed a `--tags-filter`. Before running, in every mode, it refuses a quarantined test that base's `never_quarantine` protects (globs and `module#EXPORT`), a sixth quarantined test, and a quarantined test whose file's import graph reaches a `never_quarantine_from` key's globs. A change therefore cannot loosen the protection and quarantine a protected test at once.
- **Results file.** `--results-out <file>` writes the [normalized report](#the-normalized-report), with `files`, after every run that produced vitest's JSON report, whatever the exit status and mode.
- **Reporters and exit status.** `run` never passes `--reporter`; it sets `TEST_TIERS_JSON_OUT` (to `--json-out`, else a temp file) and the loader appends the JSON reporter (vitest's `json` plus each file's own timings) to the repo's list. `run` exits with vitest's status, so a repo reporter that fails the run still fails it. A caller `--reporter` or `--outputFile` is refused. If vitest exits 0 but wrote no JSON report, `run` fails: the config does not spread `defineTierProjects(...)`, or keeps a `reporters` key of its own.
- **Caller arguments** go to vitest after the plan's, with or without a leading `--`. A run with a positional file filter or `-t` is a **filtered run**: it keeps the quarantine filter and the refusals but writes no shadow record.
- **Shadow record.** An unfiltered `shadow` run prints `[tiers-shadow] repo=… lane=… event=… reason=… head=… selected=… failed=… missed=… route_missed=… guard_missed=… unobserved=…`. In the `ci` lane it also writes `reports/test-tiers-shadow.json` with the same fields, `base`, and the files behind each count. `event` is `GITHUB_EVENT_NAME` in the ci lane and `local` otherwise. A **file miss** is a baseline failure in an excluded file. A **route miss** (scoped plans only) is a `routes: scoped` entry that failed on a route outside the plan, or failed without writing its route report. A **guard miss** is a miss on a file `never_quarantine` protects. Files the baseline did not run are `unobserved`, never evidence.
- **Route report.** In `shadow` mode `run` sets `TEST_TIERS_ROUTE_REPORT` to a temp file. A `routes: scoped` test writes there a JSON array of the route ids that failed. A route test treats an absent or empty `TEST_TIERS_ROUTES` as "every route".

### The normalized report

`run-files` and `nightly-report` write the `tests` list and, with `--quarantine-json`, `quarantine`. `run --results-out` writes `tests` and `files`:

```json
{"repo":"app","head":"<sha>","tests":[
  {"file":"tests/a.test.ts","name":"","status":"failed","ms":412.5},
  {"file":"tests/a.test.ts","name":"group adds","status":"skipped","ms":0}],
 "files":[{"file":"tests/a.test.ts","tier":"fast","protected":false,"ms":412.5,"setup_ms":31.2}],
 "quarantine":{"passed":0,"failed":1}}
```

`name` is vitest's full name (describe chain and title). Every file gets one file-level entry (`name: ""`) with the file's own status, so a file that fails at import, at top level or in a hook is `failed` even with no failed test. `status` is `passed`, `failed` or `skipped` (vitest's `pending`, `todo` and `disabled` are `skipped`). `quarantine` holds the counts from `--quarantine-json`; it is left out, with a warning, when that report is missing. `run-files` writes no `quarantine`. `repo` is `GITHUB_REPOSITORY`'s name in CI, else the origin URL's last segment.

Every field added in v0.4.0 is optional to a reader, so a reader of the v0.3 shape (`tests[{file,name,status}]`) is unaffected.

- `ms` is vitest's own `duration` for a test, and for a file-level entry the end of its last test minus the start of its first, so it excludes the file's setup and hooks that run before the first test. Milliseconds to 0.01, never negative.
- `files[]` (`run --results-out` only) has one entry per file vitest ran. `tier` is the file's `tier-*` tag (absent when it has none). `protected` is true when `never_quarantine` names the file, or its import graph reaches a `never_quarantine_from` glob: the test the quarantine refusals use, read from base's rules like they are.
- `setup_ms` is the sum of vitest's own per-file environment, prepare, collect and setup (setup-file import) times, read from vitest's module diagnostics by the loader's JSON reporter. It is absent when vitest reported none of them, and never derived as file time minus test time. It does **not** include hook time: a `beforeAll` is in none of vitest's per-file timings, so a file with a 4 s `beforeAll` has a `setup_ms` of tens of milliseconds, not 4000.

### `deps --json`

`test-tiers deps --json` prints `{"files":[{"file","tier","imports","spawns","complete"}]}`, one entry per test file the vitest config resolves, from the same import graph `plan` and the quarantine refusals walk:

- `imports`: repo files the test reaches (node_modules excluded), sorted: its transitive source imports, plus each `spawns` target and that target's imports.
- `spawns`: the repo files the file's `test_tiers.selected` entry names under `spawns`.
- `complete`: `false` when something the test exercises lies outside the static graph: a `browser` test (its pages are served by a running app), an `integration` test with no declared `spawns` (it runs something the graph cannot name), or a spawn target that is not a JS/TS module. A consumer building a covered-module set treats an incomplete file's `imports` as a lower bound.

### CI steps

`init` writes these around the repo's test step. Every event, after install, replacing the plain test step (off a pull request the base is empty, so the plan is everything):

```yaml
      - name: Test plan
        id: plan
        run: pnpm exec test-tiers plan --lane ci --base "${{ github.event.pull_request.base.sha }}" --out reports/test-tiers-plan.json --format github >> "$GITHUB_OUTPUT"
      - name: Test
        run: pnpm exec test-tiers run --lane ci --plan reports/test-tiers-plan.json --json-out reports/vitest.json --results-out reports/test-results.json
      - name: Upload test results
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: test-results-${{ github.run_attempt }}
          path: |
            reports/test-tiers-plan.json
            reports/test-results.json
          if-no-files-found: ignore
          retention-days: 7
      - name: Upload shadow result
        if: always() && github.event_name == 'pull_request'
        continue-on-error: true
        uses: actions/upload-artifact@v4
        with: { name: test-tiers-shadow, path: reports/test-tiers-shadow.json, if-no-files-found: ignore }
```

Nightly only:

```yaml
      - name: Quarantined tests (non-blocking)
        if: always() && github.event_name == 'schedule'
        continue-on-error: true
        env: { TEST_TIERS_JSON_OUT: reports/quarantine.json }
        run: pnpm exec vitest run --tags-filter=quarantine --retry=2
      - name: Nightly report
        if: always() && github.event_name == 'schedule'
        run: pnpm exec test-tiers nightly-report --vitest-json reports/vitest.json --quarantine-json reports/quarantine.json --out reports/test-tiers-nightly.json
      - name: Upload nightly report
        if: always() && github.event_name == 'schedule'
        uses: actions/upload-artifact@v4
        with: { name: test-tiers-nightly, path: reports/test-tiers-nightly.json }
```

The results artifact is named per attempt (`github.run_attempt`), so a re-run does not collide with the first attempt's. A repo that wants more files in it (a coverage summary, a collector's input) adds them to `path`.

No step passes `TEST_TIERS_ROUTES`, `--tags-filter='!quarantine'`, `--reporter` or `--outputFile`: `run` owns them.

## Development

```bash
pnpm install
pnpm run build     # commit dist/ with the source; CI fails when dist/ is stale
pnpm test          # unit tests and fixture repos (nested vitest runs against the built dist/)
```

Releases are `test-tiers-v*` tags, cut after a merge.
