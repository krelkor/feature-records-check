// vitest's `json` reporter plus each file's own timings. The stock JSON report has
// no per-file environment, prepare, collect or setup time; those exist only on
// `TestModule.diagnostic()`. This subclass adds them to each `testResults[]` entry as
// `diagnostic`, and report.ts reads them from there. The loader loads this file by
// path (define.ts), so the package root never imports vitest's runtime.
import { JsonReporter } from 'vitest/reporters';

type Modules = Parameters<JsonReporter['onTestRunEnd']>[0];

export default class TimingJsonReporter extends JsonReporter {
  private readonly diagnostics = new Map<string, unknown>();

  override async onTestRunEnd(testModules: Modules): Promise<void> {
    for (const module of testModules) this.diagnostics.set(module.moduleId, module.diagnostic());
    await super.onTestRunEnd(testModules);
  }

  override async writeReport(report: string): Promise<void> {
    const json = JSON.parse(report) as { testResults?: { name: string; diagnostic?: unknown }[] };
    for (const result of json.testResults ?? []) {
      const { environmentSetupDuration, prepareDuration, collectDuration, setupDuration } = (this.diagnostics.get(result.name) ?? {}) as Record<string, number>;
      if (environmentSetupDuration !== undefined) result.diagnostic = { environmentSetupDuration, prepareDuration, collectDuration, setupDuration };
    }
    await super.writeReport(JSON.stringify(json));
  }
}
