// One in-process vitest session over the repo's own config: the test files it
// resolves, its setup closures, and the import graph of any file. `plan` and
// `run` read the graph through here only. The graph is vitest's internal
// `getTestDependencies` (the walk `--changed` uses); when it is missing or
// throws, callers plan everything (`graph-error`, section 5 step 9).
import { isAbsolute, relative, resolve, sep } from 'node:path';

type Vitest = Awaited<ReturnType<(typeof import('vitest/node'))['createVitest']>>;
type Project = Vitest['projects'][number];
type Spec = ReturnType<Project['createSpecification']>;

export class GraphError extends Error {}

export interface Session {
  /** Test files the config resolves, repo-relative, sorted. */
  testFiles: string[];
  /** Repo-relative `setupFiles` and `globalSetup` of every project. */
  setupFiles: string[];
  /** Repo-relative files `file` imports, transitively (node_modules excluded), not counting `file`. */
  deps(file: string): Promise<Set<string>>;
  close(): Promise<void>;
}

export async function openSession(root: string): Promise<Session> {
  const { createVitest } = await import('vitest/node');
  const vitest = await createVitest('test', { root, run: true, watch: false }, {}, {});
  const rel = (abs: string) => relative(root, abs).split(sep).join('/');
  try {
    const specs = await vitest.globTestSpecifications();
    const testFiles = [...new Set(specs.map((s) => rel(s.moduleId)))].sort();
    const setupFiles = new Set<string>();
    for (const project of vitest.projects) {
      const { setupFiles: setup, globalSetup } = project.config;
      for (const f of [...setup, ...(Array.isArray(globalSetup) ? globalSetup : globalSetup ? [globalSetup] : [])]) {
        setupFiles.add(rel(isAbsolute(f) ? f : resolve(root, f)));
      }
    }
    const internal = (vitest as unknown as { specifications?: { getTestDependencies?: (spec: Spec) => Promise<Set<string>> } }).specifications;
    const getDeps = internal?.getTestDependencies?.bind(internal);
    const cache = new Map<string, Promise<Set<string>>>();
    const deps = (file: string) => {
      let hit = cache.get(file);
      if (!hit) {
        hit = (async () => {
          if (!getDeps) throw new GraphError('vitest has no getTestDependencies');
          const abs = resolve(root, file);
          const owner = vitest.projects.find((p) => vitest.getModuleSpecifications(abs).some((s) => s.project === p)) ?? vitest.projects[0];
          if (!owner) throw new GraphError('vitest resolved no project');
          try {
            const found = await getDeps(owner.createSpecification(abs));
            return new Set([...found].map(rel).filter((f) => !f.startsWith('..')));
          } catch (err) {
            throw new GraphError(`import graph of ${file}: ${(err as Error).message}`);
          }
        })();
        cache.set(file, hit);
      }
      return hit;
    };
    return { testFiles, setupFiles: [...setupFiles].sort(), deps, close: () => vitest.close() };
  } catch (err) {
    await vitest.close();
    throw err;
  }
}
