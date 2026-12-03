import type { TestSequencer, TestSpecification, Vitest } from 'vitest/node';
export declare class TierSequencer implements TestSequencer {
    protected ctx: Vitest;
    constructor(ctx: Vitest);
    /** vitest's own sharding (BaseSequencer.shard): tier projects change only the order. */
    shard(files: TestSpecification[]): Promise<TestSpecification[]>;
    sort(files: TestSpecification[]): Promise<TestSpecification[]>;
}
