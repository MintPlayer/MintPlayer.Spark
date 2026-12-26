// ffmpeg in batches: starting a process costs about a second on Windows, so one process handles many files.
import { execFile } from "node:child_process";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wavToAudio } from "spessasynth_core";

const ffmpeg = (args) => new Promise((resolve, reject) => {
    execFile("ffmpeg", ["-v", "error", ...args], { maxBuffer: 1 << 24 }, (e, _, stderr) => (e ? reject(new Error(stderr || e.message)) : resolve()));
});

async function inTemp(work) {
    const dir = await mkdtemp(join(tmpdir(), "s4-"));
    try {
        return await work(dir);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/** The sample rate from the file's header (FLAC STREAMINFO or WAV). */
export async function sampleRate(file) {
    if (!file.endsWith(".flac")) return wavToAudio(await readFile(file)).sampleRate;
    const handle = await open(file);
    const head = Buffer.alloc(22);
    await handle.read(head, 0, 22, 0);
    await handle.close();
    return (head[18] << 12) | (head[19] << 4) | (head[20] >> 4);
}

const cache = new Map();
const BATCH = 40;

/** Decodes files to planar floats at `rate` (their own rate when undefined), remembering the result. */
export async function decodeMany(files, channels, rate) {
    const missing = [...new Set(files)].filter((f) => !cache.has(`${f}|${channels}|${rate}`));
    for (let at = 0; at < missing.length; at += BATCH) {
        const batch = missing.slice(at, at + BATCH);
        await inTemp(async (dir) => {
            const outputs = batch.flatMap((_, i) => ["-map", `${i}:a`, "-f", "f32le", "-ac", String(channels), ...(rate ? ["-ar", String(rate)] : []), join(dir, `${i}.raw`)]);
            await ffmpeg([...batch.flatMap((f) => ["-i", f]), ...outputs]);
            for (const [i, file] of batch.entries()) {
                const raw = await readFile(join(dir, `${i}.raw`));
                const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
                const data = Array.from({ length: channels }, (_, c) => {
                    const out = new Float32Array(all.length / channels);
                    for (let k = 0; k < out.length; k++) out[k] = all[k * channels + c];
                    return out;
                });
                cache.set(`${file}|${channels}|${rate}`, { data, rate: rate ?? (await sampleRate(file)) });
            }
        });
    }
}

export async function decode(file, channels, rate) {
    await decodeMany([file], channels, rate);
    return cache.get(`${file}|${channels}|${rate}`);
}

/** Encodes mono float buffers ({ pcm, rate }) with the given ffmpeg output arguments; returns one buffer each. */
export async function encodeMany(items, codec) {
    const results = [];
    for (let at = 0; at < items.length; at += BATCH) {
        const batch = items.slice(at, at + BATCH);
        await inTemp(async (dir) => {
            for (const [i, { pcm }] of batch.entries()) await writeFile(join(dir, `${i}.raw`), Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
            const inputs = batch.flatMap(({ rate }, i) => ["-f", "f32le", "-ar", String(rate), "-ac", "1", "-i", join(dir, `${i}.raw`)]);
            const outputs = batch.flatMap((_, i) => ["-map", `${i}:a`, "-fflags", "+bitexact", "-flags:a", "+bitexact", ...codec, join(dir, `${i}.ogg`)]);
            await ffmpeg([...inputs, ...outputs]);
            for (const i of batch.keys()) results.push(await readFile(join(dir, `${i}.ogg`)));
        });
    }
    return results;
}
