import angular from '@analogjs/vite-plugin-angular';
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [angular()],
  resolve: {
    alias: [
      // Mirror tsconfig.base.json paths so source files can use the package-style imports
      // they ship with (e.g. `@mintplayer/ng-spark/services`).
      { find: /^@mintplayer\/ng-spark\/(.+)$/, replacement: path.join(root, '$1', 'index.ts') },
      { find: '@mintplayer/ng-spark', replacement: path.join(root, 'src/public-api.ts') },
    ],
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    include: ['**/*.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/out-tsc/**'],
    coverage: {
      provider: 'v8',
      // Repo-relative filenames. Left at its default (this package), cobertura writes
      // `pipes/src/translate-key.pipe.ts`, a tail auth/pipes shares, so a resolver
      // that ignores <source> cannot tell the two files apart.
      reporter: [['cobertura', { projectRoot: path.resolve(root, '../../..') }], 'text'],
      reportsDirectory: './coverage',
      // Every shipped source counts, not only what some spec happened to
      // import: a file no test touches is 0% covered, not invisible.
      //
      // `include` is what does that. Vitest 4 REMOVED `coverage.all` -- setting an
      // explicit `include` is the replacement ("by default only files covered by
      // tests are included"). An `all: true` here was dead config that also failed
      // `tsc --noEmit`, and it was easy to mistake for the thing making this work.
      include: ['**/src/**/*.ts'],
      // test-utils.ts (src/ and auth/src/) is spec scaffolding, not shipped source.
      // scanning/src/gs1 is the GS1 core's TypeScript twin, generated from MintPlayer.Spark.Gs1's .pg sources and
      // gitignored: its paths resolve to no tracked file, so the coverage upload refuses them
      // (tools/verify-coverage-paths.mjs). Its coverage is the .pg source's, measured on the C# side.
      exclude: ['**/*.spec.ts', '**/test-setup.ts', '**/test-utils.ts', '**/public-api.ts', '**/*.d.ts', '**/index.ts', '**/dist/**', '**/node_modules/**', '**/scanning/src/gs1/**'],
    },
  },
});
