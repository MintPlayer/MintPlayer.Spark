import { defineConfig } from 'vitest/config';

// Without coverage: the code is generated and never committed, so no report could name a tracked file.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // CI is about ten times slower than a desktop.
    testTimeout: 60_000,
    include: ['src/*.test.ts'],
  },
});
