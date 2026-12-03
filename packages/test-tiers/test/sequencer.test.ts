// TierSequencer: tier projects keep vitest's base file order (cache, duration, size)
// with no project-name grouping, so adopting tiers does not change which files run together.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { TestSpecification, Vitest } from 'vitest/node';
import { BaseSequencer } from 'vitest/node';
import { defineTierProjects } from '../src/define.js';
import { TierSequencer } from '../src/sequencer.js';
import { fast, fixture, output, RULES, tagLine, vitest } from './helpers.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

interface FakeFile { file: string; tier: string; size?: number; duration?: number; failed?: boolean; groupOrder?: number }

/** A ctx and specs shaped like vitest's: the cache keys `<project>:<file>`, as BaseSequencer reads it. */
function specsFor(files: FakeFile[], projectName: (f: FakeFile) => string) {
  const byKey = new Map(files.map((f) => [`${projectName(f)}:${f.file}`, f]));
  const ctx = {
    config: { root: '/repo' },
    cache: {
      getFileTestResults: (key: string) => {
        const f = byKey.get(key);
        return f?.duration === undefined ? undefined : { duration: f.duration, failed: !!f.failed };
      },
      getFileStats: (key: string) => {
        const f = byKey.get(key);
        return f?.size === undefined ? undefined : { size: f.size };
      },
    },
  } as unknown as Vitest;
  const projects = new Map<string, unknown>();
  const project = (name: string, groupOrder: number) => {
    const key = `${name}#${groupOrder}`;
    if (!projects.has(key)) projects.set(key, { name, config: { sequence: { groupOrder }, isolate: true } });
    return projects.get(key);
  };
  const specs = files.map((f) => ({ moduleId: `/repo/${f.file}`, project: project(projectName(f), f.groupOrder ?? 0) }) as unknown as TestSpecification);
  return { ctx, specs };
}

const order = (specs: TestSpecification[]) => specs.map((s) => s.moduleId.slice('/repo/'.length));

/** The project-blind base order: vitest's own BaseSequencer with every file in one project. */
async function baseOrder(files: FakeFile[]) {
  const { ctx, specs } = specsFor(files, () => '');
  return order(await new BaseSequencer(ctx).sort(specs));
}

async function tierOrder(files: FakeFile[]) {
  const { ctx, specs } = specsFor(files, (f) => `tier-${f.tier}`);
  return order(await new TierSequencer(ctx).sort(specs));
}

// Name grouping would run tier-browser, then tier-fast, then tier-integration: the
// largest (cold) or slowest (warm) file, an integration one, would run last.
const COLD: FakeFile[] = [
  { file: 'tests/b1.test.ts', tier: 'browser', size: 30 },
  { file: 'tests/b2.test.ts', tier: 'browser', size: 10 },
  { file: 'tests/f1.test.ts', tier: 'fast', size: 50 },
  { file: 'tests/f2.test.ts', tier: 'fast', size: 20 },
  { file: 'tests/f3.test.ts', tier: 'fast', size: 5 },
  { file: 'tests/i1.test.ts', tier: 'integration', size: 900 },
  { file: 'tests/i2.test.ts', tier: 'integration', size: 40 },
  { file: 'tests/new.test.ts', tier: 'fast' },
];

describe('TierSequencer.sort', () => {
  it('with 3 tier projects and a cold cache, equals the project-blind base order (unknown first, then largest first)', async () => {
    const tiers = await tierOrder(COLD);
    expect(tiers).toEqual(await baseOrder(COLD));
    expect(tiers.slice(0, 2)).toEqual(['tests/new.test.ts', 'tests/i1.test.ts']);
  });

  it('with a warm cache, equals the project-blind base order (failed first, then longest first)', async () => {
    const warm = COLD.map((f, i) => ({ ...f, duration: f.tier === 'integration' ? 5000 + i : 100 + i, failed: f.file === 'tests/b2.test.ts' }));
    const tiers = await tierOrder(warm);
    expect(tiers).toEqual(await baseOrder(warm));
    expect(tiers.slice(0, 3)).toEqual(['tests/b2.test.ts', 'tests/i2.test.ts', 'tests/i1.test.ts']);
  });

  it('still honours sequence.groupOrder before everything else', async () => {
    const grouped = COLD.map((f) => ({ ...f, groupOrder: f.tier === 'integration' ? 1 : 0 }));
    const tiers = await tierOrder(grouped);
    expect(tiers.slice(-2)).toEqual(['tests/i1.test.ts', 'tests/i2.test.ts']);
    expect(tiers).toEqual(await baseOrder(grouped));
  });
});

