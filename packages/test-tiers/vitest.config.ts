import { defineConfig } from 'vitest/config';

// The package's own tests. Fixture repos under test/.tmp are run by nested vitest
// processes, never collected here.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/.tmp/**', '**/node_modules/**'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
