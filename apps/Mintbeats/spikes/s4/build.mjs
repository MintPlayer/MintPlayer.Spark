// node build.mjs <dataDir> <outDir> — SFZ sets to SF2 and SF3 (two Vorbis qualities), plus the manifest.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BasicSoundBank, BasicSample, BasicInstrument, BasicPreset, Modulator, SPESSASYNTH_DEFAULT_MODULATORS, GeneratorTypes as G, SampleTypes, wavToAudio } from "spessasynth_core";
import { loadSet } from "./fetch.mjs";
import { decode, decodeMany, encodeMany, sampleRate } from "./codec.mjs";
import { select, value, velocityGain, ccDefaults, keyNumber } from "./sfz.mjs";

export const QUALITIES = { "sf3-q6": 6, "sf3-q2": 2 };
// Opcodes the conversion carries, exactly or approximately. Anything else the selected regions use is reported as lost.
const CARRIED = /^(sample|key|lokey|hikey|lovel|hivel|pitch_keycenter|pitch_keytrack|tune|pitch|transpose|volume|amplitude|amp_veltrack|amp_velcurve_\d+|pan|offset|loop_mode|ampeg_(attack|hold|decay|sustain|release)|group|off_by|seq_position|seq_length|trigger|sw_last|sw_default|lorand|hirand|(lo|hi)cc\d+|width)$/;

/** Finds a loop late in a sustained note and crossfades its end into the material before its start. */
function makeLoop(channels, rate) {
    const length = channels[0].length, window = 2048, fade = Math.round(0.35 * rate);
    const mono = Float32Array.from(channels[0], (v, i) => channels.reduce((s, c) => s + c[i], 0));
    const squares = new Float64Array(length + 1);
    for (let i = 0; i < length; i++) squares[i + 1] = squares[i] + mono[i] ** 2;
    const rms = (at) => Math.sqrt((squares[at] - squares[at - 8192]) / 8192);
    let best = { score: Infinity };
    for (let end = Math.round(length * 0.62); end < length * 0.78; end += 4801) {
        for (let start = Math.round(length * 0.25); start < end - 2 * rate; start += 37) {
            let diff = 0, energy = 1e-12;
            for (let i = -window; i < window; i += 8) {
                const a = mono[start + i], b = mono[end + i];
                diff += (a - b) ** 2;
                energy += a * a + b * b;
            }
            const score = diff / energy + 0.5 * Math.abs(Math.log(rms(start) / rms(end)));
            if (score < best.score) best = { score, start, end };
        }
    }
    const { start, end } = best;
    const out = channels.map((c) => {
        const d = c.slice(0, end + 64);
        for (let i = 0; i < fade; i++) {
            const t = ((i + 1) / fade) * (Math.PI / 2);
            d[end - fade + i] = c[end - fade + i] * Math.cos(t) + c[start - fade + i] * Math.sin(t);
        }
        for (let i = 0; i < 64; i++) d[end + i] = c[start + i];
        return d;
    });
    return { channels: out, start, end };
}