describe('TierSequencer.shard', () => {
  it("is vitest's own sharding: each shard holds the files BaseSequencer gives it", async () => {
    const { ctx, specs } = specsFor(COLD, (f) => `tier-${f.tier}`);
    const shards = await Promise.all([1, 2].map(async (index) => {
      const sharded = { ...ctx, config: { root: '/repo', shard: { index, count: 2 } } } as unknown as Vitest;
      const tiers = order(await new TierSequencer(sharded).shard(specs));
      expect(tiers).toEqual(order(await new BaseSequencer(sharded).shard(specs)));
      return tiers;
    }));
    expect(shards.flat().sort()).toEqual(order(specs).sort());
  });
});

describe('defineTierProjects sequence options', () => {
  const dir = fixture({ '.agents/pipeline.yaml': RULES, 'tests/unit.test.ts': fast() });
  made.push(dir);
  const define = (sequence?: object) => defineTierProjects({ root: dir, include: ['tests/**/*.test.ts'], ...(sequence ? { sequence } : {}) });

  it('installs the tier sequencer by default', () => {
    expect(define().sequence).toEqual({ sequencer: TierSequencer });
  });

  it('keeps the adopter\'s own sequence options next to the tier sequencer', () => {
    expect(define({ hooks: 'list', groupOrder: 2 }).sequence).toEqual({ sequencer: TierSequencer, hooks: 'list', groupOrder: 2 });
  });

  it('lets an adopter\'s own sequencer or shuffle win: the tier sequencer is not installed', () => {
    class Mine extends BaseSequencer {}
    expect(define({ sequencer: Mine }).sequence).toEqual({ sequencer: Mine });
    expect(define({ shuffle: true }).sequence).toEqual({ shuffle: true });
    expect(define({ shuffle: { files: true, tests: false } }).sequence).toEqual({ shuffle: { files: true, tests: false } });
  });
});

describe('a real vitest run with tier projects', () => {
  const log = (name: string) => `import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.ORDER_LOG!, '${name}\\n');\n`;
  const dir = fixture({
    '.agents/pipeline.yaml': RULES,
    'vitest.config.ts': `import { defineConfig } from 'vitest/config';
import { defineTierProjects } from '@krelkor/test-tiers';
export default defineConfig({
  test: { fileParallelism: false, ...defineTierProjects({ root: import.meta.dirname, include: ['tests/**/*.test.ts'] }) },
});
`,
    'tests/browser.test.ts': tagLine('tier-browser') + log('browser') + fast('b').split('\n').slice(1).join('\n'),
    'tests/fast.test.ts': fast('f') + log('fast'),
    'tests/heavy.test.ts': tagLine('tier-integration') + log('heavy') + fast('h').split('\n').slice(1).join('\n') + `// ${'padding '.repeat(2000)}\n`,
  });
  made.push(dir);
  const run = (name: string, args: string[] = []) => {
    const orderLog = join(dir, `${name}.log`);
    const r = vitest(dir, ['run', '--no-cache', ...args], { ORDER_LOG: orderLog });
    expect(r.status, output(r)).toBe(0);
    return readFileSync(orderLog, 'utf8').trim().split('\n');
  };

  it('runs the largest file first even though its tier sorts last by name', () => {
    expect(run('order')[0]).toBe('heavy');
  });

  it('shards with vitest\'s own sharding: the shards together run every file once', () => {
    expect([...run('shard-1', ['--shard=1/2']), ...run('shard-2', ['--shard=2/2'])].sort()).toEqual(['browser', 'fast', 'heavy']);
  });
});
