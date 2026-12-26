// node libs/music/bank/tools/build.mjs <dataDir> <outDir> [--only gm:0,drums:0] [--jobs 4]
// Fetches the pinned sources into <dataDir>, writes the files the server serves under /bank into <outDir>, and the manifest into src/.
// Run from the repository root. The same inputs, ffmpeg and packages give the same bytes.
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allInstruments } from './jobs.mjs';
import { makeGeneralUser, makeRecorded } from './make.mjs';
import { writeManifest } from './manifest.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [dataDir, outDir] = args.slice(0, 2).map((p) => resolve(p));
if (!args[1]) throw new Error('usage: build.mjs <dataDir> <outDir> [--only ids] [--jobs n]');

const only = option('--only')?.split(',');
const jobs = Math.max(1, Math.min(4, Number(option('--jobs') ?? 4)));
const worker = option('--worker');
const wanted = allInstruments().filter((i) => i.source !== 'synth' && (only === undefined || only.includes(i.id)));
// The workers' reports stay with the sources: the output folder holds only what is served.
const parts = join(dataDir, '.parts');
await mkdir(parts, { recursive: true });
await mkdir(join(outDir, 'instruments'), { recursive: true });

if (worker !== undefined) {
    // The recorded ones take far longer than the presets: dealt out round, they spread over the workers.
    const mine = wanted.filter((_, i) => i % jobs === Number(worker)).sort((a, b) => Number(b.source === 'recording') - Number(a.source === 'recording'));
    for (const instrument of mine) {
        const make = instrument.source === 'recording' ? makeRecorded : makeGeneralUser;
        const report = await make(instrument, dataDir, outDir);
        await writeFile(join(parts, `${instrument.slug}.json`), JSON.stringify(report, null, 1));
        const m = report.medium;
        console.log(instrument.id, m.lufs, 'LUFS peak', m.peak, 'medium', report.variants.medium.bytes, report.variants.medium.decodedBytes, 'small', report.variants.small.bytes, report.variants.small.decodedBytes);
    }
} else {
    const self = fileURLToPath(import.meta.url);
    const codes = await Promise.all(Array.from({ length: jobs }, (_, i) => new Promise((done) => {
        spawn(process.execPath, [self, ...args, '--jobs', String(jobs), '--worker', String(i)], { stdio: 'inherit' }).on('exit', done);
    })));
    if (codes.some((c) => c !== 0)) throw new Error(`a worker failed: ${codes}`);
    await writeManifest(dataDir, outDir);
}
