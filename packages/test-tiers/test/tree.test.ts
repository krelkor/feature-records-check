// The Tree's one exclude rule: its default is vitest's configDefaults.exclude.
import { rmSync } from 'node:fs';
import { configDefaults } from 'vitest/config';
import { afterAll, describe, expect, it } from 'vitest';
import { commit, fixture, git } from './helpers.js';
import { commitTree, workingTree } from '../src/tree.js';

const dir = fixture({
  'tests/a.test.ts': '',
  'stryker-tmp/tests/a.test.ts': '',
  'vendor/node_modules/x/a.test.ts': '',
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('Tree exclude', () => {
  it("defaults to configDefaults.exclude in the working tree and in a commit's tree", () => {
    git(dir, ['init', '-q']);
    const ref = commit(dir, 'all');
    expect(workingTree(dir).glob('**/*.test.ts')).toEqual(['stryker-tmp/tests/a.test.ts', 'tests/a.test.ts']);
    expect(workingTree(dir).glob('**/*.test.ts')).toEqual(workingTree(dir, configDefaults.exclude).glob('**/*.test.ts'));
    expect(commitTree(dir, ref).glob('**/*.test.ts')).toEqual(commitTree(dir, ref, configDefaults.exclude).glob('**/*.test.ts'));
    expect(commitTree(dir, ref).glob('**/*.test.ts')).toEqual(['stryker-tmp/tests/a.test.ts', 'tests/a.test.ts']);
  });

  it('drops paths an exclude glob matches, given as a string or a list', () => {
    expect(workingTree(dir, 'stryker-tmp/**').glob('**/*.test.ts')).toEqual(['tests/a.test.ts']);
    expect(workingTree(dir, ['**/node_modules/**', '**/stryker-tmp/**']).glob('**/*.test.ts')).toEqual(['tests/a.test.ts']);
    expect(workingTree(dir, 'stryker-tmp/**').read('stryker-tmp/tests/a.test.ts')).toBe('');
  });
});
