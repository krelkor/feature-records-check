// defineTierProjects: the loader a repo's vitest config calls. It reads the rules
// file from the config's own directory, runs the per-file checks, and returns one
// vitest project per tier plus the tags, the reporters and the tier sequencer.
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTestFiles } from './file-checks.js';
import { loadTestTiers } from './rules.js';
import { TierSequencer } from './sequencer.js';
import { QUARANTINE_TAG, TIERS, tierTag } from './tiers.js';
import { workingTree } from './tree.js';
/** The repo's sequence options over the tier sequencer, which a repo's own sequencer or shuffle replaces. */
function composeSequence(repo) {
    if (repo?.sequencer || repo?.shuffle)
        return repo;
    return { sequencer: TierSequencer, ...repo };
}
/** The env variable `test-tiers run` sets to get vitest's JSON report without a CLI reporter. */
export const JSON_OUT_ENV = 'TEST_TIERS_JSON_OUT';
/** The reporter file that writes vitest's JSON report with each file's own timings added (json-reporter.ts). */
const JSON_REPORTER = fileURLToPath(new URL('./json-reporter.js', import.meta.url));
/** Escape glob syntax so a file path such as `src/app/(app)/[id]/x.test.ts` matches only itself. */
export const literalGlob = (file) => file.replace(/[()[\]{}*?!+@]/g, '\\$&');
/**
 * The repo's reporters plus the JSON reporter (vitest's `json` with per-file timings) when TEST_TIERS_JSON_OUT is
 * set, so a JSON report never replaces a repo reporter (pi3-3). With no repo list
 * and no JSON request it returns undefined and vitest keeps its own default.
 */
export function composeReporters(repo, env = process.env) {
    const out = env[JSON_OUT_ENV];
    if (!out)
        return repo;
    const base = repo === undefined ? ['default', ...(env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : [])] : Array.isArray(repo) ? repo : [repo];
    return [...base, [JSON_REPORTER, { outputFile: resolve(out) }]];
}
export function defineTierProjects(options) {
    if (typeof options?.root !== 'string' || !isAbsolute(options.root)) {
        throw new Error('test-tiers: defineTierProjects needs `root`, the config\'s own directory as an absolute path (pass import.meta.dirname)');
    }
    const tree = workingTree(options.root, options.exclude);
    const rules = loadTestTiers(tree);
    const problems = [...rules.problems];
    let byTier = { fast: [], integration: [], browser: [] };
    if (rules.resolved) {
        const include = typeof options.include === 'string' ? [options.include] : [...options.include];
        const check = checkTestFiles(tree, tree.glob(include), rules.resolved);
        problems.push(...check.problems);
        byTier = check.byTier;
    }
    if (problems.length) {
        throw new Error(`test-tiers: ${problems.length} problem(s) at config load (${options.root}):\n${[...new Set(problems)].map((p) => `  ${p}`).join('\n')}`);
    }
    const projects = TIERS.filter((tier) => byTier[tier].length > 0).map((tier) => ({
        extends: true,
        test: { ...options.overrides?.[tier], name: tierTag(tier), include: byTier[tier].map(literalGlob) },
    }));
    const tags = [
        ...TIERS.map((tier) => ({ name: tierTag(tier), description: `test-tiers: ${tier} tier` })),
        { name: QUARANTINE_TAG, description: 'test-tiers: a flaky test held out of blocking runs' },
    ];
    const reporters = composeReporters(options.reporters);
    return { projects, tags, strictTags: true, sequence: composeSequence(options.sequence), ...(reporters === undefined ? {} : { reporters }) };
}
