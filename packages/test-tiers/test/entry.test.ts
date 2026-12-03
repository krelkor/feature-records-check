// The package root loads no Vitest runtime: a CommonJS script run by tsx (an
// adopter's rules gate) requires it for validateTestTiers, and tsx's require hook
// cannot load vitest/node (estree-walker exports no CommonJS main).
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { fixture, PKG, RULES } from './helpers.js';

const TSX = join(PKG, 'node_modules', '.bin', 'tsx');

const PROBE = `const tiers = require('@krelkor/test-tiers');
const loaded = Object.keys(require.cache).filter((k) => /node_modules[\\\\/](vitest|@vitest|vite)[\\\\/]/.test(k));
const rules = ${JSON.stringify(parse(RULES))};
const problems = tiers.validateTestTiers(rules.test_tiers, { repoRoot: process.cwd(), rules });
console.log(JSON.stringify({ define: typeof tiers.defineTierProjects, loaded, problems }));
`;

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe('the package root', () => {
  it('is required by a CommonJS script under tsx without loading any vitest module, and validates a rules file', () => {
    const dir = fixture({ 'package.json': '{ "type": "commonjs" }\n', '.agents/pipeline.yaml': RULES, 'scripts/probe.ts': PROBE });
    made.push(dir);
    const r = spawnSync(TSX, ['scripts/probe.ts'], { cwd: dir, encoding: 'utf8' });
    // Only the error line: tsx's stderr carries inline source maps vitest would try to parse.
    expect(r.status, r.stderr.split('\n').find((l) => /Error/.test(l))).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ define: 'function', loaded: [], problems: [] });
  });
});
