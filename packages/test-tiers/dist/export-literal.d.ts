import type { Tree } from './tree.js';
export type Literal = string | number | boolean | null | Literal[] | {
    [key: string]: Literal;
};
export type ExportRead = {
    ok: true;
    value: Literal;
} | {
    ok: false;
    error: string;
};
/** The literal that is the whole of `src` (comments allowed), or undefined when `src` is anything else. */
export declare function parseLiteral(src: string): Literal | undefined;
/** Read `export const NAME = <literal>` from source text. */
export declare function readExportLiteralFrom(src: string, name: string): ExportRead;
/**
 * Resolve a `path#EXPORT` reference in `tree` to the files it names: a string
 * array, or an array of objects with a `file` string (rule 6).
 */
export declare function readExportList(tree: Tree, ref: string): {
    ok: true;
    strings: string[];
} | {
    ok: false;
    error: string;
};
