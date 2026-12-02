// The per-file checks (section 6, "at config load"): exactly one tier tag, no
// non-fast signal in a fast file, and the quarantine refusals. Text checks only.
import { quarantineProblems } from './quarantine.js';
import { signalsFor, TIERS, testFileFacts, tierOfTag, tierTag } from './tiers.js';
const TAG_HINT = `add exactly one line \`// @module-tag ${TIERS.map(tierTag).join('|')}\` (test-tiers tag --classify proposes one)`;
export function checkTestFiles(tree, files, resolved) {
    const problems = [];
    const byTier = { fast: [], integration: [], browser: [] };
    const signals = signalsFor(resolved.testTiers.signals);
    const entries = [];
    for (const file of files) {
        const code = tree.read(file) ?? '';
        const facts = testFileFacts(code);
        entries.push({ file, facts });
        if (facts.tierTags.length !== 1) {
            problems.push(facts.tierTags.length === 0 ? `${file}: no tier tag; ${TAG_HINT}` : `${file}: ${facts.tierTags.length} tier tags (${facts.tierTags.join(', ')}); ${TAG_HINT}`);
            continue;
        }
        const tier = tierOfTag(facts.tierTags[0]);
        if (!tier) {
            problems.push(`${file}: unknown tier tag ${facts.tierTags[0]}; ${TAG_HINT}`);
            continue;
        }
        if (tier === 'fast') {
            for (const kind of ['integration', 'browser']) {
                const hit = signals[kind].find((s) => s.test(code));
                if (hit)
                    problems.push(`${file}: tagged tier-fast but uses ${hit.label}, which signals ${tierTag(kind)}; tag it ${tierTag(kind)} or move the use out`);
            }
        }
        byTier[tier].push(file);
    }
    problems.push(...quarantineProblems(entries, resolved.protectedPatterns));
    return { problems, byTier, entries };
}
