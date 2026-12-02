import { describe, expect, it } from 'vitest';
import { readExportLiteralFrom } from '../src/export-literal.js';

describe('readExportLiteralFrom', () => {
  it('reads a typed array of objects with comments, trailing commas and escapes', () => {
    const src = `// header
export const PINS: ReadonlyArray<{ file: string; title: string }> = [
  { file: "src/a.test.ts", title: "a \\"quoted\\" title" }, // trailing comment
  /* block */ { file: 'src/(app)/[id].test.ts', title: \`plain\` },
];
export const OTHER = 1;
`;
    expect(readExportLiteralFrom(src, 'PINS')).toEqual({
      ok: true,
      value: [
        { file: 'src/a.test.ts', title: 'a "quoted" title' },
        { file: 'src/(app)/[id].test.ts', title: 'plain' },
      ],
    });
  });

  it('accepts as const and satisfies', () => {
    expect(readExportLiteralFrom("export const R = ['/', '/plan'] as const;", 'R')).toEqual({ ok: true, value: ['/', '/plan'] });
    expect(readExportLiteralFrom("export const R = ['/'] satisfies readonly string[]", 'R')).toEqual({ ok: true, value: ['/'] });
  });

  it('refuses computed values', () => {
    for (const src of [
      'export const R = BASE;',
      "export const R = ['/'].map((r) => r);",
      'export const R = [...BASE];',
      'export const R = [`/${x}`];',
      'export const R = [f()];',
    ]) {
      expect(readExportLiteralFrom(src, 'R').ok, src).toBe(false);
    }
  });

  it('reports a missing export', () => {
    expect(readExportLiteralFrom('export const S = [];', 'R')).toEqual({ ok: false, error: 'no `export const R`' });
  });
});
