import { z } from 'zod';
import { type Tree } from './tree.js';
export declare const testTiersSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    lanes: z.ZodObject<{
        local: z.ZodObject<{
            mode: z.ZodEnum<{
                off: "off";
                shadow: "shadow";
                on: "on";
            }>;
            select: z.ZodDefault<z.ZodArray<z.ZodEnum<{
                fast: "fast";
                integration: "integration";
                browser: "browser";
            }>>>;
        }, z.core.$strict>;
        ci: z.ZodObject<{
            mode: z.ZodEnum<{
                off: "off";
                shadow: "shadow";
                on: "on";
            }>;
            select: z.ZodDefault<z.ZodArray<z.ZodEnum<{
                fast: "fast";
                integration: "integration";
                browser: "browser";
            }>>>;
        }, z.core.$strict>;
    }, z.core.$strict>;
    always_from: z.ZodOptional<z.ZodArray<z.ZodString>>;
    always_paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    refuse_selection_env: z.ZodDefault<z.ZodArray<z.ZodString>>;
    never_quarantine_from: z.ZodOptional<z.ZodArray<z.ZodString>>;
    never_quarantine: z.ZodDefault<z.ZodArray<z.ZodString>>;
    signals: z.ZodDefault<z.ZodObject<{
        integration: z.ZodOptional<z.ZodArray<z.ZodString>>;
        browser: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    selected: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
        spawns: z.ZodOptional<z.ZodArray<z.ZodString>>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
        routes: z.ZodOptional<z.ZodEnum<{
            any: "any";
            scoped: "scoped";
        }>>;
        inactive: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    routes: z.ZodOptional<z.ZodObject<{
        kind: z.ZodLiteral<"next-app">;
        from: z.ZodString;
        app_dir: z.ZodString;
        pages: z.ZodDefault<z.ZodArray<z.ZodString>>;
        full_sweep_paths: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    commands: z.ZodDefault<z.ZodObject<{
        install: z.ZodDefault<z.ZodString>;
        run_files: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type TestTiers = z.output<typeof testTiersSchema>;
/** A validated section with its derived values resolved against one tree. */
export interface ResolvedTestTiers {
    testTiers: TestTiers;
    /** Rules-file keys whose globs are always paths (implicit default: whichever of touches, number_changing, test_support exist). */
    alwaysFrom: string[];
    /** Rules-file keys a quarantined test's import graph must not reach (default: number_changing, when it exists). */
    neverQuarantineFrom: string[];
    /** never_quarantine globs plus the files every module#EXPORT entry names. */
    protectedPatterns: string[];
    /** The globs the `alwaysFrom` keys hold (section 4, derived always set). */
    alwaysGlobs: string[];
    /** The globs the `neverQuarantineFrom` keys hold (section 6, import-graph refusal). */
    neverQuarantineGlobs: string[];
}
/** `missing` marks a tree with no rules file or no `test_tiers` section (plan reason `rules-missing`). */
export type Checked = {
    problems: string[];
    resolved?: ResolvedTestTiers;
    missing?: true;
};
/**
 * The path globs a rules-file key holds, whatever its shape: a glob list
 * (`number_changing: [src/queries/**]`), or entries carrying `paths`
 * (`touches: { ledger: { paths: [...] } }`). Other fields are not paths.
 */
export declare function keyGlobs(value: unknown): string[];
/**
 * Validate a `test_tiers` value against one tree. `rules` is the whole parsed
 * rules file (for `always_from` and `never_quarantine_from` keys).
 */
export declare function checkTestTiers(value: unknown, tree: Tree, rules: Record<string, unknown>): Checked;
/**
 * Validate a repo's `test_tiers` section. Returns one line per problem, each
 * naming its key; an empty list means valid. `rules` is the parsed rules file.
 */
export declare function validateTestTiers(value: unknown, options: {
    repoRoot: string;
    rules: Record<string, unknown>;
}): string[];
