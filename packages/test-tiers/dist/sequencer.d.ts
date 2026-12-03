import { BaseSequencer, type TestSpecification } from 'vitest/node';
export declare class TierSequencer extends BaseSequencer {
    sort(files: TestSpecification[]): Promise<TestSpecification[]>;
}
