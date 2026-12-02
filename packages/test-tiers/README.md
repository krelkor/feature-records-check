# @krelkor/test-tiers

House test tiers for vitest. Every test file declares one tier, and the repo's `.agents/pipeline.yaml` holds a `test_tiers` section. The package holds the shared rules and code. Each repo supplies only its data: tier tags, signal names and never-quarantine globs.

v0.1 has the loader, the shared schema, and the `check` and `tag --classify` commands. Test selection (`plan`, `run`), `run-files`, `nightly-report` and `init` are not in v0.1.

## Install

Install it as a pnpm git dependency, pinned by tag:

```json
"devDependencies": {
  "@krelkor/test-tiers": "github:krelkor/feature-records-check#test-tiers-v0.1.0&path:/packages/test-tiers"
}
```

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
import { defineConfig } from 'vitest/config';
import { defineTierProjects } from '@krelkor/test-tiers';

export default defineConfig({
  test: {
    maxWorkers: 2, // shared options stay here; each tier project extends them
    ...defineTierProjects({
      root: import.meta.dirname, // required: the config's own directory, never process.cwd()
      include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
      overrides: { integration: { fileParallelism: false } },
      reporters: ['default', './scripts/my-reporter.ts'], // the repo's own list, if any
    }),
  },
});
```

It returns `projects` (one per tier in use, named `tier-fast`, `tier-integration` and `tier-browser`), `tags` (the three tier tags and `quarantine`), `strictTags: true` and `reporters`. Do not keep a separate `reporters` key next to the spread: it would replace the composed list.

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
```

## Development

```bash
pnpm install
pnpm run build     # commit dist/ with the source; CI fails when dist/ is stale
pnpm test          # unit tests and fixture repos (nested vitest runs against the built dist/)
```

Releases are `test-tiers-v*` tags, cut after a merge.
