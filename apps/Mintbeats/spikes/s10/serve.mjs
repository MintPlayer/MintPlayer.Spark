// node apps/Mintbeats/spikes/s10/serve.mjs, from the root of the repository; then http://localhost:5198/ and `await runS10('timing' | 'small' | 'medium')`.
// It needs the worklet (`nx run @mintplayer/music-engine:generate`) and the bank in apps/Mintbeats/.bank.
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import * as esbuild from 'esbuild';

const built = await esbuild.build({ entryPoints: ['apps/Mintbeats/spikes/s10/bench.ts'], bundle: true, format: 'esm', write: false, loader: { '.json': 'json' }, logLevel: 'warning' });
const script = built.outputFiles[0].contents;
const bank = 'apps/Mintbeats/.bank';

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  if (path === '/') return response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>S10</title><body><script type="module" src="/bench.js"></script>');
  if (path === '/bench.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
  const file = path === '/engine.worklet.js' ? 'libs/music/engine/generated/engine.worklet.js' : path.startsWith('/bank/') ? join(bank, normalize(path.slice(6))) : null;
  if (file === null || path.includes('..') || !existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
  createReadStream(file).pipe(response);
}).listen(5198, '127.0.0.1', () => console.log('http://localhost:5198/'));
