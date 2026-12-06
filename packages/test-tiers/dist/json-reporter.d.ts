import { JsonReporter } from 'vitest/reporters';
type Modules = Parameters<JsonReporter['onTestRunEnd']>[0];
export default class TimingJsonReporter extends JsonReporter {
    private readonly diagnostics;
    onTestRunEnd(testModules: Modules): Promise<void>;
    writeReport(report: string): Promise<void>;
}
export {};
