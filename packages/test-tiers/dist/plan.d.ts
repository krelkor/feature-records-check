import type { Checked, ResolvedTestTiers } from './schema.js';
import { type Session } from './session.js';
import { type Tier } from './tiers.js';
import { type Tree } from './tree.js';
export type Lane = 'local' | 'ci';
export type Mode = 'off' | 'shadow' | 'on';
export declare const LANES: readonly Lane[];
export interface Plan {
    repo: string;
    base: string;
    head: string;
    lane: Lane;
    mode: Mode;
    everything: boolean;
    reason: string;
    excluded: string[];
    /** The diff's files (repo-relative); empty when no diff was read (the plan stopped before it). */
    changed: string[];
    full_sweep: boolean;
    routes: string[];
    has_browser: boolean;
    tiers: Record<Tier, 'whole' | 'selected'>;
}
/** Always paths every repo gets (section 1). */
export declare const GENERIC_ALWAYS: string[];
/** A plan is scoped when it is no full sweep and names routes: the one test for the child env and for route-miss scoring. */
export declare const isScoped: (plan: Pick<Plan, "full_sweep" | "routes">) => boolean;
export interface RulesAt {
    /** Base's tree and rules; undefined when there is no base. */
    base?: {
        tree: Tree;
        checked: Checked;
    } | {
        error: string;
    };
    working: {
        tree: Tree;
        checked: Checked;
    };
    /** The rules that apply: base's when they validate, else the working tree's. */
    effective?: {
        tree: Tree;
        resolved: ResolvedTestTiers;
        from: 'base' | 'working';
    };
}
/** Read `test_tiers` from base (section 2: the selector reads base) and from the working tree. */
export declare function rulesAt(root: string, base: string): RulesAt;
/** Repo files a pattern names: an exact path, or the files a glob matches. */
export declare const filesOf: (tree: Tree, pattern: string) => string[];
export interface PlanInput {
    root: string;
    lane: Lane;
    /** The base commit; empty or zeros means no base. */
    base: string;
    /** The open vitest session, or undefined when the config failed to load. */
    session: Session | undefined;
    env?: NodeJS.ProcessEnv;
}
export declare function computePlan(input: PlanInput): Promise<Plan>;
/** `--format github`: the step outputs. Routes never go through a step output. */
export declare const githubOutputs: (plan: Plan) => string;
/** Read and check a plan file written by `plan --out`. */
export declare function parsePlan(text: string, where: string): Plan;
