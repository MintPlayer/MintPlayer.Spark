// node libs/music/bank/tools/listen.mjs <outDir> <listenDir> — short WAV files of the bank and an index.html to judge them by ear.
// Everything is rendered through the engine at one common gain, so differences in loudness can be heard too.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { renderNotes, RATE, sourceOf } from './engine.mjs';
import { peakOf } from './dsp.mjs';
import { GROUPS } from './gm.mjs';

const [outDir, listenDir] = process.argv.slice(2).map((p) => resolve(p));
const bank = JSON.parse(await readFile(new URL('../src/bank.json', import.meta.url), 'utf8'));
const names = JSON.parse(await readFile(new URL('../src/translations.json', import.meta.url), 'utf8')).instruments;
const instrument = (id) => bank.instruments.find((i) => i.id === id);
const nameOf = (i) => names[i.nameKey.split('.')[1]].en;
const sets = new Map(bank.sets.map((s) => [s.id, s]));
/** The bank is made to leave room for many tracks; for listening to one it is turned up, all files alike. */
const GAIN_DB = 10;

async function dataOf(i, variant) {
    if (i.patch) return { kind: 'synth', patch: i.patch };
    const bytes = await readFile(join(outDir, i.variants[variant].file));
    return { kind: 'soundfont', bank: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), program: i.program, drums: i.drums };
}

function wav([left, right], gain) {
    const out = Buffer.alloc(44 + left.length * 4);
    out.write('RIFF', 0);
    out.writeUInt32LE(36 + left.length * 4, 4);
    out.write('WAVEfmt ', 8);
    out.writeUInt32LE(16, 16);
    out.writeUInt16LE(1, 20);
    out.writeUInt16LE(2, 22);
    out.writeUInt32LE(RATE, 24);
    out.writeUInt32LE(RATE * 4, 28);
    out.writeUInt16LE(4, 32);
    out.writeUInt16LE(16, 34);
    out.write('data', 36);
    out.writeUInt32LE(left.length * 4, 40);
    const sample = (v) => Math.max(-32768, Math.min(32767, Math.round(v * gain * 32767)));
    for (let i = 0; i < left.length; i++) {
        out.writeInt16LE(sample(left[i]), 44 + i * 4);
        out.writeInt16LE(sample(right[i]), 46 + i * 4);
    }
    return out;
}

/** A scale up through the middle of the range, the ends of the range, and a phrase with soft and loud. */
function demo(i) {
    const { low, high } = i.range;
    const notes = [];
    let at = 0;
    const add = (key, length, velocity = 90, gap = 0) => {
        notes.push({ key: Math.max(low, Math.min(high, key)), velocity, at, length: length * 0.95 });
        at += length + gap;
    };
    const base = Math.round((low + high) / 2 / 12) * 12 - 12;
    for (const step of [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24]) add(base + step, 0.22);
    at += 0.5;
    for (const f of [0, 0.25, 0.5, 0.75, 1]) add(Math.round(low + f * (high - low)), 0.6, 90);
    at += 0.5;
    const mid = base + 12;
    for (const [step, length, velocity] of [[0, 0.5, 50], [4, 0.25, 60], [7, 0.25, 70], [12, 1, 90], [11, 0.25, 100], [9, 0.25, 110], [7, 0.5, 120], [4, 0.5, 80], [0, 2, 60]]) add(mid + step, length, velocity);
    if (i.clefs.length > 1 || ['keys', 'organ', 'guitar', 'mallets', 'pad', 'ensemble'].includes(i.group)) {
        at += 0.3;
        for (const step of [-12, 0, 4, 7]) notes.push({ key: mid + step, velocity: 90, at, length: 2 });
        at += 2;
    }
    return { notes, seconds: at + 1.5 };
}

const beat = 60 / 96;

/** A kit: a beat, a fill, then every key from 35 to 81. */
function drumDemo() {
    const notes = [];
    const hit = (key, b, velocity = 95) => notes.push({ key, velocity, at: b * beat, length: 0.2 });
    for (let bar = 0; bar < 4; bar++) {
        const b = bar * 4;
        for (let eighth = 0; eighth < 8; eighth++) hit(eighth === 7 ? 46 : 42, b + eighth / 2, eighth % 2 ? 60 : 85);
        hit(36, b);
        hit(36, b + 2.5, 80);
        hit(36, b + 2);
        hit(38, b + 1);
        hit(38, b + 3);
    }
    hit(49, 0, 100);
    [48, 48, 50, 50, 45, 45, 41, 41].forEach((key, i) => hit(key, 16 + i / 2, 80 + i * 5));
    hit(49, 20, 110);
    hit(36, 20);
    hit(51, 22);
    hit(53, 23);
    for (let key = 35; key <= 81; key++) hit(key, 26 + (key - 35) * 0.8);
    return { notes, seconds: (26 + 47 * 0.8) * beat + 3 };
}

