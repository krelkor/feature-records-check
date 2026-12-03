/** `src` with comments and literal contents blanked to spaces (newlines and quote characters kept). */
export declare function maskSource(src: string): string;
/** The index of the bracket that closes the one at `open`, in masked source; -1 when unbalanced. */
export declare function matchingClose(masked: string, open: number): number;
export interface Entry {
    /** From just after the previous comma (or the opening brace), so leading comments belong to the entry. */
    start: number;
    /** The index of the entry's comma, or of the closing brace for a last entry without one. */
    end: number;
    /** The property name; `...` for a spread; undefined for anything else. */
    key?: string;
}
/** The top-level entries of the object literal whose braces sit at `open` and `close`. */
export declare function objectEntries(masked: string, open: number, close: number): Entry[];
/** The whitespace that starts the line holding `index`. */
export declare function lineIndent(src: string, index: number): string;
/** Re-indent a block of lines so its least-indented non-blank line starts at `indent`. */
export declare function reindent(text: string, indent: string): string;
