// node check.mjs <dataDir> <outDir> <instrumentId> [variant] [formats] — renders the written banks with spessasynth_core
// and compares them with the untouched source files (resampled to the played pitch).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SpessaSynthProcessor, SoundBankLoader } from "spessasynth_core";
import { loadSet } from "./fetch.mjs";
import { decode, decodeMany } from "./codec.mjs";
import { select, value, velocityGain, ccDefaults } from "./sfz.mjs";

const RATE = 48000;
const [dataDir, outDir, id, variantName = "full", formats = "sf2,q6,q2"] = process.argv.slice(2);
const instrument = JSON.parse(await readFile(new URL("instruments.json", import.meta.url), "utf8")).find((i) => i.id === id);
const variant = instrument.variants[variantName];
const set = await loadSet(instrument, dataDir);
const cc = ccDefaults(set.control);
const zones = select(set.usable, variant);
const sources = new Map();
await decodeMany(await Promise.all(zones.map((z) => set.get(set.samplePath(z.r)))), 2);
/** The source file mixed to mono at the render rate, after the SFZ offset. */
async function source(zone) {
    const offset = Math.round(value(zone.r, "offset", cc, 0));
    const key = `${set.samplePath(zone.r)}|${offset}`;
    if (!sources.has(key)) {
        const file = await set.get(set.samplePath(zone.r));
        const native = await decode(file, 2);
        const mono = Float32Array.from(native.data[0], (v, i) => (v + native.data[1][i]) / 2);
        sources.set(key, { data: mono.subarray(offset), rate: native.rate });
    }
    return sources.get(key);
}
const cents = (zone, key) => (key - zone.root) * +(zone.r.pitch_keytrack ?? 100) + value(zone.r, "tune", cc, 0) + value(zone.r, "pitch", cc, 0);
/** What the note should sound like: the source read at the played pitch (cubic interpolation). */
async function expected(zone, key, seconds) {
    const { data, rate } = await source(zone);
    const step = (2 ** (cents(zone, key) / 1200) * rate) / RATE;
    const out = new Float32Array(Math.round(seconds * RATE));
    for (let i = 0; i < out.length; i++) {
        const x = i * step, j = Math.floor(x), t = x - j;
        if (j + 2 >= data.length) break;
        const a = data[j - 1] ?? 0, b = data[j], c = data[j + 1], d = data[j + 2];
        out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    }
    return out;
}

async function synth(file) {
    const processor = new SpessaSynthProcessor(RATE, { effectsEnabled: false, eventsEnabled: false });
    await processor.ready;
    const bank = SoundBankLoader.fromArrayBuffer(new Uint8Array(await readFile(file)).buffer);
    processor.soundBankManager.addSoundBank(bank, "a");
    await processor.ready;
    const channel = instrument.drum ? 9 : 0;
    return {
        bank,
        /** Mono render of one note; `events` adds [seconds, key, velocity] notes. */
        render(key, velocity, seconds, events = []) {
            processor.stopAll(true);
            processor.programChange(channel, instrument.program);
            const left = new Float32Array(128), right = new Float32Array(128);
            const out = new Float32Array(Math.round(seconds * RATE));
            const pending = [...events];
            processor.noteOn(channel, key, velocity);
            for (let at = 0; at < out.length; at += 128) {
                while (pending.length && pending[0][0] * RATE <= at) {
                    const [, k, v] = pending.shift();
                    processor.noteOn(channel, k, v);
                }
                left.fill(0);
                right.fill(0);
                processor.process(left, right);
                for (let i = 0; i < 128 && at + i < out.length; i++) out[at + i] = (left[i] + right[i]) / 2;
            }
            return out;
        },
    };
}

const rms = (a, from = 0, to = a.length) => Math.sqrt(a.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from));
const db = (x) => 20 * Math.log10(x + 1e-12);

