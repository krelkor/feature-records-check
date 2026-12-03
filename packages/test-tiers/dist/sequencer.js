// TierSequencer: the file order for tier projects. vitest's BaseSequencer sorts by
// project name before anything else ("Projects run sequential"), so with tier projects
// every tier-browser file runs first and every tier-integration file last. This keeps
// BaseSequencer's order (vitest 4.1 coverage chunk, BaseSequencer.sort) without the
// project-name step, so adopting tiers does not change which files run together.
// vitest/node is imported only when vitest shards: the package root must load no
// vitest runtime (a CommonJS script under tsx requires it, and tsx cannot load vitest/node).
import { relative } from 'node:path';
export class TierSequencer {
    ctx;
    constructor(ctx) {
        this.ctx = ctx;
    }
    /** vitest's own sharding (BaseSequencer.shard): tier projects change only the order. */
    async shard(files) {
        const { BaseSequencer } = await import('vitest/node');
        return new BaseSequencer(this.ctx).shard(files);
    }
    async sort(files) {
        const { cache, config } = this.ctx;
        const key = (spec) => `${spec.project.name}:${relative(config.root, spec.moduleId)}`;
        return [...files].sort((a, b) => {
            const groupOrderDiff = a.project.config.sequence.groupOrder - b.project.config.sequence.groupOrder;
            if (groupOrderDiff !== 0)
                return groupOrderDiff;
            // isolated first
            if (!!a.project.config.isolate !== !!b.project.config.isolate)
                return a.project.config.isolate ? -1 : 1;
            const aState = cache.getFileTestResults(key(a));
            const bState = cache.getFileTestResults(key(b));
            if (!aState || !bState) {
                const statsA = cache.getFileStats(key(a));
                const statsB = cache.getFileStats(key(b));
                // unknown first, then larger first
                if (!statsA || !statsB)
                    return !statsA && statsB ? -1 : !statsB && statsA ? 1 : 0;
                return statsB.size - statsA.size;
            }
            // failed first, then longer first
            if (aState.failed !== bState.failed)
                return aState.failed ? -1 : 1;
            return bState.duration - aState.duration;
        });
    }
}
