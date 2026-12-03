class LiteralError extends Error {
}
function skipSpace(src, i) {
    for (;;) {
        while (i < src.length && /\s/.test(src[i]))
            i++;
        if (src.startsWith('//', i)) {
            const end = src.indexOf('\n', i);
            i = end < 0 ? src.length : end + 1;
        }
        else if (src.startsWith('/*', i)) {
            const end = src.indexOf('*/', i + 2);
            if (end < 0)
                throw new LiteralError('unterminated comment');
            i = end + 2;
        }
        else
            return i;
    }
}
function parseString(src, i) {
    const quote = src[i];
    let out = '';
    i++;
    while (i < src.length && src[i] !== quote) {
        const ch = src[i];
        if (quote === '`' && ch === '$' && src[i + 1] === '{')
            throw new LiteralError('template with ${…} is not a literal');
        if (ch === '\\') {
            const next = src[i + 1];
            const escapes = { n: '\n', t: '\t', r: '\r', '0': '\0', b: '\b', f: '\f', v: '\v' };
            if (next === 'u' || next === 'x') {
                const m = next === 'x' ? /^x([0-9a-fA-F]{2})/.exec(src.slice(i + 1)) : /^u(?:\{([0-9a-fA-F]+)\}|([0-9a-fA-F]{4}))/.exec(src.slice(i + 1));
                if (!m)
                    throw new LiteralError('bad escape');
                out += String.fromCodePoint(parseInt(m[1] ?? m[2], 16));
                i += 1 + m[0].length;
                continue;
            }
            if (next === '\n') {
                i += 2;
                continue;
            }
            out += next !== undefined && next in escapes ? escapes[next] : (next ?? '');
            i += 2;
            continue;
        }
        if (ch === '\n' && quote !== '`')
            throw new LiteralError('unterminated string');
        out += ch;
        i++;
    }
    if (i >= src.length)
        throw new LiteralError('unterminated string');
    return [out, i + 1];
}
function parseValue(src, i) {
    i = skipSpace(src, i);
    const ch = src[i];
    if (ch === '[') {
        const out = [];
        i = skipSpace(src, i + 1);
        while (src[i] !== ']') {
            if (src.startsWith('...', i))
                throw new LiteralError('spread is not a literal');
            const [v, next] = parseValue(src, i);
            out.push(v);
            i = skipSpace(src, next);
            if (src[i] === ',')
                i = skipSpace(src, i + 1);
            else if (src[i] !== ']')
                throw new LiteralError(`expected , or ] at offset ${i}`);
        }
        return [out, i + 1];
    }
    if (ch === '{') {
        const out = {};
        i = skipSpace(src, i + 1);
        while (src[i] !== '}') {
            if (src.startsWith('...', i))
                throw new LiteralError('spread is not a literal');
            let key;
            if (src[i] === '"' || src[i] === "'")
                [key, i] = parseString(src, i);
            else {
                const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
                if (!m)
                    throw new LiteralError(`expected a property name at offset ${i}`);
                key = m[0];
                i += key.length;
            }
            i = skipSpace(src, i);
            if (src[i] !== ':')
                throw new LiteralError(`property ${key} has no literal value`);
            const [v, next] = parseValue(src, i + 1);
            out[key] = v;
            i = skipSpace(src, next);
            if (src[i] === ',')
                i = skipSpace(src, i + 1);
            else if (src[i] !== '}')
                throw new LiteralError(`expected , or } at offset ${i}`);
        }
        return [out, i + 1];
    }
    if (ch === '"' || ch === "'" || ch === '`')
        return parseString(src, i);
    const m = /^(-?\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|true\b|false\b|null\b)/.exec(src.slice(i));
    if (m) {
        const word = m[0];
        const value = word === 'true' ? true : word === 'false' ? false : word === 'null' ? null : Number(word.replaceAll('_', ''));
        return [value, i + word.length];
    }
    throw new LiteralError(`not a literal at offset ${i}: ${src.slice(i, i + 20).split('\n')[0]}`);
}
/** Skip a type annotation up to its `=`, at bracket depth 0, ignoring `=>`. */
function skipToInitializer(src, i) {
    let depth = 0;
    for (; i < src.length; i++) {
        const ch = src[i];
        if ('([{<'.includes(ch))
            depth++;
        else if (')]}'.includes(ch) || (ch === '>' && src[i - 1] !== '='))
            depth--;
        else if (ch === '=' && depth === 0 && src[i + 1] !== '>' && src[i + 1] !== '=')
            return i + 1;
        else if (ch === ';' && depth === 0)
            break;
    }
    throw new LiteralError('the export has no initializer');
}
/** The literal that is the whole of `src` (comments allowed), or undefined when `src` is anything else. */
export function parseLiteral(src) {
    try {
        const [value, end] = parseValue(src, 0);
        return skipSpace(src, end) === src.length ? value : undefined;
    }
    catch (err) {
        if (err instanceof LiteralError)
            return undefined;
        throw err;
    }
}
/** Read `export const NAME = <literal>` from source text. */
export function readExportLiteralFrom(src, name) {
    const decl = new RegExp(`export\\s+const\\s+${name.replace(/[$]/g, '\\$')}\\b`).exec(src);
    if (!decl)
        return { ok: false, error: `no \`export const ${name}\`` };
    try {
        const start = skipToInitializer(src, decl.index + decl[0].length);
        const [value, end] = parseValue(src, start);
        const rest = src.slice(skipSpace(src, end));
        // An operator or accessor after the literal (`.map(…)`, `+ x`, `[0]`) makes the value computed.
        if (/^[.[(+\-*/%?|&<>=!,`]/.test(rest)) {
            return { ok: false, error: `${name} is not a plain literal (${rest.slice(0, 20).split('\n')[0]}…)` };
        }
        return { ok: true, value };
    }
    catch (err) {
        if (err instanceof LiteralError)
            return { ok: false, error: `${name} is not a literal: ${err.message}` };
        throw err;
    }
}
/**
 * Resolve a `path#EXPORT` reference in `tree` to the files it names: a string
 * array, or an array of objects with a `file` string (rule 6).
 */
export function readExportList(tree, ref) {
    const hash = ref.lastIndexOf('#');
    if (hash <= 0 || hash === ref.length - 1)
        return { ok: false, error: `${ref}: expected <path>#<EXPORT>` };
    const path = ref.slice(0, hash);
    const name = ref.slice(hash + 1);
    const src = tree.read(path);
    if (src === undefined)
        return { ok: false, error: `${ref}: ${path} does not exist` };
    const read = readExportLiteralFrom(src, name);
    if (!read.ok)
        return { ok: false, error: `${ref}: ${read.error}` };
    const value = read.value;
    if (!Array.isArray(value))
        return { ok: false, error: `${ref}: not an array` };
    const strings = [];
    for (const item of value) {
        if (typeof item === 'string')
            strings.push(item);
        else if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.file === 'string')
            strings.push(item.file);
        else
            return { ok: false, error: `${ref}: every entry must be a string or an object with a \`file\` string` };
    }
    return { ok: true, strings };
}
