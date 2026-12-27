// Bundles the worklet into one ES module, which the app imports with `{ loader: 'file' }` (docs/mintbeats_PRD.md §7.1 S1). `--watch` rebuilds on every change.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const library = fileURLToPath(new URL('..', import.meta.url));
const options = {
  absWorkingDir: library,
  entryPoints: ['src/worklet/engine.worklet.ts'],
  outfile: 'generated/engine.worklet.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  // The licences of the code that was ported ask that their text goes along.
  footer: { js: `/*!\n${await readFile(new URL('../NOTICE.md', import.meta.url), 'utf8')}*/` },
  logLevel: 'info',
};

await mkdir(new URL('../generated/', import.meta.url), { recursive: true });
// What the app's import of the file is: its address.
await writeFile(new URL('../generated/engine.worklet.d.ts', import.meta.url), 'declare const url: string;\nexport default url;\n');

if (process.argv.includes('--watch')) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