function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) [re[i], re[j], im[i], im[j]] = [re[j], re[i], im[j], im[i]];
    }
    for (let len = 2; len <= n; len <<= 1) {
        const angle = (-2 * Math.PI) / len, wr = Math.cos(angle), wi = Math.sin(angle);
        for (let i = 0; i < n; i += len) {
            for (let k = 0, cr = 1, ci = 0; k < len / 2; k++) {
                const a = i + k, b = a + len / 2;
                const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
            }
        }
    }
}
const BINS = Math.round(1200 * Math.log2(10000 / 25));
/** Magnitude spectrum on a one-cent grid from 25 Hz to 10 kHz. */
function logSpectrum(signal) {
    const n = 1 << 17, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < signal.length && i < n; i++) re[i] = signal[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / signal.length));
    fft(re, im);
    const mag = (k) => Math.hypot(re[k], im[k]);
    return Float64Array.from({ length: BINS }, (_, c) => {
        const x = (25 * 2 ** (c / 1200) * n) / RATE, k = Math.floor(x);
        return Math.sqrt(mag(k) * (1 - (x - k)) + mag(k + 1) * (x - k));
    });
}
/** How many cents `a` lies above `b`, by cross-correlating the two log spectra. */
function centsBetween(a, b, range = 60) {
    const score = (lag) => {
        let s = 0;
        for (let i = range; i < BINS - range; i++) s += a[i + lag] * b[i];
        return s;
    };
    const scores = Array.from({ length: 2 * range + 1 }, (_, i) => score(i - range));
    const i = scores.indexOf(Math.max(...scores));
    const [l, m, r] = [scores[i - 1] ?? scores[i], scores[i], scores[i + 1] ?? scores[i]];
    return i - range + (l - 2 * m + r ? (0.5 * (l - r)) / (l - 2 * m + r) : 0);
}
/** Lag in ms of `a` behind `b` over their first quarter second, and their normalised correlation at that lag. */
function align(a, b, maxLag = 0.03 * RATE) {
    const n = 0.25 * RATE;
    let best = { r: -Infinity, lag: 0 };
    for (let lag = -maxLag; lag <= maxLag; lag++) {
        let ab = 0, aa = 1e-20, bb = 1e-20;
        for (let i = maxLag; i < n; i += 2) {
            const x = a[i + lag] ?? 0, y = b[i];
            ab += x * y;
            aa += x * x;
            bb += y * y;
        }
        const r = ab / Math.sqrt(aa * bb);
        if (r > best.r) best = { r, lag };
    }
    return { ms: (best.lag / RATE) * 1000, r: best.r };
}
const onset = (a) => {
    const peak = a.subarray(0, RATE).reduce((p, v) => Math.max(p, Math.abs(v)), 0);
    return (a.findIndex((v) => Math.abs(v) > peak * 0.05) / RATE) * 1000;
};

const report = { instrument: id, variant: variantName, formats: {} };
const roots = [...new Map(zones.map((z) => [`${z.lokey}-${z.hikey}`, z])).values()].sort((a, b) => a.lokey - b.lokey);
const layersOf = (z) => zones.filter((o) => o.lokey === z.lokey && o.hikey === z.hikey).sort((a, b) => a.lovel - b.lovel);
const zoneFor = (key, velocity) => zones.find((z) => key >= z.lokey && key <= z.hikey && velocity >= z.lovel && velocity <= z.hivel);
const max = (a) => +Math.max(0, ...a.map(Math.abs)).toFixed(2);

