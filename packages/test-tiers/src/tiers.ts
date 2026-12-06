// The tier rules: names, the tag line, the quarantine tag and its cap, and the
// default signals. One copy for every repo; repos add only data (`signals`).

export const TIERS = ['fast', 'integration', 'browser'] as const;
export type Tier = (typeof TIERS)[number];

export const tierTag = (tier: Tier): `tier-${Tier}` => `tier-${tier}`;
export const QUARANTINE_TAG = 'quarantine';
/** At most this many quarantined tests per repo at once. */
export const QUARANTINE_CAP = 5;
/** The rules file, relative to the root the vitest config passes. */
export const RULES_FILE = '.agents/pipeline.yaml';
/** vitest's default `include` (4.1.x `defaultInclude`). */
export const DEFAULT_INCLUDE = ['**/*.{test,spec}.?(c|m)[jt]s?(x)'];

/** vitest's own `@module-tag` regex (4.1.x `detectCodeBlock`), so the loader and vitest read the same tags. */
const MODULE_TAG = /(\/\/|\*)\s*@module-tag\s+([\w\-/]+)\b/g;

/** Test-level quarantine tag uses: `tags: 'quarantine'` or `tags: [..., 'quarantine', ...]`. */
const QUARANTINE_USE = /\btags\s*:\s*(?:\[[^\]]*?(['"`])quarantine\1[^\]]*\]|(['"`])quarantine\2)/g;

export interface Signal {
  readonly label: string;
  readonly test: (code: string) => boolean;
}

const importOf = (pattern: string) => new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\brequire\\s*\\(\\s*|\\bimport\\s+)(['"])${pattern}\\1`);

/** Signals every repo gets: code that cannot be in-process fast. */
export const DEFAULT_SIGNALS: Record<'integration' | 'browser', Signal[]> = {
  integration: [
    { label: 'a node:child_process import', test: (c) => importOf('(?:node:)?child_process').test(c) },
    { label: 'new ESLint(', test: (c) => c.includes('new ESLint(') },
  ],
  browser: [{ label: 'a Playwright or Chromium import', test: (c) => importOf('[^\'"]*(?:playwright|chromium)[^\'"]*').test(c) }],
};

/** A repo signal name: an identifier matches as a whole word, anything else as a substring. */
export function namedSignal(name: string): Signal {
  if (/^[A-Za-z_$][\w$]*$/.test(name)) {
    const re = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`);
    return { label: name, test: (c) => re.test(c) };
  }
  return { label: name, test: (c) => c.includes(name) };
}

export interface TestFileFacts {
  /** Every `@module-tag` name in the file. */
  moduleTags: string[];
  /** The `tier-*` module tags. */
  tierTags: string[];
  /** Test-level quarantine tag uses. */
  quarantineUses: number;
}

export function testFileFacts(code: string): TestFileFacts {
  const moduleTags = [...code.matchAll(MODULE_TAG)].map((m) => m[2]!);
  return {
    moduleTags,
    tierTags: moduleTags.filter((t) => t.startsWith('tier-')),
    quarantineUses: [...code.matchAll(QUARANTINE_USE)].length,
  };
}

/** The tier a tag names, or undefined for an unknown `tier-*` tag. */
export function tierOfTag(tag: string): Tier | undefined {
  return TIERS.find((t) => tierTag(t) === tag);
}

/** The tier a test file's source declares: exactly one known `tier-*` module tag, else undefined. */
export function tierOfSource(code: string): Tier | undefined {
  const tags = testFileFacts(code).tierTags;
  return tags.length === 1 ? tierOfTag(tags[0]!) : undefined;
}

/** The repo's signals plus the defaults, per non-fast tier. */
export function signalsFor(repo: { integration?: readonly string[]; browser?: readonly string[] } | undefined): Record<'integration' | 'browser', Signal[]> {
  return {
    integration: [...DEFAULT_SIGNALS.integration, ...(repo?.integration ?? []).map(namedSignal)],
    browser: [...DEFAULT_SIGNALS.browser, ...(repo?.browser ?? []).map(namedSignal)],
  };
}

/** The tier the signals propose for a file: browser beats integration beats fast. */
export function classify(code: string, signals: Record<'integration' | 'browser', Signal[]>): { tier: Tier; because?: string } {
  const browser = signals.browser.find((s) => s.test(code));
  if (browser) return { tier: 'browser', because: browser.label };
  const integration = signals.integration.find((s) => s.test(code));
  if (integration) return { tier: 'integration', because: integration.label };
  return { tier: 'fast' };
}
