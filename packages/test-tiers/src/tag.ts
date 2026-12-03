// `tag --classify`: propose a tier for every untagged test file from the signals,
// and with `write` insert the tag line. `init` runs the same proposal as a dry run.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTestTiers } from './rules.js';
import { classify, signalsFor, testFileFacts, tierTag } from './tiers.js';
import { type Exclude, workingTree } from './tree.js';

/** Print one proposal line per untagged file matched by `globs` and no `exclude` glob under `root`; returns the untagged and matched counts. */
export function proposeTags(root: string, globs: readonly string[], write: boolean, exclude?: Exclude): { untagged: number; files: number } {
  const tree = workingTree(root, exclude);
  // Repo signals from the rules file when it is readable; the defaults otherwise.
  const rules = loadTestTiers(tree);
  const signals = signalsFor(rules.resolved?.testTiers.signals);
  const files = tree.glob(globs);
  let untagged = 0;
  for (const file of files) {
    const code = tree.read(file) ?? '';
    if (testFileFacts(code).tierTags.length > 0) continue;
    untagged++;
    const { tier, because } = classify(code, signals);
    console.log(`${tierTag(tier)}\t${file}${because ? `\t(${because})` : ''}`);
    if (write) {
      const shebang = code.startsWith('#!') ? code.slice(0, code.indexOf('\n') + 1) : '';
      writeFileSync(join(root, file), `${shebang}// @module-tag ${tierTag(tier)}\n${code.slice(shebang.length)}`);
    }
  }
  return { untagged, files: files.length };
}