await mkdir(listenDir, { recursive: true });
const rows = [];

async function single(i, variant, group) {
    const { notes, seconds } = i.drums ? drumDemo() : demo(i);
    const source = await sourceOf(await dataOf(i, variant));
    const [out] = renderNotes([source], notes.map((n) => ({ ...n, source, id: 'it', output: 0 })), 1, seconds);
    const file = `${i.id.replace(':', '')}-${variant}.wav`;
    await writeFile(join(listenDir, file), wav(out, 10 ** (GAIN_DB / 20)));
    let row = rows.find((r) => r.id === i.id);
    if (!row) rows.push((row = { id: i.id, instrument: i, group, files: [] }));
    row.files.push({ variant, file });
}

for (const i of bank.instruments.filter((x) => x.source === 'recording')) {
    for (const variant of ['medium', 'small']) await single(i, variant, i.drums ? 'Drum kit' : 'Recorded instruments');
}
for (const id of ['gm:4', 'gm:6', 'gm:16', 'gm:21', 'gm:24', 'gm:26', 'gm:29', 'gm:33', 'gm:41', 'gm:42', 'gm:52', 'gm:61', 'gm:65', 'gm:105', 'gm:114']) {
    await single(instrument(id), 'medium', 'GeneralUser GS (a few)');
}
for (const id of ['drums:16', 'drums:25']) await single(instrument(id), 'medium', 'GeneralUser GS (a few)');
for (const i of bank.instruments.filter((x) => x.source === 'synth')) await single(i, 'medium', 'Synths');

