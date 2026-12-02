#!/usr/bin/env node
// The `test-tiers` command. v0.1 carries `check` and `tag --classify`.
import { relative, sep } from 'node:path';
import { writeFileSync } from 'node:fs';
import { checkTestFiles } from './file-checks.js';
import { quarantineProblems } from './quarantine.js';
import { loadTestTiers } from './rules.js';
import { classify, signalsFor, testFileFacts, tierTag } from './tiers.js';
import { commitTree, workingTree } from './tree.js';
const USAGE = `usage:
  test-tiers check [--base <ref>]          validate test_tiers (from <ref> when given, else the working tree),
                                           the per-file checks (by loading the vitest config), and the
                                           quarantine refusals (against <ref>'s rules when given)
  test-tiers tag --classify [--write] [<glob>...]
                                           propose a tier for every untagged test file from the signals;
                                           dry run unless --write. Default glob: vitest's default include`;
/** vitest's default `include` (4.1.x `defaultInclude`). */
const DEFAULT_INCLUDE = ['**/*.{test,spec}.?(c|m)[jt]s?(x)'];
function fail(lines) {
    for (const line of lines)
        console.error(line);
    return 1;
}
/** The test files the repo's vitest config resolves, loading it (and so running the config-load checks). */
async function configTestFiles(root) {
    const { createVitest } = await import('vitest/node');
    let vitest;
    try {
        vitest = await createVitest('test', { root, run: true, watch: false }, {}, {});
        const specs = await vitest.globTestSpecifications();
        const files = [...new Set(specs.map((s) => relative(root, s.moduleId).split(sep).join('/')))].sort();
        return { files, problems: [] };
    }
    catch (err) {
        return { problems: [`vitest config failed to load: ${err.message}`] };
    }
    finally {
        await vitest?.close();
    }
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
    const loaded = await configTestFiles(root);
    problems.push(...loaded.problems);
    // The same per-file checks over the files the config resolves, so a config that
    // does not call defineTierProjects cannot pass `check`.
    if (head.resolved && loaded.files)
        problems.push(...checkTestFiles(tree, loaded.files, head.resolved).problems);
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
        if (baseRules.resolved && loaded.files) {
            // A PR cannot loosen the protection and quarantine a protected test in the same change.
            const entries = loaded.files.map((file) => ({ file, facts: testFileFacts(tree.read(file) ?? '') }));
            problems.push(...quarantineProblems(entries, baseRules.resolved.protectedPatterns).map((p) => `${p} (against ${base}'s test_tiers)`));
        }
    }
    const unique = [...new Set(problems)];
    if (unique.length)
        return fail(unique);
    console.log(`test-tiers check: ok (${loaded.files?.length ?? 0} test files${base ? `, refusals against ${base}` : ''})`);
    return 0;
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
    if (command === '--help' || command === '-h' || command === 'help') {
        console.log(USAGE);
        return 0;
    }
    return fail([command ? `test-tiers: unknown command ${command}` : 'test-tiers: no command', USAGE]);
}
process.exitCode = await main(process.argv.slice(2));
