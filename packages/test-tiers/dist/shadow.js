// Shadow scoring (section 5a): what the plan would have missed, judged on an
// unscoped baseline run. One record per unfiltered shadow run.
import { isScoped } from './plan.js';
import { failedFiles, observedFiles } from './report.js';
import { pathMatches } from './tree.js';
export const ROUTE_REPORT_ENV = 'TEST_TIERS_ROUTE_REPORT';
export const ROUTES_ENV = 'TEST_TIERS_ROUTES';
export function scoreShadow(input) {
    const { plan, entries, testFiles, rules, protectedPatterns, routeReport } = input;
    const failed = failedFiles(entries).sort();
    const observed = observedFiles(entries);
    const excluded = new Set(plan.excluded);
    const missed = failed.filter((f) => excluded.has(f));
    const routeMissed = [];
    if (isScoped(plan)) {
        const planned = new Set(plan.routes);
        for (const file of failed) {
            if (excluded.has(file) || rules.selected[file]?.routes !== 'scoped')
                continue;
            if (routeReport === undefined || routeReport.some((r) => !planned.has(r)))
                routeMissed.push(file);
        }
    }
    const guardMissed = [...new Set([...missed, ...routeMissed])].filter((f) => protectedPatterns.some((p) => pathMatches(f, p))).sort();
    const unobserved = testFiles.filter((f) => !observed.has(f));
    return {
        repo: plan.repo,
        lane: plan.lane,
        event: input.event,
        reason: plan.reason,
        base: plan.base,
        head: plan.head,
        selected: testFiles.filter((f) => !excluded.has(f)).length,
        failed: failed.length,
        missed: missed.length,
        route_missed: routeMissed.length,
        guard_missed: guardMissed.length,
        unobserved: unobserved.length,
        detail: { failed, missed, route_missed: routeMissed, guard_missed: guardMissed, unobserved },
    };
}
/** The `[tiers-shadow] …` log line G4 reads from local pipeline logs. */
export function shadowLine(r) {
    const fields = ['repo', 'lane', 'event', 'reason', 'head', 'selected', 'failed', 'missed', 'route_missed', 'guard_missed', 'unobserved'];
    return `[tiers-shadow] ${fields.map((k) => `${k}=${r[k]}`).join(' ')}`;
}
/** Parse the route report: a JSON array of failing route ids; anything else is no report. */
export function parseRouteReport(text) {
    if (text === undefined)
        return undefined;
    try {
        const value = JSON.parse(text);
        return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
    }
    catch {
        return undefined;
    }
}
