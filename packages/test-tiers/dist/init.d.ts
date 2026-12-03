export declare const TEST_SCRIPT = "test-tiers run --lane local";
interface ConfigResult {
    text: string;
    /** Test globs read from the moved `include` literal, or undefined when it is not a literal. */
    include?: string[];
    /** Exclude globs read from the moved `exclude` literal, or undefined when there is none or it is not a literal. */
    exclude?: string[];
    moved: string[];
}
/** Add `...defineTierProjects({...})` to the config source, moving its `include`, `exclude`, `reporters` and `sequence` into the call. */
export declare function addLoader(src: string, file: string, packageName: string): ConfigResult | {
    refusal: string;
};
export declare function initCommand(args: string[]): number;
export {};
