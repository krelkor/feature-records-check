export declare const TIERS: readonly ["fast", "integration", "browser"];
export type Tier = (typeof TIERS)[number];
export declare const tierTag: (tier: Tier) => `tier-${Tier}`;
export declare const QUARANTINE_TAG = "quarantine";
/** At most this many quarantined tests per repo at once. */
export declare const QUARANTINE_CAP = 5;
/** The rules file, relative to the root the vitest config passes. */
export declare const RULES_FILE = ".agents/pipeline.yaml";
/** vitest's default `include` (4.1.x `defaultInclude`). */
export declare const DEFAULT_INCLUDE: string[];
export interface Signal {
    readonly label: string;
    readonly test: (code: string) => boolean;
}
/** Signals every repo gets: code that cannot be in-process fast. */
export declare const DEFAULT_SIGNALS: Record<'integration' | 'browser', Signal[]>;
/** A repo signal name: an identifier matches as a whole word, anything else as a substring. */
export declare function namedSignal(name: string): Signal;
export interface TestFileFacts {
    /** Every `@module-tag` name in the file. */
    moduleTags: string[];
    /** The `tier-*` module tags. */
    tierTags: string[];
    /** Test-level quarantine tag uses. */
    quarantineUses: number;
}
export declare function testFileFacts(code: string): TestFileFacts;
/** The tier a tag names, or undefined for an unknown `tier-*` tag. */
export declare function tierOfTag(tag: string): Tier | undefined;
/** The tier a test file's source declares: exactly one known `tier-*` module tag, else undefined. */
export declare function tierOfSource(code: string): Tier | undefined;
/** The repo's signals plus the defaults, per non-fast tier. */
export declare function signalsFor(repo: {
    integration?: readonly string[];
    browser?: readonly string[];
} | undefined): Record<'integration' | 'browser', Signal[]>;
/** The tier the signals propose for a file: browser beats integration beats fast. */
export declare function classify(code: string, signals: Record<'integration' | 'browser', Signal[]>): {
    tier: Tier;
    because?: string;
};
