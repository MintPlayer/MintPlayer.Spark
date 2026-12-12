// Spike S13 (docs/mercator_PRD.md §5): our TypeScript DWG reader (libs/mercator/cad) on a large DWG, in Node's V8, for
// the numbers a browser worker does not give: the peak heap and the smallest heap the read fits in.
//
//   node apps/Mercator/spikes/s13/bench.mjs <file.dwg> [--runs 3] [--lib <index.ts>] [--no-search]
//
// 1. Bundles the library (`--lib`, default libs/mercator/cad/src/index.ts) with esbuild into a temporary directory.
// 2. Reads the file `--runs` times in a child process with --trace-gc: each read's milliseconds, the largest heap a
//    GC found in use, and the process's peak RSS.
// 3. Bisects --max-old-space-size between 64 and 4096 MB to the smallest heap a single read succeeds in (to 16 MB).
//
// The drawing comes from apps/Mercator/Mercator.Tests/Acad/S13Drawing.cs.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
// The first argument that is neither an option nor the value of --runs or --lib.
const file = args.find((a, i) => !a.startsWith('--') && !['--runs', '--lib'].includes(args[i - 1]));
if (!file) {
  console.error('Usage: node bench.mjs <file.dwg> [--runs 3] [--lib <index.ts>] [--no-search]');
  process.exit(2);
}
const runs = Number(option('--runs', '3'));
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const lib = resolve(option('--lib', join(repo, 'libs/mercator/cad/src/index.ts')));

const work = mkdtempSync(join(tmpdir(), 'mercator-s13-'));
try {
  const bundle = join(work, 'cad.mjs');
  execFileSync(process.execPath, [join(repo, 'node_modules/esbuild/bin/esbuild'), lib, '--bundle', '--format=esm', '--platform=node', `--outfile=${bundle}`], { stdio: 'inherit' });
  const child = join(work, 'read.mjs');
  writeFileSync(
    child,
    `import { readFileSync, writeFileSync } from 'node:fs';
import { readDwg } from ${JSON.stringify('./cad.mjs')};
const bytes = readFileSync(process.argv[2]);
const readMs = [];
let entities = 0;
let errors = 0;
for (let run = 0; run < Number(process.argv[3]); run++) {
  const started = performance.now();
  const { document, notifications } = readDwg(bytes);
  readMs.push(Math.round(performance.now() - started));
  entities = 0;
  for (const record of document.blockRecords.entries()) entities += record.entities.length;
  errors = notifications.filter((n) => n.type === 3).length;
}
const memory = process.memoryUsage();
// To a file: --trace-gc's lines come from other threads and would interleave with a line on stdout.
writeFileSync(process.argv[4], JSON.stringify({ readMs, entities, errors, heapUsedMB: Math.round(memory.heapUsed / 1048576), peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024) }));
`,
  );

  const output = join(work, 'result.json');
  const read = (flags, count) => {
    rmSync(output, { force: true });
    return spawnSync(process.execPath, [...flags, child, resolve(file), String(count), output], { encoding: 'utf8', maxBuffer: 1 << 28 });
  };

  const traced = read(['--trace-gc'], runs);
  if (traced.status !== 0 || !existsSync(output)) {
    console.error(`The traced read failed: status ${traced.status}, signal ${traced.signal}, ${traced.error?.message ?? 'no spawn error'}`);
    console.error(traced.stderr.slice(-2000) || traced.stdout.slice(-2000));
    process.exit(1);
  }
  let peakGcMB = 0;
  for (const match of traced.stdout.matchAll(/: (?:Scavenge|Mark-Compact|Minor Mark-Sweep|Mark-Sweep)[^\d]*([\d.]+) \(/g)) {
    peakGcMB = Math.max(peakGcMB, Number(match[1]));
  }
  const result = { file, ...JSON.parse(readFileSync(output, 'utf8')), peakGcHeapMB: Math.round(peakGcMB), node: process.version };

  if (!args.includes('--no-search')) {
    let low = 64;
    let high = 4096;
    while (high - low > 16) {
      const middle = Math.round((low + high) / 2);
      const attempt = read([`--max-old-space-size=${middle}`], 1);
      if (attempt.status === 0) high = middle;
      else low = middle;
    }
    result.minOldSpaceMB = high;
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  rmSync(work, { recursive: true, force: true });
}