/** Selected zones with their audio, gains and envelopes: what both the bank writer and the checker need. */
export async function plan(instrument, variantName, dataDir) {
    const variant = instrument.variants[variantName];
    const set = await loadSet(instrument, dataDir);
    const cc = ccDefaults(set.control);
    const zones = select(set.usable, variant);
    const channels = variant.channels;
    const audio = new Map();
    await decodeMany(await Promise.all(zones.map((z) => set.get(set.samplePath(z.r)))), channels, variant.rate);
    for (const zone of zones) {
        const r = zone.r;
        const path = set.samplePath(r);
        zone.path = path;
        zone.offset = Math.round(value(r, "offset", cc, 0));
        const key = `${path}|${zone.offset}`;
        if (!audio.has(key)) {
            const file = await set.get(path);
            const decoded = await decode(file, channels, variant.rate);
            const sourceRate = variant.rate ? await sampleRate(file) : decoded.rate;
            const cut = Math.round((zone.offset * decoded.rate) / sourceRate);
            let data = decoded.data.map((c) => c.subarray(cut));
            let loop;
            if (variant.loop && r.loop_mode !== "one_shot") {
                const wav = file.endsWith(".wav") ? wavToAudio(await readFile(file)) : {};
                loop = wav.loopEnd ? { channels: data, start: wav.loopStart, end: wav.loopEnd } : makeLoop(data, decoded.rate);
                data = loop.channels;
            } else if (variant.maxSeconds && data[0].length > variant.maxSeconds * decoded.rate) {
                const n = Math.round(variant.maxSeconds * decoded.rate), fade = Math.round(n * 0.25);
                data = data.map((c) => c.slice(0, n).map((v, i) => (i < n - fade ? v : v * Math.cos((((i - (n - fade)) / fade) * Math.PI) / 2) ** 2)));
            }
            const peak = data.reduce((p, c) => c.reduce((q, v) => Math.max(q, Math.abs(v)), p), 0);
            audio.set(key, { data, rate: decoded.rate, loop, peak, index: audio.size, path });
        }
        zone.audio = audio.get(key);
        zone.gainDb = value(r, "volume", cc, 0) + 20 * Math.log10(value(r, "amplitude", cc, 100) / 100);
    }
    // SF2 can only attenuate. Lift the whole set by `shift`, bake as much of it into the samples as their peaks allow,
    // and leave the rest to the player as the instrument's gain.
    const shift = Math.max(...zones.map((z) => z.gainDb));
    const headroom = Math.min(...[...audio.values()].map((a) => -20 * Math.log10(a.peak))) - 1;
    const bake = Math.min(shift, headroom);
    const gain = 10 ** (bake / 20);
    for (const a of audio.values()) a.data = a.data.map((c) => Float32Array.from(c, (v) => v * gain));
    return { set, cc, zones, audio: [...audio.values()], shift, playerGainDb: +(shift - bake).toFixed(2), channels };
}

/** SF2's default velocity modulator is the SFZ curve at amp_veltrack=100; any other response needs its own zones. */
const isSf2Curve = (zone, cc) => value(zone.r, "amp_veltrack", cc, 100) === 100 && !Object.keys(zone.r).some((k) => k.startsWith("amp_velcurve_"));

/** Splits a velocity range so that a fixed attenuation is never more than 0.75 dB off the SFZ curve. */
function velocitySteps(zone, cc) {
    const steps = [];
    for (let v = zone.lovel; v <= zone.hivel; v++) {
        const db = Math.max(-60, 20 * Math.log10(Math.max(1e-4, velocityGain(zone.r, cc, v))));
        const last = steps.at(-1);
        if (last && Math.max(last.max, db) - Math.min(last.min, db) <= 1.5) Object.assign(last, { high: v, min: Math.min(last.min, db), max: Math.max(last.max, db) });
        else steps.push({ low: v, high: v, min: db, max: db });
    }
    return steps.map((s) => ({ low: s.low, high: s.high, db: (s.min + s.max) / 2 }));
}

