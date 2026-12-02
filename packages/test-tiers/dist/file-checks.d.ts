import { type FileFacts } from './quarantine.js';
import type { ResolvedTestTiers } from './schema.js';
import { type Tier } from './tiers.js';
import type { Tree } from './tree.js';
export interface FileCheck {
    problems: string[];
    /** Files per tier, for the files that passed the tag check. */
    byTier: Record<Tier, string[]>;
    entries: FileFacts[];
}
export declare function checkTestFiles(tree: Tree, files: readonly string[], resolved: ResolvedTestTiers): FileCheck;
