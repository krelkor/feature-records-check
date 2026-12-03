// Structure search in JavaScript and TypeScript source without a parser, for
// `init`'s edits to a vitest config. `maskSource` blanks every comment and the
// contents of every string, template and regex literal, keeping offsets, so a
// plain search over the mask finds only code and offsets apply to the source.
/** `src` with comments and literal contents blanked to spaces (newlines and quote characters kept). */
export function maskSource(src) {
    const out = src.split('');
    const n = src.length;
    const blank = (from, to) => {
        for (let k = from; k < to; k++)
            if (out[k] !== '\n')
                out[k] = ' ';
    };
    /** Brace depth at each open template substitution `${`. */
    const substitutions = [];
    let depth = 0;
    let prev = '';
    /** Scan template text from `start`; returns the index after its closing backtick or after a `${`. */
    const template = (start) => {
        for (let j = start; j < n; j++) {
            if (src[j] === '\\')
                j++;
            else if (src[j] === '`') {
                blank(start, j);
                prev = '`';
                return j + 1;
            }
            else if (src[j] === '$' && src[j + 1] === '{') {
                blank(start, j);
                substitutions.push(depth++);
                prev = '{';
                return j + 2;
            }
        }
        blank(start, n);
        return n;
    };
    let i = 0;
    while (i < n) {
        const ch = src[i];
        if (ch === '/' && src[i + 1] === '/') {
            const end = src.indexOf('\n', i);
            blank(i, end < 0 ? n : end);
            i = end < 0 ? n : end;
        }
        else if (ch === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            blank(i, end < 0 ? n : end + 2);
            i = end < 0 ? n : end + 2;
        }
        else if (ch === '"' || ch === "'") {
            let j = i + 1;
            while (j < n && src[j] !== ch && src[j] !== '\n')
                j += src[j] === '\\' ? 2 : 1;
            blank(i + 1, Math.min(j, n));
            prev = ch;
            i = j + 1;
        }
        else if (ch === '`') {
            i = template(i + 1);
        }
        else if (ch === '}' && substitutions.length > 0 && substitutions.at(-1) === depth - 1) {
            substitutions.pop();
            depth--;
            i = template(i + 1);
        }
        else if (ch === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev))) {
            // A regex literal: a `/` where an operand starts.
            let j = i + 1;
            let inClass = false;
            while (j < n && src[j] !== '\n') {
                if (src[j] === '\\')
                    j++;
                else if (src[j] === '[')
                    inClass = true;
                else if (src[j] === ']')
                    inClass = false;
                else if (src[j] === '/' && !inClass)
                    break;
                j++;
            }
            blank(i + 1, Math.min(j, n));
            prev = '/';
            i = j + 1;
        }
        else {
            if (ch === '{')
                depth++;
            else if (ch === '}')
                depth--;
            if (!/\s/.test(ch))
                prev = ch;
            i++;
        }
    }
    return out.join('');
}
const OPEN = '([{';
const CLOSE = ')]}';
/** The index of the bracket that closes the one at `open`, in masked source; -1 when unbalanced. */
export function matchingClose(masked, open) {
    let depth = 0;
    for (let i = open; i < masked.length; i++) {
        if (OPEN.includes(masked[i]))
            depth++;
        else if (CLOSE.includes(masked[i]) && --depth === 0)
            return i;
    }
    return -1;
}
/** The top-level entries of the object literal whose braces sit at `open` and `close`. */
export function objectEntries(masked, open, close) {
    const entries = [];
    let depth = 0;
    let start = open + 1;
    const push = (end) => {
        const text = masked.slice(start, end);
        if (text.trim() === '')
            return;
        const m = /^\s*(?:(\.\.\.)|([A-Za-z_$][\w$]*)\s*(?::|$))/.exec(text);
        entries.push({ start, end, key: m?.[1] ?? m?.[2] });
    };
    for (let i = open + 1; i < close; i++) {
        const ch = masked[i];
        if (OPEN.includes(ch))
            depth++;
        else if (CLOSE.includes(ch))
            depth--;
        else if (ch === ',' && depth === 0) {
            push(i);
            start = i + 1;
        }
    }
    push(close);
    return entries;
}
/** The whitespace that starts the line holding `index`. */
export function lineIndent(src, index) {
    const lineStart = src.lastIndexOf('\n', index - 1) + 1;
    return /^[ \t]*/.exec(src.slice(lineStart))[0];
}
/** Re-indent a block of lines so its least-indented non-blank line starts at `indent`. */
export function reindent(text, indent) {
    const lines = text.split('\n');
    const widths = lines.filter((l) => l.trim() !== '').map((l) => /^[ \t]*/.exec(l)[0].length);
    const cut = widths.length ? Math.min(...widths) : 0;
    return lines.map((l) => (l.trim() === '' ? '' : indent + l.slice(cut))).join('\n');
}
