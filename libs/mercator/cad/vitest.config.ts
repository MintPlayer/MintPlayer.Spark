import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The sample tests read up to twelve DWG and DXF files each, and the test files run side by side: the entity twin
    // check took 2.6 s alone and 5.5 s beside the DWG object reader's (2026-12-01), past the 5 s default.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      // Repo-relative filenames, as the other workspace packages report them.
      reporter: [['cobertura', { projectRoot: fileURLToPath(new URL('../../..', import.meta.url)) }], 'lcovonly', 'text-summary'],
      include: ['src/**/*.ts'],
      // The Polyglot twin in src/generated is gitignored (it is written by `generate`), so the coverage server can map
      // none of it to a tracked file, and tools/verify-coverage-paths.mjs fails such a path. ng-spark leaves its gs1 twin
      // out the same way.
      exclude: ['src/**/*.test.ts', 'src/**/*.bench.ts', 'src/generated/**'],
    },
  },
});
