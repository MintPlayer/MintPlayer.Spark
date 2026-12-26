// ffmpeg in batches: starting a process costs about a second on Windows, so one process handles many files.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BATCH = 40;

const run = (program, args) => new Promise((resolve, reject) => {
    execFile(program, args, { maxBuffer: 1 << 24 }, (error, stdout, stderr) => (error ? reject(new Error(stderr || error.message)) : resolve(stdout)));
});

export const ffmpegVersion = async () => (await run('ffmpeg', ['-version'])).split(/\s+/)[2];

async function inTemp(work) {
    const dir = await mkdtemp(join(tmpdir(), 'bank-'));
    try {
        return await work(dir);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/** Decodes files to mono floats at `rate`; returns them in the order of `files`. */
export async function decodeMany(files, rate) {
    const results = [];
    for (let at = 0; at < files.length; at += BATCH) {
        const batch = files.slice(at, at + BATCH);
        await inTemp(async (dir) => {
            const inputs = batch.flatMap((file) => ['-i', file]);
            const outputs = batch.flatMap((_, i) => ['-map', `${i}:a`, '-f', 'f32le', '-ac', '1', '-ar', String(rate), join(dir, `${i}.raw`)]);
            await run('ffmpeg', ['-v', 'error', ...inputs, ...outputs]);
            for (const i of batch.keys()) {
                const raw = await readFile(join(dir, `${i}.raw`));
                results.push(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)));
            }
        });
    }
    return results;
}

/** Encodes mono buffers ({ pcm, rate }) as Ogg Vorbis at a quality; the same input gives the same bytes. */
export async function encodeVorbis(items, quality) {
    const results = [];
    for (let at = 0; at < items.length; at += BATCH) {
        const batch = items.slice(at, at + BATCH);
        await inTemp(async (dir) => {
            for (const [i, { pcm }] of batch.entries()) await writeFile(join(dir, `${i}.raw`), Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
            const inputs = batch.flatMap(({ rate }, i) => ['-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', join(dir, `${i}.raw`)]);
            const codec = ['-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', String(quality), '-f', 'ogg'];
            const outputs = batch.flatMap((_, i) => ['-map', `${i}:a`, ...codec, join(dir, `${i}.ogg`)]);
            await run('ffmpeg', ['-v', 'error', ...inputs, ...outputs]);
            for (const i of batch.keys()) results.push(new Uint8Array(await readFile(join(dir, `${i}.ogg`))));
        });
    }
    return results;
}
