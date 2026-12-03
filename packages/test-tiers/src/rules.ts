// Reading the rules file's `test_tiers` section from a tree. A missing file or
// section is a failure naming the path or key, never a skip (agy2-4, agy3-5).
import { parse } from 'yaml';
import { type Checked, checkTestTiers } from './schema.js';
import { RULES_FILE } from './tiers.js';
import type { Tree } from './tree.js';

export function loadTestTiers(tree: Tree): Checked {
  const where = `${tree.label}/${RULES_FILE}`;
  const text = tree.read(RULES_FILE);
  if (text === undefined) return { problems: [`${where}: not found; the test-tiers loader requires the rules file with a test_tiers section`], missing: true };
  let rules: unknown;
  try {
    rules = parse(text);
  } catch (err) {
    return { problems: [`${where}: not valid YAML: ${(err as Error).message.split('\n')[0]}`] };
  }
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return { problems: [`${where}: not a YAML mapping`] };
  const record = rules as Record<string, unknown>;
  if (!('test_tiers' in record)) return { problems: [`${where}: test_tiers: missing; the test-tiers loader requires this section`], missing: true };
  const checked = checkTestTiers(record.test_tiers, tree, record);
  return { ...checked, problems: checked.problems.map((p) => `${where}: ${p}`) };
}