export function buildBank(instrument, p) {
    const bank = new BasicSoundBank("sf2");
    const source = instrument.source;
    const credit = `${instrument.name} by ${source.author}. ${source.licence} ${source.licenceUrl}. https://github.com/${source.repo}@${source.commit}. Changed: converted from SFZ by Mintbeats.`;
    Object.assign(bank.soundBankInfo, { name: instrument.name, creationDate: new Date("2026-01-01T00:00:00Z"), copyright: source.licence, comment: credit });
    const samples = p.audio.map((a) => a.data.map((data, c) => {
        const s = new BasicSample(`s${a.index}${a.data.length > 1 ? "LR"[c] : ""}`, a.rate, 60, 0, SampleTypes.monoSample, a.loop?.start ?? 0, a.loop?.end ?? data.length - 1);
        s.setAudioData(data, a.rate);
        return s;
    }));
    for (const pair of samples) {
        bank.addSamples(...pair);
        if (pair.length === 2) pair[0].setLinkedSample(pair[1], SampleTypes.leftSample);
    }
    const inst = new BasicInstrument();
    inst.name = instrument.id.slice(0, 20);
    const native = p.zones.every((z) => isSf2Curve(z, p.cc));
    if (!native) {
        const noVelocity = Modulator.copyFrom(SPESSASYNTH_DEFAULT_MODULATORS[0]);
        noVelocity.transformAmount = 0;
        inst.globalZone.addModulators(noVelocity);
    }
    const chokes = new Set(p.zones.flatMap((z) => (z.r.off_by ? [z.r.off_by, z.r.group] : [])));
    for (const zone of p.zones) {
        const r = zone.r, pair = samples[zone.audio.index];
        const tune = value(r, "tune", p.cc, 0) + value(r, "pitch", p.cc, 0) + 100 * +(r.transpose ?? 0);
        const seconds = (name, fallback) => value(r, `ampeg_${name}`, p.cc, fallback);
        const timecents = (s) => Math.max(-12000, Math.min(8000, Math.round(1200 * Math.log2(Math.max(s, 0.001)))));
        for (const step of native ? [{ low: zone.lovel, high: zone.hivel, db: 0 }] : velocitySteps(zone, p.cc)) {
            pair.forEach((sample, c) => {
                const z = inst.createZone(sample);
                z.keyRange = { min: zone.lokey, max: zone.hikey };
                z.velRange = { min: step.low, max: step.high };
                const gens = [
                    [G.overridingRootKey, zone.root],
                    [G.fineTune, Math.round(tune) % 100],
                    [G.coarseTune, Math.trunc(Math.round(tune) / 100)],
                    [G.scaleTuning, +(r.pitch_keytrack ?? 100)],
                    [G.initialAttenuation, Math.max(0, Math.round((p.shift - zone.gainDb - step.db) * 10))],
                    [G.pan, Math.max(-500, Math.min(500, (pair.length === 2 ? (c ? 500 : -500) : 0) + 5 * value(r, "pan", p.cc, 0)))],
                    [G.attackVolEnv, timecents(seconds("attack", 0))],
                    [G.holdVolEnv, timecents(seconds("hold", 0))],
                    [G.decayVolEnv, timecents(seconds("decay", 0))],
                    [G.sustainVolEnv, Math.round(Math.min(1440, -200 * Math.log10(Math.max(seconds("sustain", 100), 0.001) / 100)))],
                    // one_shot ignores note-off, which SF2 lacks: a release far longer than the sample comes closest.
                    [G.releaseVolEnv, r.loop_mode === "one_shot" ? 8000 : timecents(seconds("release", 0.001))],
                    [G.sampleModes, zone.audio.loop ? 1 : 0],
                ];
                if (chokes.has(r.group)) gens.push([G.exclusiveClass, 1]);
                for (const [type, v] of gens) z.setGenerator(type, v, true);
            });
        }
    }
    bank.addInstruments(inst);
    const preset = new BasicPreset(bank);
    preset.name = instrument.id.slice(0, 20);
    preset.program = instrument.program;
    preset.isGMGSDrum = !!instrument.drum;
    preset.createZone(inst);
    bank.addPresets(preset);
    bank.flush();
    return bank;
}

export async function writeBanks(makeBank, outDir, name) {
    const sizes = {};
    const files = {};
    const save = async (format, buffer) => {
        const file = `${name}.${format === "sf2" ? "sf2" : `${format.slice(4)}.sf3`}`;
        await writeFile(join(outDir, file), Buffer.from(buffer));
        files[format] = file;
        sizes[format] = buffer.byteLength;
    };
    await save("sf2", makeBank().writeSF2({ software: "mintbeats-s4" }));
    for (const [format, q] of Object.entries(QUALITIES)) {
        const bank = makeBank();
        const pcm = bank.samples.map((s) => ({ pcm: s.getAudioData(), rate: s.sampleRate }));
        const encoded = await encodeMany(pcm, ["-c:a", "libvorbis", "-q:a", String(q), "-f", "ogg"]);
        bank.samples.forEach((s, i) => s.setRawData(new Uint8Array(encoded[i]), pcm[i].pcm.length));
        await save(format, bank.writeSF3({ software: "mintbeats-s4" }));
    }
    return { files, sizes };
}

