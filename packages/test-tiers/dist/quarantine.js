// The quarantine refusal rules (section 6): one copy, run at config load over the
// working tree and by `check --base` against base's rules.
import { QUARANTINE_CAP, QUARANTINE_TAG } from './tiers.js';
import { pathMatches } from './tree.js';
/** A quarantine tag in a file that `never_quarantine` (globs and resolved `module#EXPORT` files) matches. */
export function protectedUseProblems(entries, protectedPatterns) {
    const problems = [];
    for (const { file, facts } of entries) {
        const usesQuarantine = facts.quarantineUses > 0 || facts.moduleTags.includes(QUARANTINE_TAG);
        const pattern = usesQuarantine ? protectedPatterns.find((p) => pathMatches(file, p)) : undefined;
        if (pattern !== undefined) {
            problems.push(`${file}: carries the quarantine tag but never_quarantine protects it (${pattern}); fix the test instead`);
        }
    }
    return problems;
}
/** Every quarantine refusal over a repo's full test file set. */
export function quarantineProblems(entries, protectedPatterns) {
    const problems = [];
    for (const { file, facts } of entries) {
        if (facts.moduleTags.includes(QUARANTINE_TAG)) {
            problems.push(`${file}: @module-tag quarantine quarantines the whole file; tag the one flaky test with { tags: ['quarantine'] }`);
        }
    }
    problems.push(...protectedUseProblems(entries, protectedPatterns));
    const total = entries.reduce((n, e) => n + e.facts.quarantineUses, 0);
    if (total > QUARANTINE_CAP) {
        const where = entries.filter((e) => e.facts.quarantineUses > 0).map((e) => `${e.file} (${e.facts.quarantineUses})`);
        problems.push(`quarantine: ${total} quarantined tests, at most ${QUARANTINE_CAP} per repo: ${where.join(', ')}`);
    }
    return problems;
}
