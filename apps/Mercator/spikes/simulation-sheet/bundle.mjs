// Bundles a script over the throwaway copy of Mercator's sources; the packages come, read-only, from an installed checkout.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
// bundle.mjs <script> <node_modules> <copy of the sources>
const installed = process.argv[3];
const root = process.argv[4];
const scripts = import.meta.dirname;
const esbuild = createRequire(`${installed}/esbuild/package.json`)('esbuild');
const copies = {
  name: 'copies',
  setup(build) {
    build.onResolve({ filter: /^vitest$/ }, () => ({ path: join(scripts, 'vitest-stub.mjs') }));
    build.onResolve({ filter: /^@mintplayer\/mercator-/ }, ({ path }) => {
      const [, name, ...rest] = path.split('/');
      const folder = `${root}/libs/mercator/${name.replace('mercator-', '')}`;
      const pkg = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
      if (rest.length === 0) return { path: join(folder, pkg.main) };
      const entry = pkg.exports?.[`./${rest.join('/')}`];
      const target = typeof entry === 'string' ? entry : entry?.default ?? entry?.import ?? entry?.types ?? `src/${rest.join('/')}.ts`;
      return { path: join(folder, target) };
    });
  },
};
const result = await esbuild.build({
  entryPoints: [join(scripts, process.argv[2])], outfile: join(scripts, 'bundle', process.argv[2].replace(/\.ts$/, '.mjs')), bundle: true, platform: 'node', format: 'esm', target: 'node24',
  nodePaths: [installed], plugins: [copies], logLevel: 'error', logLimit: 12, sourcemap: false, absWorkingDir: root,
  loader: { '.wasm': 'file', '.dwg': 'file', '.html': 'text', '.scss': 'empty' },
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: true } },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log('bundled', result.errors.length === 0 && existsSync(join(scripts, 'bundle')));
