// The quarantine refusal rules (section 6): one copy, run at config load over the
// working tree, and by `check --base` and `run` against base's rules.
import { QUARANTINE_CAP, QUARANTINE_TAG, type TestFileFacts } from './tiers.js';
import { pathMatches } from './tree.js';

export interface FileFacts {
  file: string;
  facts: TestFileFacts;
}

/** The `never_quarantine` pattern (glob or resolved `module#EXPORT` file) that names `file`, if any. */
const protectingPattern = (file: string, protectedPatterns: readonly string[]) => protectedPatterns.find((p) => pathMatches(file, p));

/** The first file of `file`'s import graph (itself included) that a `never_quarantine_from` glob protects. */
async function reachedProtected(file: string, protectedGlobs: readonly string[], deps: (file: string) => Promise<Set<string>>): Promise<string | undefined> {
  if (protectedGlobs.length === 0) return undefined;
  return [file, ...(await deps(file))].find((f) => protectedGlobs.some((g) => pathMatches(f, g)));
}

/**
 * Is this test file protected from quarantine: named by `never_quarantine`, or its import graph
 * reaches a `never_quarantine_from` glob? The one test the refusals and the report share.
 */
export async function isProtected(
  file: string,
  rules: { protectedPatterns: readonly string[]; neverQuarantineGlobs: readonly string[] },
  deps: (file: string) => Promise<Set<string>>,
): Promise<boolean> {
  return protectingPattern(file, rules.protectedPatterns) !== undefined || (await reachedProtected(file, rules.neverQuarantineGlobs, deps)) !== undefined;
}

/** A quarantine tag in a file that `never_quarantine` (globs and resolved `module#EXPORT` files) matches. */
export function protectedUseProblems(entries: readonly FileFacts[], protectedPatterns: readonly string[]): string[] {
  const problems: string[] = [];
  for (const { file, facts } of entries) {
    const usesQuarantine = facts.quarantineUses > 0 || facts.moduleTags.includes(QUARANTINE_TAG);
    const pattern = usesQuarantine ? protectingPattern(file, protectedPatterns) : undefined;
    if (pattern !== undefined) {
      problems.push(`${file}: carries the quarantine tag but never_quarantine protects it (${pattern}); fix the test instead`);
    }
  }
  return problems;
}

/**
 * A quarantined test whose file's import graph reaches a `never_quarantine_from`
 * glob (section 6, in `run` only). Only files with a quarantined test are walked.
 */
export async function importGraphProblems(
  entries: readonly FileFacts[],
  protectedGlobs: readonly string[],
  keys: readonly string[],
  deps: (file: string) => Promise<Set<string>>,
): Promise<string[]> {
  const problems: string[] = [];
  for (const { file, facts } of entries) {
    if (facts.quarantineUses === 0) continue;
    const reached = await reachedProtected(file, protectedGlobs, deps);
    if (reached !== undefined) {
      problems.push(`${file}: carries the quarantine tag but its import graph reaches ${reached}, which never_quarantine_from (${keys.join(', ')}) protects; fix the test instead`);
    }
  }
  return problems;
}

/**
 * Every refusal against one rules set (base's, for `check --base` and `run`):
 * the glob, `module#EXPORT` and cap refusals, then the import-graph refusal.
 * A graph that cannot be read refuses rather than skips, and only when a test is quarantined.
 */
export async function refusalsAgainst(
  entries: readonly FileFacts[],
  rules: { protectedPatterns: readonly string[]; neverQuarantineGlobs: readonly string[]; neverQuarantineFrom: readonly string[] },
  deps: (file: string) => Promise<Set<string>>,
): Promise<string[]> {
  const problems = quarantineProblems(entries, rules.protectedPatterns);
  try {
    problems.push(...(await importGraphProblems(entries, rules.neverQuarantineGlobs, rules.neverQuarantineFrom, deps)));
  } catch (err) {
    problems.push(`quarantine: cannot read the import graph of a quarantined test (${(err as Error).message}); refusing`);
  }
  return problems;
}

/** Every quarantine refusal over a repo's full test file set. */
export function quarantineProblems(entries: readonly FileFacts[], protectedPatterns: readonly string[]): string[] {
  const problems: string[] = [];
  for (const { file, facts } of entries) {
    if (facts.moduleTags.includes(QUARANTINE_TAG)) {
      problems.push(`${file}: @module-tag quarantine quarantines the whole file; tag the one flaky test with { tags: ['quarantine'] }`);
    }
  }
  problems.push(...protectedUseProblems(entries, protectedPatterns));
  const total = entries.reduce((n, e) => n + e.facts.quarantineUses, 0);
  if (total > QUARANTINE_CAP) {
    const where = entries.filter((e) => e.facts.quarantineUses > 0).map((e) => `${e.file} (${e.facts.quarantineUses})`);
    problems.push(`quarantine: ${total} quarantined tests, at most ${QUARANTINE_CAP} per repo: ${where.join(', ')}`);
  }
  return problems;
}
