// node split.mjs <GeneralUser-GS.sf2> <outDir> — one bank per preset (all melodic bank-0 programs and all drum kits),
// SF2 and SF3, then checks each split bank against the full one and the loop seams after Vorbis.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BasicSoundBank, Modulator, SoundBankLoader, SpessaSynthProcessor } from "spessasynth_core";
import { encodeMany } from "./codec.mjs";

const [input, outDir] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
await BasicSoundBank.ready;
const load = async (file) => SoundBankLoader.fromArrayBuffer(new Uint8Array(await readFile(file)).buffer);
const full = await load(input);
const presets = full.presets.filter((p) => p.isDrum || (p.bankMSB === 0 && p.bankLSB === 0));
const Q = { q6: 6, q2: 2 };
const looped = new Set(full.instruments.flatMap((i) => i.zones.filter((z) => z.getGenerator(54, i.globalZone.getGenerator(54, 0)) % 2 === 1).map((z) => z.sample)));
const encoded = {};
const source = full.samples.map((s) => ({ pcm: s.getAudioData(), rate: s.sampleRate }));
for (const [name, q] of Object.entries(Q)) {
    const out = await encodeMany(source, ["-c:a", "libvorbis", "-q:a", String(q), "-f", "ogg"]);
    encoded[name] = new Map(full.samples.map((s, i) => [s.name, new Uint8Array(out[i])]));
}

function single(preset) {
    const bank = new BasicSoundBank("sf2");
    Object.assign(bank.soundBankInfo, full.soundBankInfo, {
        comment: "One preset of GeneralUser GS by S. Christian Collins, split by Mintbeats. Changed version of the original bank. " +
            "Licence: GeneralUser GS License v2.0 (documentation/LICENSE.txt). The author cannot be certain of every sample's origin.",
    });
    bank.defaultModulators = full.defaultModulators.map((m) => Modulator.copyFrom(m));
    bank.clonePreset(preset);
    bank.flush();
    return bank;
}

const rows = [];
for (const preset of presets) {
    const name = `gu.${preset.isDrum ? "drum" : "p"}${String(preset.program).padStart(3, "0")}${preset.isDrum && preset.bankMSB ? `-${preset.bankMSB}` : ""}`;
    const row = { file: name, preset: preset.name, program: preset.program, drum: preset.isDrum, outputs: [] };
    for (const format of ["sf2", "q6", "q2"]) {
        const bank = single(preset);
        if (format !== "sf2") for (const s of bank.samples) s.setRawData(encoded[format].get(s.name), s.sampleLength);
        const buffer = Buffer.from(format === "sf2" ? bank.writeSF2() : bank.writeSF3());
        const file = `${name}.${format === "sf2" ? "sf2" : `${format}.sf3`}`;
        await writeFile(join(outDir, file), buffer);
        row.outputs.push({ file, format, bytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") });
    }
    rows.push(row);
}

async function renderer(bank) {
    const processor = new SpessaSynthProcessor(44100, { effectsEnabled: false, eventsEnabled: false });
    await processor.ready;
    processor.soundBankManager.addSoundBank(bank, "a");
    await processor.ready;
    return (preset) => {
        const channel = preset.isDrum ? 9 : 0;
        processor.stopAll(true);
        if (!preset.isDrum) processor.controllerChange(channel, 0, preset.bankMSB);
        processor.programChange(channel, preset.program);
        const out = new Float32Array(128 * 200), right = new Float32Array(out.length);
        const keys = preset.isDrum ? [36, 38, 42, 49] : [48, 60, 72];
        for (const key of keys) processor.noteOn(channel, key, 100);
        for (let at = 0; at < out.length; at += 128) processor.process(out, right, at, 128);
        return out;
    };
}
// The split SF2 must render what the full bank renders. A fresh synthesizer each, so no state carries over.
const differences = [];
let checked = 0;
for (let i = 0; i < presets.length; i += 4) {
    const preset = presets[i];
    const a = (await renderer(await load(input)))(preset);
    const b = (await renderer(await load(join(outDir, rows[i].outputs[0].file))))(preset);
    const peak = a.reduce((p, v) => Math.max(p, Math.abs(v)), 1e-9);
    const worst = a.reduce((p, v, k) => Math.max(p, Math.abs(v - b[k])), 0);
    checked++;
    if (worst / peak > 0.001) differences.push({ preset: preset.name, relative: +(worst / peak).toFixed(4) });
}

// Loop seams and noise after Vorbis.
const audio = {};
for (const name of Object.keys(Q)) {
    const seam = (x, a, b) => {
        let local = 1e-9;
        for (let i = Math.max(a + 1, b - 200); i < b; i++) local = Math.max(local, Math.abs(x[i] - x[i - 1]));
        for (let i = a + 1; i < Math.min(b, a + 200); i++) local = Math.max(local, Math.abs(x[i] - x[i - 1]));
        return Math.abs(x[a] - x[b - 1]) / local;
    };
    const snr = [];
    let loops = 0, worseSeams = 0, worst = 0;
    for (const s of full.samples) {
        const bank = new BasicSoundBank("sf2");
        const copy = bank.cloneSample(s);
        const original = s.getAudioData();
        copy.setRawData(encoded[name].get(s.name), original.length);
        const x = copy.getAudioData();
        let signal = 1e-12, noise = 1e-12;
        for (let i = 0; i < original.length; i++) {
            signal += original[i] ** 2;
            noise += (original[i] - x[i]) ** 2;
        }
        snr.push(10 * Math.log10(signal / noise));
        if (looped.has(s) && s.loopEnd > s.loopStart + 8) {
            loops++;
            const after = seam(x, s.loopStart, s.loopEnd), before = seam(original, s.loopStart, s.loopEnd);
            if (after > 1 && after > 2 * before) worseSeams++;
            worst = Math.max(worst, after);
        }
    }
    snr.sort((a, b) => a - b);
    audio[name] = { medianSnrDb: +snr[snr.length >> 1].toFixed(1), worst5percentSnrDb: +snr[Math.floor(snr.length * 0.05)].toFixed(1), loops, seamsMadeAudiblyWorse: worseSeams, worstSeamRatio: +worst.toFixed(1) };
}

const sum = (format, filter = () => true) => rows.filter(filter).reduce((n, r) => n + r.outputs.find((o) => o.format === format).bytes, 0);
const median = (format) => rows.map((r) => r.outputs.find((o) => o.format === format).bytes).sort((a, b) => a - b)[rows.length >> 1];
const summary = {
    presetsInFullBank: full.presets.length, split: rows.length, samples: full.samples.length,
    totalBytes: { sf2: sum("sf2"), q6: sum("q6"), q2: sum("q2") },
    medianBytes: { sf2: median("sf2"), q6: median("q6"), q2: median("q2") },
    renderComparison: { checked, differences: differences.slice(0, 8), differing: differences.length },
    audio,
};
await writeFile(join(outDir, "gu.summary.json"), JSON.stringify({ summary, rows }, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 1));
