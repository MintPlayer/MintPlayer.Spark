// Makes up music to train the note network with, and plays it on the app's own engine and instruments, so that every note is known:
//
//   node libs/music/note-hearing/tools/practice-music.mjs <folder of the built bank> <folder for the clips> <first> <count> [minutes]
//
// A clip is 20 seconds: <number>.pcm has one mono track of 22,050 Hz for each instrument, <number>.json its notes. The same number always gives the
// same clip, so several can run at once. The bank is what `npx nx run @mintplayer/music-bank:build` makes.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { renderNotes, sourceOf } from '../../bank/tools/engine.mjs';

const [bankOut, outDir, first, count, minutes = '600'] = process.argv.slice(2);
const bank = JSON.parse(await readFile(new URL('../../bank/src/bank.json', import.meta.url), 'utf8')); const byId = new Map(bank.instruments.map((i) => [i.id, i]));
const SECONDS = 20, OUT = 22050;
// ---- chance, the same for the same clip
let seed = 1; const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const between = (a, b) => a + (b - a) * rnd(), int = (a, b) => Math.floor(between(a, b + 1)), pick = (l) => l[Math.floor(rnd() * l.length)], odds = (p) => rnd() < p;
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// ---- instruments by what they do; families for the network to name
const KEYS = [...span(0, 15)], ORGAN = span(16, 23), GUITAR = span(24, 31), BASS = span(32, 39), STRINGS = [...span(40, 46), ...span(48, 51)], VOICE = [52, 53, 54], BRASS = span(56, 63), REED = span(64, 71), PIPE = span(72, 79), LEAD = span(80, 87), PAD = span(88, 95), PLUCK = span(104, 108);
const familyOf = (p) => (BASS.includes(p) ? 0 : KEYS.includes(p) ? 1 : [...GUITAR, ...PLUCK].includes(p) ? 2 : [...ORGAN, ...STRINGS, ...PAD].includes(p) ? 3 : [...VOICE, ...BRASS, ...REED, ...PIPE].includes(p) ? 4 : 5);
const usable = (list) => list.filter((p) => byId.has('gm:' + p));
const ROLE = { bass: usable(BASS), chords: usable([...KEYS, ...KEYS, ...GUITAR, ...GUITAR, ...ORGAN, ...STRINGS, ...PLUCK]), pad: usable([...PAD, ...STRINGS, ...ORGAN, ...VOICE]), melody: usable([...KEYS, ...GUITAR, ...STRINGS, ...VOICE, ...VOICE, ...BRASS, ...REED, ...PIPE, ...LEAD, ...PLUCK]) };
const DRUMS = bank.instruments.filter((i) => i.drums).map((i) => i.id);
const SCALES = [[0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 8, 10], [0, 2, 3, 5, 7, 9, 10], [0, 2, 4, 5, 7, 9, 10]];
const CHORDS = [[0, 2, 4], [0, 2, 4], [0, 2, 4], [0, 2, 4, 6], [0, 4], [0, 3, 4], [0, 1, 4]];
function compose() {
  const bpm = odds(0.5) ? between(85, 135) : between(55, 185), beat = 60 / bpm, meter = odds(0.85) ? 4 : 3, root = int(0, 11), scale = pick(SCALES), swing = odds(0.2) ? between(0.05, 0.16) : 0, start = between(0, 1.5), loose = between(0.001, 0.018);
  const degree = (d) => root + scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const bars = Math.ceil((SECONDS - start) / (beat * meter)), loop = Array.from({ length: pick([2, 4, 4, 4, 8]) }, () => ({ d: pick([0, 0, 3, 4, 5, 1, 2, 6]), c: pick(CHORDS) }));
  const time = (b, q) => start + (b * meter + q + (Math.abs((q * 2) % 2 - 1) < 0.01 ? swing : 0)) * beat;
  const parts = [];
  const part = (role, program, write) => { const range = byId.get('gm:' + program).range, notes = [], base = int(55, 105), touch = int(3, 25);
    const add = (key, from, length, accent = 0) => { while (key < range.low) key += 12; while (key > range.high) key -= 12; const at = Math.max(0, from + between(-loose, loose) * 2); if (key < 21 || key > 108 || key < range.low || at > SECONDS - 0.15) return; notes.push({ key, at, length: Math.min(length, SECONDS - at), velocity: Math.max(20, Math.min(127, Math.round(base + accent + between(-touch, touch)))) }); };
    write(add); parts.push({ role, id: 'gm:' + program, family: familyOf(program), notes }); };
  const rhythm = (dense) => { const hits = []; const grid = dense > 0.8 ? 0.25 : dense > 0.35 ? 0.5 : 1; for (let q = 0; q < meter; q += grid) if (q === 0 ? odds(0.9) : odds(Number.isInteger(q) ? 0.35 + dense * 0.6 : dense * 0.75)) hits.push(q); return hits.length > 0 ? hits : [0]; };
  const kind = rnd(), alone = kind < 0.35, has = { drums: !alone && odds(0.7), bass: !alone && odds(0.85), chords: alone ? kind < 0.2 : odds(0.9), pad: !alone && odds(0.4), melody: alone ? kind >= 0.14 && kind < 0.32 : odds(0.8), second: !alone && odds(0.3), wild: alone && kind >= 0.32 };
  if (has.bass) part('bass', pick(ROLE.bass), (add) => { const low = 24 + 12 * int(0, 1), hits = rhythm(between(0.1, 1)), short = between(0.5, 1); for (let b = 0; b < bars; b++) hits.forEach((q, i) => { const d = loop[b % loop.length].d; add(low + 4 + ((degree(d + (i > 0 && odds(0.25) ? pick([4, 2, 7]) : 0)) - 4 + 24) % 12) + (odds(0.1) ? 12 : 0), time(b, q), ((hits[i + 1] ?? meter) - q) * beat * short, q === 0 ? 8 : 0); }); });
  if (has.chords) part('chords', pick(ROLE.chords), (add) => { const style = rnd(), at = int(3, 5) * 12, hits = rhythm(between(0, 0.9)), inversion = int(0, 2), short = between(0.35, 1), strum = odds(0.4) ? between(0.005, 0.03) : 0, low = odds(0.4), arpeggio = style > 0.6;
    for (let b = 0; b < bars; b++) { const { d, c } = loop[b % loop.length]; let keys = c.map((s, i) => at + degree(d + s) + (i < inversion ? 12 : 0)).sort((x, y) => x - y); if (odds(0.5)) keys = [...keys, keys[0] + 12]; if (low) add(keys[0] - 12, time(b, 0), meter * beat * short, 4);
      if (arpeggio) { const step = beat / (bpm > 120 ? 2 : pick([2, 2, 4])), n = Math.round((meter * beat) / step), ring = odds(0.5); for (let i = 0; i < n; i++) add(keys[style > 0.8 ? i % keys.length : Math.abs(((i + keys.length - 1) % (2 * keys.length - 2)) - keys.length + 1)], time(b, 0) + i * step, ring ? meter * beat - i * step : step * short); }
      else hits.forEach((q, i) => keys.forEach((k, j) => add(k, time(b, q) + j * strum, ((hits[i + 1] ?? meter) - q) * beat * short))); } });
  if (has.pad) part('pad', pick(ROLE.pad), (add) => { const at = int(3, 5) * 12; for (let b = 0; b < bars; b++) { const { d, c } = loop[b % loop.length]; c.forEach((s) => add(at + degree(d + s), time(b, 0), meter * beat * 0.98)); } });
  const tune = (octave) => (add) => { let d = int(-2, 6); const dense = between(0.1, 1), rest = between(0, 0.35), short = between(0.5, 1.02), leap = between(0.05, 0.35), motif = Array.from({ length: pick([1, 2, 4]) }, () => rhythm(dense)); for (let b = 0; b < bars; b++) { const hits = motif[b % motif.length]; hits.forEach((q, i) => { d += odds(leap) ? int(-5, 5) : pick([-1, -1, 0, 1, 1, 2, -2]); if (d < -5) d += 4; if (d > 12) d -= 5; if (!odds(rest)) add(octave * 12 + degree(d) + (odds(0.04) ? 1 : 0), time(b, q), ((hits[i + 1] ?? meter) - q) * beat * short); }); } };
  if (has.melody) part('melody', pick(ROLE.melody), tune(int(3, 6)));
  if (has.second) part('melody', pick(ROLE.melody), tune(int(4, 6)));
  // Any keys at any time, so that no note is only known from its place in a scale.
  if (has.wild) part('wild', pick([...ROLE.chords, ...ROLE.melody]), (add) => { for (let t = between(0, 0.5); t < SECONDS - 0.3; t += between(0.08, 0.7)) for (let n = int(1, 4); n > 0; n--) add(int(28, 96), t, between(0.1, 2)); });
  if (has.drums) { const notes = [], hat = pick([42, 42, 46, 51, 70, 44]), grid = pick([0.5, 0.5, 0.25, 1]), kick = rhythm(between(0.1, 0.7)), snare = pick([38, 40, 39, 37]), fill = odds(0.5); const hit = (key, at, v) => { if (at >= 0 && at < SECONDS - 0.1) notes.push({ key, at: at + between(0, loose), length: 0.2, velocity: Math.max(15, Math.min(127, Math.round(v + between(-15, 15)))) }); };
    for (let b = 0; b < bars; b++) { kick.forEach((q) => hit(36, time(b, q), 100)); for (let q = 1; q < meter; q += 2) hit(snare, time(b, q), 100); for (let q = 0; q < meter; q += grid) hit(hat, time(b, q), 75); if (b % 4 === 0 && odds(0.5)) hit(49, time(b, 0), 95); if (fill && b % 4 === 3) for (let q = meter - 1; q < meter; q += 0.25) hit(pick([45, 47, 48, 50, 38]), time(b, q), 95); }
    parts.push({ role: 'drums', id: pick(DRUMS), family: -1, notes }); }
  return parts.filter((p) => p.notes.length > 0);
}
// ---- from 48,000 to 22,050 Hz: 147 samples for every 320
const UP = 147, DOWN = 320, HALF = 40, TABLE = Array.from({ length: UP }, (_, p) => Float32Array.from({ length: 2 * HALF }, (_, i) => { const d = i - HALF + 1 - p / UP, cut = (UP / DOWN) * 0.96, t = Math.PI * d * cut; return (Math.abs(d) < 1e-9 ? cut : Math.sin(t) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / HALF)); }));
function lower(l, r) { const n = SECONDS * OUT, y = new Float32Array(n); for (let i = 0; i < n; i++) { const at = i * DOWN, c = Math.floor(at / UP), k = TABLE[at % UP]; let s = 0; for (let j = 0; j < 2 * HALF; j++) { const p = c + j - HALF + 1; if (p >= 0 && p < l.length) s += k[j] * (l[p] + r[p]); } y[i] = s / 2; } return y; }
const loaded = new Map(); // The last instruments, so that not every clip has to unpack them again.
async function source(id) { let s = loaded.get(id); loaded.delete(id); if (s === undefined) { const i = byId.get(id); const bytes = i.patch ? null : await readFile(join(bankOut, i.variants[odds(0.8) ? 'medium' : 'small'].file)); s = await sourceOf(i.patch ? { kind: 'synth', patch: i.patch } : { kind: 'soundfont', bank: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), program: i.program, drums: i.drums }); } loaded.set(id, s); if (loaded.size > 24) loaded.delete(loaded.keys().next().value); return s; }
await mkdir(outDir, { recursive: true }); const until = Date.now() + Number(minutes) * 60_000; let made = 0; const began = Date.now();
for (let n = Number(first); n < Number(first) + Number(count) && Date.now() < until; n++) {
  const name = join(outDir, String(n).padStart(6, '0')); if (existsSync(name + '.json')) continue;
  seed = n * 7919 + 13; for (let i = 0; i < 5; i++) rnd();
  const parts = compose(); const sounds = [];
  for (const p of parts) { const s = await source(p.id); const [l, r] = renderNotes([s], p.notes.map((x) => ({ ...x, source: s, id: 'it', output: 0 })), 1, SECONDS)[0]; for (let i = 0; i < 128; i++) s.noteOff(0, i); renderNotes([s], [], 1, 3); // the next clip begins in silence
    const y = lower(l, r); let peak = 0; for (const v of y) peak = Math.max(peak, Math.abs(v)); p.peak = peak; const out = new Int16Array(y.length); if (peak > 0) for (let i = 0; i < y.length; i++) out[i] = Math.round((y[i] / peak) * 32000); sounds.push(out); }
  await writeFile(name + '.tmp', Buffer.concat(sounds.map((s) => Buffer.from(s.buffer)))); await rename(name + '.tmp', name + '.pcm');
  await writeFile(name + '.json', JSON.stringify(parts.map(({ role, id, family, peak, notes }) => ({ role, id, family, peak, notes: notes.map((x) => [x.key, +x.at.toFixed(4), +(x.at + x.length).toFixed(4), x.velocity]) })))); made++;
}
console.log(`${made} clips in ${((Date.now() - began) / 1000).toFixed(0)} s`);
