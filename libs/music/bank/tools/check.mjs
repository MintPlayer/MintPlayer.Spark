// node libs/music/bank/tools/check.mjs <outDir> [report.json] — renders the built files through the engine and measures them:
// every program and drum note sounds, nothing clips, the loudness spread, pitch, velocity layers, starts and loops.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sha256 } from './fetch.mjs';
import { hzOf, partialOf, peakOf, pitchOf, rmsOf } from './dsp.mjs';
import { play, RATE } from './engine.mjs';
import { measure } from './level.mjs';

const outDir = resolve(process.argv[2]);
const bank = JSON.parse(await readFile(new URL('../src/bank.json', import.meta.url), 'utf8'));
const db = (x) => 20 * Math.log10(x + 1e-9);

async function dataOf(instrument, variant) {
    if (instrument.patch) return { kind: 'synth', patch: instrument.patch };
    const file = instrument.variants[variant];
    const bytes = await readFile(join(outDir, file.file));
    if (sha256(bytes) !== file.sha256) throw new Error(`${file.file} is not the file of the manifest`);
    return { kind: 'soundfont', bank: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), program: instrument.program, drums: instrument.drums };
}

/** One note alone: its samples. */
const note = async (data, key, velocity = 90, length = 1, tail = 0.5) => play(data, [{ key, velocity, at: 0, length }], length + tail);

/** Keys that do not sound on their own. */
async function silentKeys(data, keys) {
    const notes = keys.map((key, i) => ({ key, velocity: 100, at: i * 1.5, length: 0.8 }));
    const [left] = await play(data, notes, keys.length * 1.5);
    return keys.filter((_, i) => peakOf(left.subarray(Math.round(i * 1.5 * RATE), Math.round((i * 1.5 + 1) * RATE))) < 1e-4);
}

