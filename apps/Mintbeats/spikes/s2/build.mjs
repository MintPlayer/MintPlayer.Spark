// node build.mjs [--serve [port]] [--sizes]
// The page is built into the system's temp folder, never next to the sources.
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(tmpdir(), 'mintbeats-s2', 'site');
const common = { bundle: true, format: 'esm', minify: true, target: 'es2022', logLevel: 'warning' };

mkdirSync(site, { recursive: true });
await build({ ...common, entryPoints: [join(here, 'src/main.ts')], outfile: join(site, 'main.js'), sourcemap: true });
copyFileSync(join(here, 'index.html'), join(site, 'index.html'));
console.log('built', site);

if (process.argv.includes('--sizes')) {
  const kb = (n) => `${(n / 1024).toFixed(0)} KiB`;
  const used = 'Accidental,Beam,ClefNote,Curve,Dot,Element,Formatter,Fraction,Renderer,Stave,StaveConnector,StaveNote,StaveTie,Tuplet,Voice,VexFlow';
  const measure = async (label, contents) => {
    const out = await build({ ...common, stdin: { contents, resolveDir: here, loader: 'js' }, write: false });
    const code = out.outputFiles[0].contents;
    console.log(label.padEnd(44), 'min', kb(code.length), '| gzip', kb(gzipSync(code, { level: 9 }).length),
      '| brotli', kb(brotliCompressSync(code).length));
  };
  for (const [entry, note] of [['vexflow', 'Bravura, Petaluma, Gonville, text fonts'], ['vexflow/bravura', 'Bravura + Academico inside'], ['vexflow/core', 'no fonts']]) {
    await measure(`${entry} (${note.split(',')[0]})`, `export * from '${entry}';`);
    await measure(`${entry}, only the spike's imports`, `export {${used}} from '${entry}';`);
  }
  await measure('the whole spike page', `import '${join(here, 'src/main.ts').replaceAll('\\', '/')}';`);
  const fonts = join(here, 'node_modules/vexflow/build/esm/src/fonts');
  for (const name of ['bravura', 'academico', 'academicobold']) {
    const bytes = Buffer.from(/base64,([^'"]+)/.exec(readFileSync(join(fonts, `${name}.js`), 'utf8'))[1], 'base64');
    console.log(`embedded ${name} woff2 as a file`.padEnd(44), kb(bytes.length));
  }
}

if (process.argv.includes('--serve')) {
  const port = Number(process.argv[process.argv.indexOf('--serve') + 1]) || 5199;
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.map': 'application/json' };
  createServer((request, response) => {
    const path = normalize(new URL(request.url, 'http://localhost').pathname).replace(/^[\\/]+/, '') || 'index.html';
    const file = join(site, path);
    if (!file.startsWith(site) || !existsSync(file)) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': types[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(response);
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
}
