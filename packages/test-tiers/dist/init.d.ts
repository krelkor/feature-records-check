export declare const TEST_SCRIPT = "test-tiers run --lane local";
interface ConfigResult {
    text: string;
    /** Test globs read from the moved `include` literal, or undefined when it is not a literal. */
    include?: string[];
    moved: string[];
}
/** Add `...defineTierProjects({...})` to the config source, moving its `include` and `reporters` into the call. */
export declare function addLoader(src: string, file: string, packageName: string): ConfigResult | {
    refusal: string;
};
export declare function initCommand(args: string[]): number;
export {};
