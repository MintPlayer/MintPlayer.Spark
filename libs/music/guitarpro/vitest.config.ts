import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // A file at the limits is long work, takes about ten times as long on CI, where coverage counts every line.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      // Repo-relative filenames, as the other workspace packages report them.
      reporter: [['cobertura', { projectRoot: fileURLToPath(new URL('../../..', import.meta.url)) }], 'lcovonly', 'text-summary'],
      include: ['src/**/*.ts'],
      // The Polyglot twin is written by `generate` and gitignored, so no coverage of it can be mapped to a tracked file.
      exclude: ['src/**/*.test.ts', 'src/testing/**', 'src/generated/**'],
    },
  },
});
