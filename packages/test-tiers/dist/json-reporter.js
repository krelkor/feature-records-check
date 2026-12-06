// vitest's `json` reporter plus each file's own timings. The stock JSON report has
// no per-file environment, prepare, collect or setup time; those exist only on
// `TestModule.diagnostic()`. This subclass adds them to each `testResults[]` entry as
// `diagnostic`, and report.ts reads them from there. The loader loads this file by
// path (define.ts), so the package root never imports vitest's runtime.
import { JsonReporter } from 'vitest/reporters';
export default class TimingJsonReporter extends JsonReporter {
    diagnostics = new Map();
    async onTestRunEnd(testModules) {
        for (const module of testModules)
            this.diagnostics.set(module.moduleId, module.diagnostic());
        await super.onTestRunEnd(testModules);
    }
    async writeReport(report) {
        const json = JSON.parse(report);
        for (const result of json.testResults ?? []) {
            const { environmentSetupDuration, prepareDuration, collectDuration, setupDuration } = (this.diagnostics.get(result.name) ?? {});
            if (environmentSetupDuration !== undefined)
                result.diagnostic = { environmentSetupDuration, prepareDuration, collectDuration, setupDuration };
        }
        await super.writeReport(JSON.stringify(json));
    }
}