// The ensemble: "Morning on the quay", 12 bars in D minor at 96, written here.
async function ensemble(variant) {
    const parts = new Map();
    const add = (id, key, b, length, velocity = 80) => {
        if (!parts.has(id)) parts.set(id, []);
        parts.get(id).push({ key, velocity, at: b * beat, length: length * beat * 0.96 });
    };
    // Dm  Bb  F  C  |  Dm  Bb  Gm  A  |  Dm  Gm  A  Dm
    const chords = [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55], [50, 53, 57], [46, 50, 53], [43, 46, 50], [45, 49, 52], [50, 53, 57], [43, 46, 50], [45, 49, 52], [50, 53, 57]];
    chords.forEach((chord, bar) => {
        const b = bar * 4;
        const [root, third, fifth] = chord;
        [root, fifth, third + 12, fifth, root + 12, fifth, third + 12, fifth].forEach((key, i) => add('gm:0', key + 12, b + i / 2, 0.5, i === 0 ? 85 : 65));
        add('gm:43', root - 12, b, 2, 75);
        add('gm:43', fifth - 12, b + 2, 2, 65);
        if (bar >= 2) for (const key of chord) add('gm:48', key + 12, b, 4, bar >= 8 ? 80 : 55);
        if (bar >= 4) add('gm:60', fifth, b, 4, 60);
        if (bar >= 4) {
            for (const i of [0, 1, 2, 3]) add('drums:0', 42, b + i, 0.5, 55);
            add('drums:0', 36, b, 0.5, 75);
            add('drums:0', 38, b + 2, 0.5, 60);
        }
        if (bar >= 8) add('gm:47', root < 48 ? root : root - 12, b, 1, 85);
        if (bar % 4 === 3) add('gm:9', chord[2] + 36, b + 3, 1, 70);
        if (bar >= 6 && bar < 10) add('gm:71', third + 12, b, 4, 60);
    });
    const melody = (id, from, list, velocity) => {
        let b = from * 4;
        for (const [key, length] of list) {
            if (key > 0) add(id, key, b, length, velocity);
            b += length;
        }
    };
    melody('gm:73', 0, [[74, 2], [77, 1], [76, 1], [74, 3], [70, 1], [72, 2], [69, 2], [67, 4]], 80);
    melody('gm:68', 4, [[69, 1], [74, 1], [77, 2], [74, 2], [70, 2], [74, 1.5], [72, 0.5], [70, 1], [67, 1], [69, 4]], 85);
    melody('gm:73', 8, [[81, 2], [77, 1], [74, 1], [82, 2], [79, 2], [76, 1], [79, 1], [81, 2], [74, 4]], 95);
    melody('gm:56', 10, [[0, 0], [69, 2], [73, 2], [74, 4]], 70);
    melody('gm:46', 11, [[50, 0.25], [57, 0.25], [62, 0.25], [65, 0.25], [69, 0.25], [74, 0.25], [77, 0.25], [81, 2.25]], 80);

    const pans = { 'gm:0': -0.25, 'gm:43': 0.15, 'gm:48': 0, 'gm:60': -0.4, 'gm:73': -0.15, 'gm:68': 0.2, 'gm:71': 0.3, 'gm:56': 0.45, 'gm:47': 0.35, 'gm:9': 0.5, 'gm:46': -0.5, 'drums:0': 0 };
    const ids = [...parts.keys()];
    const sources = await Promise.all(ids.map(async (id) => sourceOf(await dataOf(instrument(id), variant))));
    const notes = ids.flatMap((id, output) => parts.get(id).map((n) => ({ ...n, source: sources[output], id: 'it', output })));
    const seconds = 48 * beat + 3;
    const outputs = renderNotes(sources, notes, ids.length, seconds);
    const mix = [new Float32Array(outputs[0][0].length), new Float32Array(outputs[0][0].length)];
    outputs.forEach(([left, right], output) => {
        const pan = pans[ids[output]] ?? 0;
        const l = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
        const r = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
        for (let i = 0; i < left.length; i++) {
            mix[0][i] += left[i] * l;
            mix[1][i] += right[i] * r;
        }
    });
    const peak = Math.max(peakOf(mix[0]), peakOf(mix[1]));
    console.log('ensemble', variant, 'instruments', ids.length, 'peak before gain', peak.toFixed(2));
    const file = `ensemble-${variant}.wav`;
    await writeFile(join(listenDir, file), wav(mix, Math.min(10 ** (GAIN_DB / 20), 0.89 / peak)));
    return file;
}
const pieces = [await ensemble('medium'), await ensemble('small')];

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const player = (file, label) => `<div class="p"><span>${label}</span><audio controls preload="none" src="${file}"></audio></div>`;
const credit = (i) => i.sets.map((id) => {
    const set = sets.get(id);
    return `<a href="${escape(set.source)}">${escape(set.title)}</a> by ${escape(set.author)}, <a href="${escape(set.licenceUrl)}">${escape(set.licence)}</a>${set.caveat ? ` <em>${escape(set.caveat)}</em>` : ''}`;
}).join('; ');
const groups = [...Map.groupBy(rows, (r) => r.group)];
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Mintbeats instrument bank: listening set</title>
<style>body{font:15px/1.4 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}.p{display:flex;gap:1rem;align-items:center;margin:.3rem 0}.p span{width:5rem}
section{border-top:1px solid #ccc;padding:.6rem 0}h3{margin:.2rem 0}small{color:#555}audio{width:30rem;max-width:100%}</style>
<h1>Mintbeats instrument bank: listening set</h1>
<p>All files are ${GAIN_DB} dB louder than the app will play one track, each by the same amount (the ensemble: as loud as fits).
Every instrument plays a scale, five notes across its range, a phrase from soft to loud and, where it makes sense, a chord. A kit plays a beat and then every key from 35 to 81.</p>
<h2>Ensemble</h2>${pieces.map((f, i) => player(f, i ? 'small' : 'medium')).join('')}
${groups.map(([group, list]) => `<h2>${group}</h2>${list.map((r) => `<section><h3>${escape(nameOf(r.instrument))} <small>${r.id}</small></h3>${r.files.map((f) => player(f.file, f.variant)).join('')}<small>${credit(r.instrument)}</small></section>`).join('')}`).join('')}
<p><small>Groups of the bank: ${Object.values(GROUPS).map((g) => g[0]).join(', ')}.</small></p>
</html>
`;
await writeFile(join(listenDir, 'index.html'), html);
console.log('files', rows.reduce((n, r) => n + r.files.length, 0) + pieces.length);
