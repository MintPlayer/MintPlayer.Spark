import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // The autorouter's tests only calculate, and CI's computers differ by a factor of three: one that took 2.3 to 4.4 s took 6.6 on #963.
    testTimeout: 30_000,
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // Repo-relative filenames, as the other workspace packages report them.
      reporter: [['cobertura', { projectRoot: fileURLToPath(new URL('../../..', import.meta.url)) }], 'lcovonly', 'text-summary'],
      include: ['src/**/*.ts'],
      // The Polyglot twin in src/generated is gitignored (it is written by `generate`), so the coverage server can map none of it
      // to a tracked file, as in the CAD library.
      exclude: ['src/**/*.test.ts', 'src/generated/**'],
    },
  },
});