if (import.meta.main) {
    const [dataDir, outDir, only] = process.argv.slice(2);
    await mkdir(outDir, { recursive: true });
    const instruments = JSON.parse(await readFile(new URL("instruments.json", import.meta.url), "utf8"));
    const sha = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");
    for (const instrument of instruments.filter((i) => !only || i.id === only)) {
        for (const variant of Object.keys(instrument.variants)) {
            const p = await plan(instrument, variant, dataDir);
            const name = `${instrument.id}.${variant}`;
            const { files, sizes } = await writeBanks(() => buildBank(instrument, p), outDir, name);
            const points = p.audio.reduce((n, a) => n + a.data.length * a.data[0].length, 0);
            const opus = {};
            for (const kbit of [64, 96]) {
                const pcm = p.audio.flatMap((a) => a.data.map((c) => ({ pcm: c, rate: a.rate })));
                const encoded = await encodeMany(pcm, ["-ar", "48000", "-c:a", "libopus", "-b:a", `${kbit}k`, "-f", "ogg"]);
                const total = encoded.reduce((n, b) => n + b.length, 0);
                opus[`opus${kbit}`] = total;
            }
            const opcodes = [...new Set(p.zones.flatMap((z) => Object.keys(z.r)))].sort();
            // Controller modulation of an opcode that is carried is applied once, at the controller's default.
            const frozen = opcodes.filter((k) => !CARRIED.test(k) && /_(oncc|curvecc|cc)\d+$/.test(k));
            const lost = opcodes.filter((k) => !CARRIED.test(k) && !frozen.includes(k) && !/_label$/.test(k));
            const used = opcodes.filter((k) => CARRIED.test(k));
            const inputs = [];
            for (const path of [...new Set(p.zones.map((z) => z.path))].sort()) inputs.push({ path, sha256: await sha(await p.set.get(path)) });
            const licenceFiles = [];
            for (const path of instrument.source.licenceFiles) licenceFiles.push({ path, sha256: await sha(await p.set.get(path)) });
            const outputs = [];
            for (const [format, file] of Object.entries(files)) outputs.push({ file, format, bytes: sizes[format], sha256: await sha(join(outDir, file)) });
            const changes = [
                "Converted from SFZ to a SoundFont bank",
                `Kept ${p.audio.length} samples of ${p.set.usable.length} playable regions; release, pedal and resonance samples and extra round robins dropped`,
                p.channels === 1 ? "Mixed down to mono" : null,
                instrument.variants[variant].rate ? `Resampled to ${instrument.variants[variant].rate} Hz` : null,
                p.audio.some((a) => a.loop) ? "Added loop points with a 0.35 s crossfade; audio after the loop removed" : null,
                instrument.variants[variant].maxSeconds ? `Cut to ${instrument.variants[variant].maxSeconds} s with a fade-out` : null,
                "Trimmed the sample start where the SFZ asks for an offset; changed sample gain; 16-bit",
                "Velocity response mapped to SoundFont velocity handling; velocity ranges and root keys redistributed",
            ].filter(Boolean);
            const manifest = {
                id: instrument.id, variant, name: instrument.name,
                program: instrument.program, drum: !!instrument.drum, playerGainDb: p.playerGainDb,
                source: { url: `https://github.com/${instrument.source.repo}`, commit: instrument.source.commit, sfz: instrument.source.sfz, licenceFiles },
                author: instrument.source.author, licence: instrument.source.licence, licenceUrl: instrument.source.licenceUrl,
                changes, outputs, inputs,
                stats: { zones: p.zones.length, samples: p.audio.length, decodedBytes: points * 4, ...opus, opcodesCarried: used, opcodesFrozenAtDefault: frozen, opcodesLost: lost },
            };
            await writeFile(join(outDir, `${name}.manifest.json`), JSON.stringify(manifest, null, 2) + "\n");
            console.log(name, JSON.stringify({ ...sizes, decoded: points * 4, ...opus, gain: p.playerGainDb, shift: +p.shift.toFixed(1), frozen: frozen.length, lost }));
        }
    }
}
