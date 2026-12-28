import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // CI is about ten times slower than a desktop, with coverage on.
    testTimeout: 30_000,
    include: ['src/**/*.test.ts'],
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
