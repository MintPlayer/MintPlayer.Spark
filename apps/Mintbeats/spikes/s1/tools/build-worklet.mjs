// Bundles the worklet into one ES module for the `with { loader: 'file' }` import. esbuild comes with @angular/build.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/engine/engine.worklet.ts'],
  outfile: 'src/generated/engine.worklet.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
});
