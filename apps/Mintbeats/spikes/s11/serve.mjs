// node apps/Mintbeats/spikes/s11/serve.mjs, from the root of the repository; then http://localhost:5198/. See README.md.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import * as esbuild from 'esbuild';

const here = 'apps/Mintbeats/spikes/s11';
const built = await esbuild.build({ entryPoints: [`${here}/measure.ts`], bundle: true, format: 'esm', write: false, loader: { '.json': 'json' }, logLevel: 'warning' });
const script = built.outputFiles[0].contents;
const bank = 'apps/Mintbeats/.bank';
const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>S11</title>
<body style="font: 1rem/1.6 system-ui; max-width: 45rem; margin: 2rem auto; padding: 0 1rem">
<h1>Recording test (S11)</h1>
<p><b>Your device:</b> use the speakers, not a headset, at a normal volume. Eight clicks play four times. It takes about 25 seconds. Nothing is stored or sent.</p>
<p><button id="device">Test my microphone and speakers</button></p>
<p>Without microphone or speakers: <button id="inside">The method</button> <button id="storage">Storage</button></p>
<pre style="white-space: pre-wrap; background: #eee; color: #111; padding: 1rem"></pre>
<script type="module" src="/measure.js"></script>`;

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  if (path === '/') return response.writeHead(200, { 'content-type': 'text/html' }).end(page);
  if (path === '/measure.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
  if (path === '/flac' && request.method === 'POST') {
    // From memory to memory: no file is written. The browser reads no answer before it has sent everything, so the answer waits for that.
    const sent = [];
    request.on('data', (part) => sent.push(part));
    request.on('end', () => {
      const flac = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0', '-c:a', 'flac', '-f', 'flac', 'pipe:1'], { stdio: ['pipe', 'pipe', 'inherit'] });
      flac.on('error', () => response.writeHead(500).end());
      flac.stdout.pipe(response);
      flac.stdin.end(Buffer.concat(sent));
    });
    return;
  }
  const file = path === '/engine.worklet.js' ? 'libs/music/engine/generated/engine.worklet.js'
    : path === '/recorder.worklet.js' ? `${here}/recorder.worklet.js`
    : path.startsWith('/bank/') ? join(bank, normalize(path.slice(6))) : null;
  if (file === null || path.includes('..') || !existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
  createReadStream(file).pipe(response);
}).listen(5198, '127.0.0.1', () => console.log('http://localhost:5198/'));