for (const format of formats.split(",")) {
    const file = join(outDir, `${id}.${variantName}.${format === "sf2" ? "sf2" : `${format}.sf3`}`);
    const s = await synth(file);
    const result = (report.formats[format] = {});
    const started = Date.now();

    // Pitch and onset: the first, root and last key of every zone group (thinned to stay around a minute).
    const pitch = [], absolute = [], lags = [], onsets = [], leads = [];
    const every = Math.max(1, Math.ceil(roots.length / 12));
    for (const group of roots.filter((_, i) => i % every === 0 || i === roots.length - 1)) {
        for (const key of new Set([group.lokey, group.root, group.hikey].filter((k) => k >= 0 && k < 128))) {
            const zone = zoneFor(key, 100);
            const got = s.render(key, 100, 1.6), want = await expected(zone, key, 1.6);
            const a = align(got, want);
            lags.push(a.ms);
            leads.push(onset(want));
            onsets.push(onset(got) - onset(want));
            if (instrument.drum) continue;
            const from = Math.round(0.15 * RATE), to = Math.round(1.5 * RATE);
            const spectrum = logSpectrum(got.subarray(from, to));
            pitch.push({ key, cents: +centsBetween(spectrum, logSpectrum(want.subarray(from, to))).toFixed(2) });
            // Against equal temperament: a comb of the first six harmonics of the nominal pitch.
            const comb = new Float64Array(BINS);
            const f0 = 440 * 2 ** ((key - 69) / 12);
            for (let h = 1; h <= 6; h++) {
                const c = Math.round(1200 * Math.log2((f0 * h) / 25));
                for (let d = -12; d <= 12; d++) if (comb[c + d] !== undefined) comb[c + d] = Math.exp(-((d / 5) ** 2)) / h;
            }
            absolute.push({ key, cents: +centsBetween(spectrum, comb).toFixed(1) });
        }
    }
    // Control: the same method must report a deliberate 7-cent error.
    if (!instrument.drum) {
        const zone = zoneFor(roots[roots.length >> 1].root, 100);
        const got = s.render(zone.root, 100, 1.6), want = await expected({ ...zone, r: { ...zone.r, tune: String(value(zone.r, "tune", cc, 0) + 7) } }, zone.root, 1.6);
        result.pitchControlCentsExpectedMinus7 = +centsBetween(logSpectrum(got.subarray(7200, 72000)), logSpectrum(want.subarray(7200, 72000))).toFixed(2);
    }
    result.pitchVsSourceCents = instrument.drum ? null : { notes: pitch.length, worst: max(pitch.map((p) => p.cents)), over5: pitch.filter((p) => Math.abs(p.cents) > 5) };
    result.pitchVsEqualTemperamentCents = instrument.drum ? null : { worst: max(absolute.map((p) => p.cents)), over10: absolute.filter((p) => Math.abs(p.cents) > 10).map((p) => [p.key, p.cents]), of: absolute.length };
    result.onsetMs = { notes: lags.length, worstAlignmentLag: max(lags), worstThresholdDifference: max(onsets), latestOnsetInSource: max(leads) };

    // Velocity layers: at both edges of every layer, which source file does the render resemble, and at what level?
    let right = 0, total = 0;
    const wrong = [], levelErrors = [];
    const picks = instrument.drum ? roots : [roots[1], roots[Math.floor(roots.length / 2)], roots.at(-2)];
    for (const group of picks) {
        const layers = layersOf(group), key = group.root;
        const refs = [];
        for (const layer of layers) refs.push(await expected(layer, key, 0.3));
        const gains = [];
        for (const [i, layer] of layers.entries()) {
            for (const velocity of [Math.max(layer.lovel, 8), layer.hivel]) {
                const got = s.render(key, velocity, 0.3);
                const scores = refs.map((ref) => align(got, ref, 0.005 * RATE).r);
                const best = scores.indexOf(Math.max(...scores));
                total++;
                if (best === i) right++;
                else wrong.push({ key, velocity, expected: i, got: best });
                const predicted = rms(refs[i]) * velocityGain(layer.r, cc, velocity) * 10 ** ((value(layer.r, "volume", cc, 0) + 20 * Math.log10(value(layer.r, "amplitude", cc, 100) / 100)) / 20);
                gains.push(db(rms(got)) - db(predicted));
            }
        }
        // The overall gain is free (pan law, baked gain); only its spread across velocities and layers counts.
        const median = [...gains].sort((a, b) => a - b)[gains.length >> 1];
        levelErrors.push(...gains.map((g) => g - median));
    }
    result.velocity = { rightSample: `${right}/${total}`, wrong: wrong.slice(0, 6), worstLevelErrorDb: max(levelErrors) };

    // Level steps between neighbouring root keys at velocity 100, against the same step in the source files.
    if (!instrument.drum) {
        const added = [], inSource = [];
        for (let i = 0; i + 1 < roots.length; i++) {
            const level = async (group, key) => [db(rms(s.render(key, 100, 0.5))), db(rms(await expected(zoneFor(key, 100), key, 0.5))) + value(zoneFor(key, 100).r, "volume", cc, 0)];
            const [a, wa] = await level(roots[i], roots[i].hikey), [b, wb] = await level(roots[i + 1], roots[i + 1].lokey);
            inSource.push(wb - wa);
            added.push(b - a - (wb - wa));
        }
        result.neighbourStepDb = { pairs: added.length, worstInSource: max(inSource), worstAddedByConversion: max(added) };
    }

    // Loops: the jump across the seam against the largest sample-to-sample step nearby, and the level either side.
    const jumps = [], levels = [], natural = [], lengths = [];
    for (const sample of s.bank.samples) {
        const x = sample.getAudioData();
        if (!variant.loop) continue;
        const { loopStart: a, loopEnd: b } = sample;
        let local = 1e-9;
        for (let i = -1000; i < 1000; i++) local = Math.max(local, Math.abs(x[b - 1001 + i] - x[b - 1002 + i] || 0), Math.abs(x[a + i + 1] - x[a + i]));
        jumps.push(Math.abs(x[a] - x[b - 1]) / local);
        lengths.push((b - a) / sample.sampleRate);
        levels.push(db(rms(x, a, a + 4800)) - db(rms(x, b - 4800, b)));
        // The same measure inside untouched audio, half a second further on: how much the level moves by itself.
        const m = a + (RATE >> 1);
        natural.push(db(rms(x, m, m + 4800)) - db(rms(x, m - 4800, m)));
    }
    if (variant.loop) result.loop = { samples: jumps.length, worstSeamJumpOverLocalMaxStep: max(jumps), worstLevelStepDb: max(levels), worstLevelStepInUntouchedAudioDb: max(natural), shortestLoopSeconds: +Math.min(...lengths).toFixed(2) };

    // What the hi-hat loses when a closed stroke follows an open one.
    if (instrument.drum && zoneFor(46, 100) && zoneFor(42, 100)) {
        const open = s.render(46, 100, 1), choked = s.render(46, 100, 1, [[0.3, 42, 1]]);
        result.hihatChokeDbAt700ms = +(db(rms(choked, 0.7 * RATE, 0.9 * RATE)) - db(rms(open, 0.7 * RATE, 0.9 * RATE))).toFixed(1);
    }
    result.seconds = Math.round((Date.now() - started) / 1000);
    console.log(format, JSON.stringify(result));
}
await writeFile(join(outDir, `${id}.${variantName}.check.json`), JSON.stringify(report, null, 2) + "\n");