const range = (from, to, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

const report = { silent: [], clipping: [], loudness: { medium: {}, small: {} }, peak127: {}, pitch: {}, onsetMs: {}, loops: {}, layers: {} };

for (const instrument of bank.instruments) {
    const { id } = instrument;
    for (const variant of instrument.patch ? ['medium'] : ['small', 'medium']) {
        const data = await dataOf(instrument, variant);
        const keys = instrument.drums ? range(35, 81) : range(instrument.range.low, instrument.range.high, 7).concat(instrument.range.high);
        const silent = await silentKeys(data, keys);
        if (silent.length > 0) report.silent.push({ id, variant, keys: silent });
        report.loudness[variant][id] = +(await measure(data, instrument)).lufs.toFixed(1);
        // As loud as it gets: six notes at once at full velocity.
        const chordKeys = instrument.drums ? [36, 38, 42, 49, 51, 55] : [0, 4, 7, 12, 16, 19].map((s) => Math.min(instrument.range.high, instrument.range.low + 12 + s));
        const [left, right] = await play(data, chordKeys.map((key) => ({ key, velocity: 127, at: 0, length: 1 })), 1.5);
        const peak = Math.max(peakOf(left), peakOf(right));
        report.peak127[`${id} ${variant}`] = +peak.toFixed(2);
        if (peak >= 1) report.clipping.push({ id, variant, peak });
    }
    if (instrument.drums || (instrument.source === 'generaluser')) continue;

    for (const variant of instrument.patch ? ['medium'] : ['medium', 'small']) {
        const data = await dataOf(instrument, variant);
        const label = `${id} ${variant}`;
        // Pitch over the range; the piano's top separately, key by key.
        const keys = range(instrument.range.low, instrument.range.high, 3);
        if (id === 'gm:0') keys.push(...range(84, 108));
        const off = [];
        for (const key of [...new Set(keys)]) {
            const [left] = await note(data, key);
            // Bars and the piano's top have partials that are no multiples of the pitch: there the spectrum is read.
            const byPartial = ['gm:9', 'gm:13', 'gm:14'].includes(id) || (id === 'gm:0' && key >= 84);
            const { cents, clarity } = byPartial ? partialOf(left.subarray(1500), RATE, hzOf(key)) : pitchOf(left, RATE, hzOf(key), 0.3, 1.6);
            if (clarity > 0.6) off.push({ key, cents: Math.round(cents) });
        }
        const worst = off.toSorted((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
        report.pitch[label] = { measured: off.length, over15: worst.filter((o) => Math.abs(o.cents) > 15).slice(0, 12) };

        // How long after the note on the sound is there.
        let onset = 0;
        for (const key of [0.25, 0.5, 0.75].map((f) => Math.round(instrument.range.low + f * (instrument.range.high - instrument.range.low)))) {
            const [left] = await note(data, key);
            const threshold = peakOf(left) * 0.05;
            onset = Math.max(onset, (left.findIndex((v) => Math.abs(v) > threshold) / RATE) * 1000);
        }
        report.onsetMs[label] = Math.round(onset);

        // A held note: after the loop is reached there must be no click and no dropping out.
        const [probe] = await note(data, Math.round((instrument.range.low + instrument.range.high) / 2), 90, 0.2);
        const holds = probe.length > 0 && [19, 40, 41, 42, 43, 44, 48, 56, 57, 58, 60, 68, 70, 71, 72, 73].includes(instrument.program);
        if (holds) {
            let jump = 0;
            let drop = 0;
            for (const key of [0.2, 0.5, 0.8].map((f) => Math.round(instrument.range.low + f * (instrument.range.high - instrument.range.low)))) {
                const [left] = await note(data, key, 90, 9);
                const step = (from, to) => {
                    let m = 0;
                    for (let i = Math.round(from * RATE) + 1; i < to * RATE; i++) m = Math.max(m, Math.abs(left[i] - left[i - 1]));
                    return m;
                };
                jump = Math.max(jump, step(3, 9) / (step(0.3, 3) + 1e-9));
                const levels = range(3, 8).map((s) => rmsOf(left, s * RATE, (s + 1) * RATE));
                drop = Math.max(drop, db(Math.max(...levels)) - db(Math.min(...levels)));
            }
            report.loops[label] = { jumpRatio: +jump.toFixed(2), levelRangeDb: +drop.toFixed(1) };
        }

        // The largest step in level from one velocity to the next, which is where a layer changes.
        const key = Math.round((instrument.range.low + instrument.range.high) / 2);
        const levels = [];
        for (let velocity = 30; velocity <= 126; velocity += 4) {
            const [left] = await note(data, key, velocity, 0.6, 0);
            levels.push(db(rmsOf(left, 0, left.length)));
        }
        report.layers[label] = +Math.max(...levels.slice(1).map((l, i) => Math.abs(l - levels[i]))).toFixed(1);
    }
}

for (const variant of ['small', 'medium']) {
    const entries = Object.entries(report.loudness[variant]);
    for (const [name, filter] of [['melodic', (id) => id.startsWith('gm')], ['kits', (id) => id.startsWith('drums')]]) {
        const sorted = entries.filter(([id]) => filter(id)).sort((a, b) => a[1] - b[1]);
        if (sorted.length === 0) continue;
        const at = (f) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))][1];
        console.log(variant, name, 'loudness min', at(0), 'p10', at(0.1), 'median', at(0.5), 'p90', at(0.9), 'max', at(1));
        console.log('  quietest', JSON.stringify(sorted.slice(0, 8)), 'loudest', JSON.stringify(sorted.slice(-4)));
    }
}
console.log('silent', JSON.stringify(report.silent));
console.log('clipping', JSON.stringify(report.clipping), 'highest peak', Math.max(...Object.values(report.peak127)));
console.log('pitch', JSON.stringify(report.pitch));
console.log('onset ms', JSON.stringify(report.onsetMs));
console.log('loops', JSON.stringify(report.loops));
console.log('layer steps dB', JSON.stringify(report.layers));

// Sizes: the ten largest of a size, which is the worst a ten-track song can be.
for (const variant of ['small', 'medium']) {
    const files = bank.instruments.filter((i) => i.variants).map((i) => ({ id: i.id, source: i.source, ...i.variants[variant] }));
    const top = (field) => files.toSorted((a, b) => b[field] - a[field]).slice(0, 10).reduce((n, f) => n + f[field], 0);
    const total = files.reduce((n, f) => n + f.bytes, 0);
    console.log(variant, 'all files', (total / 1e6).toFixed(1), 'MB; ten largest', (top('bytes') / 1e6).toFixed(1), 'MB download', (top('decodedBytes') / 1e6).toFixed(0), 'MB decoded');
    console.log('  curated', files.filter((f) => f.source === 'recording').map((f) => `${f.id} ${(f.bytes / 1e3).toFixed(0)}kB/${(f.decodedBytes / 1e6).toFixed(1)}MB`).join(', '));
}
if (process.argv[3]) await writeFile(process.argv[3], JSON.stringify(report, null, 1) + '\n');
