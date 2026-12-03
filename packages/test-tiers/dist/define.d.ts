import type { TestProjectInlineConfiguration, TestTagDefinition, TestUserConfig } from 'vitest/config';
import { type Tier } from './tiers.js';
import { type Exclude } from './tree.js';
type Reporters = NonNullable<TestUserConfig['reporters']>;
type ProjectTestConfig = NonNullable<TestProjectInlineConfiguration['test']>;
export interface TierProjectsOptions {
    /** The config's own directory: pass `import.meta.dirname` (or `__dirname`). Never `process.cwd()`. */
    root: string;
    /** Test file globs, relative to `root`. */
    include: string | readonly string[];
    /**
     * Globs, relative to `root`, that test discovery drops before any check: an excluded
     * file is neither validated nor a project member. Default: vitest's `configDefaults.exclude`.
     */
    exclude?: Exclude;
    /** Per-tier vitest test options, e.g. `{ integration: { fileParallelism: false } }`. */
    overrides?: Partial<Record<Tier, ProjectTestConfig>>;
    /** The repo's own reporters. Default: vitest's default list. */
    reporters?: Reporters;
}
export interface TierProjects {
    projects: TestProjectInlineConfiguration[];
    tags: TestTagDefinition[];
    strictTags: true;
    reporters?: Reporters;
}
/** The env variable `test-tiers run` sets to get vitest's JSON report without a CLI reporter. */
export declare const JSON_OUT_ENV = "TEST_TIERS_JSON_OUT";
/** Escape glob syntax so a file path such as `src/app/(app)/[id]/x.test.ts` matches only itself. */
export declare const literalGlob: (file: string) => string;
/**
 * The repo's reporters plus vitest's `json` reporter when TEST_TIERS_JSON_OUT is
 * set, so a JSON report never replaces a repo reporter (pi3-3). With no repo list
 * and no JSON request it returns undefined and vitest keeps its own default.
 */
export declare function composeReporters(repo: Reporters | undefined, env?: NodeJS.ProcessEnv): Reporters | undefined;
export declare function defineTierProjects(options: TierProjectsOptions): TierProjects;
export {};
