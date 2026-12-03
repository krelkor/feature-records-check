#!/usr/bin/env node
// The `test-tiers` command: `check`, `tag --classify` (v0.1), and `plan`, `run`,
// `run-files`, `nightly-report` (v0.2, in commands.ts).
import { writeFileSync } from 'node:fs';
import { nightlyReportCommand, planCommand, runCommand, runFilesCommand } from './commands.js';
import { checkTestFiles } from './file-checks.js';
import { refusalsAgainst } from './quarantine.js';
import { loadTestTiers } from './rules.js';
import { openSession } from './session.js';
import { classify, signalsFor, testFileFacts, tierTag } from './tiers.js';
import { commitTree, workingTree } from './tree.js';
const USAGE = `usage:
  test-tiers check [--base <ref>]          validate test_tiers (from <ref> when given, else the working tree),
                                           the per-file checks (by loading the vitest config), and the
                                           quarantine refusals (against <ref>'s rules when given)
  test-tiers tag --classify [--write] [<glob>...]
                                           propose a tier for every untagged test file from the signals;
                                           dry run unless --write. Default glob: vitest's default include
  test-tiers plan --base <sha> --lane local|ci [--out <plan.json>] [--format json|github]
                                           the test plan for the diff base...HEAD; an empty base plans everything
  test-tiers run --lane local|ci [--plan <plan.json> | --base <sha>] [--json-out <file>] [--] [<vitest args>...]
                                           one vitest run under the lane's mode; with neither --plan nor --base
                                           the base is the merge-base with origin's default branch; exits with
                                           vitest's status
  test-tiers run-files --report <out.json> -- <file>...
                                           run exactly these files once and write the normalized result
  test-tiers nightly-report --vitest-json <file> [--quarantine-json <file>] --out <file>
                                           turn vitest's JSON report into test-tiers-nightly.json`;
/** vitest's default `include` (4.1.x `defaultInclude`). */
const DEFAULT_INCLUDE = ['**/*.{test,spec}.?(c|m)[jt]s?(x)'];
function fail(lines) {
    for (const line of lines)
        console.error(line);
    return 1;
}
async function check(args) {
    let base;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--base' && args[i + 1])
            base = args[++i];
        else
            return fail([`test-tiers check: unknown argument ${args[i]}`, USAGE]);
    }
    const root = process.cwd();
    const tree = workingTree(root);
    const problems = [];
    const head = loadTestTiers(tree);
    problems.push(...head.problems);
    // Loading the repo's vitest config runs the config-load checks.
    let session;
    try {
        session = await openSession(root);
    }
    catch (err) {
        problems.push(`vitest config failed to load: ${err.message}`);
    }
    try {
        const files = session?.testFiles;
        // The same per-file checks over the files the config resolves, so a config that
        // does not call defineTierProjects cannot pass `check`.
        if (head.resolved && files)
            problems.push(...checkTestFiles(tree, files, head.resolved).problems);
        if (base !== undefined) {
            let baseTree;
            try {
                baseTree = commitTree(root, base);
            }
            catch {
                return fail([...problems, `test-tiers check: --base ${base} does not resolve to a commit`]);
            }
            const baseRules = loadTestTiers(baseTree);
            problems.push(...baseRules.problems);
            if (baseRules.resolved && session) {
                // A PR cannot loosen the protection and quarantine a protected test in the same change.
                const entries = session.testFiles.map((file) => ({ file, facts: testFileFacts(tree.read(file) ?? '') }));
                problems.push(...(await refusalsAgainst(entries, baseRules.resolved, session.deps)).map((p) => `${p} (against ${base}'s test_tiers)`));
            }
        }
        const unique = [...new Set(problems)];
        if (unique.length)
            return fail(unique);
        console.log(`test-tiers check: ok (${files?.length ?? 0} test files${base ? `, refusals against ${base}` : ''})`);
        return 0;
    }
    finally {
        await session?.close();
    }
}
function tag(args) {
    let classifyFlag = false;
    let write = false;
    const globs = [];
    for (const a of args) {
        if (a === '--classify')
            classifyFlag = true;
        else if (a === '--write')
            write = true;
        else if (a.startsWith('-'))
            return fail([`test-tiers tag: unknown argument ${a}`, USAGE]);
        else
            globs.push(a);
    }
    if (!classifyFlag)
        return fail(['test-tiers tag: --classify is required', USAGE]);
    const root = process.cwd();
    const tree = workingTree(root);
    // Repo signals from the rules file when it is readable; the defaults otherwise.
    const rules = loadTestTiers(tree);
    const signals = signalsFor(rules.resolved?.testTiers.signals);
    const files = tree.glob(globs.length ? globs : DEFAULT_INCLUDE);
    let untagged = 0;
    for (const file of files) {
        const code = tree.read(file) ?? '';
        if (testFileFacts(code).tierTags.length > 0)
            continue;
        untagged++;
        const { tier, because } = classify(code, signals);
        console.log(`${tierTag(tier)}\t${file}${because ? `\t(${because})` : ''}`);
        if (write) {
            const shebang = code.startsWith('#!') ? code.slice(0, code.indexOf('\n') + 1) : '';
            writeFileSync(`${root}/${file}`, `${shebang}// @module-tag ${tierTag(tier)}\n${code.slice(shebang.length)}`);
        }
    }
    console.error(`test-tiers tag: ${untagged} untagged of ${files.length} test files${write ? ', tagged' : ' (dry run; --write to apply)'}`);
    return 0;
}
async function main(argv) {
    const [command, ...rest] = argv;
    if (command === 'check')
        return check(rest);
    if (command === 'tag')
        return tag(rest);
    if (command === 'plan')
        return planCommand(rest);
    if (command === 'run')
        return runCommand(rest);
    if (command === 'run-files')
        return runFilesCommand(rest);
    if (command === 'nightly-report')
        return nightlyReportCommand(rest);
    if (command === '--help' || command === '-h' || command === 'help') {
        console.log(USAGE);
        return 0;
    }
    return fail([command ? `test-tiers: unknown command ${command}` : 'test-tiers: no command', USAGE]);
}
process.exitCode = await main(process.argv.slice(2));
