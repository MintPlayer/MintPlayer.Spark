// Makes the two files of one instrument: a recorded one from its recipe, or a preset of GeneralUser GS; and the report of what was done.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GeneratorTypes as G } from 'spessasynth_core';
import { openSet, sha256 } from './fetch.mjs';
import { decodedBytes, loadBank, presetBank, sf2Bytes, sf3Bytes, zoneBank } from './sf.mjs';
import { DRUM_TARGET, measure, TARGET } from './level.mjs';
import { planZones } from './zones.mjs';
import { peakOf, softClip } from './dsp.mjs';
import { SETS } from './sources.mjs';

const VARIANTS = ['medium', 'small'];
/**
 * How far the loudest sample may pass full scale to reach the target; it is bent below it (softClip). A plucked or struck note
 * stands far above its own loudness for a few milliseconds, where that is not heard; a held note hardly takes any.
 */
const OVER_DB = { sustain: 2, decay: 6, piano: 5, drums: 0, generaluser: 3 };
const dataOf = (instrument, bytes) => ({ kind: 'soundfont', bank: bytes.slice().buffer, program: instrument.program, drums: instrument.drums });
const db = (x) => 20 * Math.log10(x);
const round = (x) => +x.toFixed(1);

async function save(out, instrument, variant, bytes) {
    const hash = sha256(bytes);
    const file = `instruments/${instrument.slug}.${variant}.${hash.slice(0, 8)}.sf3`;
    await writeFile(join(out, file), bytes);
    return { file, bytes: bytes.length, sha256: hash };
}

function changesOfRecipe(recipe, variants) {
    const shape = (v) => `${v.layers ?? 1} velocity layer(s), ${v.rate / 1000} kHz`;
    return [
        'Converted from SFZ to a SoundFont with Ogg Vorbis samples',
        `Fewer pitches and layers kept (medium: ${shape(variants.medium)}; small: ${shape(variants.small)}); release, pedal and resonance samples and extra round robins dropped`,
        'Mixed down to mono, silence at the start cut, resampled',
        recipe.kind === 'sustain' ? 'Loop points added with a crossfade; audio after the loop removed' : 'Cut to length with a fade-out',
        recipe.kind === 'drums' ? 'Overhead microphones only' : 'Loudness of neighbouring pitches evened out',
        recipe.pitched ? 'Tuning corrected where a recording was measurably off' : null,
        'Loudness matched to the other instruments of the bank',
    ].filter(Boolean);
}

/** `fill`: keys of the standard kit that the recorded kit has no sound for, taken from GeneralUser GS. */
export async function makeRecorded(instrument, dataDir, out) {
    const recipe = instrument.recipe;
    const opened = new Map();
    const sources = (id) => opened.get(id) ?? opened.set(id, openSet(id, dataDir)).get(id);
    const set = SETS[recipe.parts[0].set];
    const about = {
        name: instrument.names.en,
        program: instrument.program,
        drums: instrument.drums,
        licence: set.licence,
        comment: `${instrument.names.en} from ${set.title} by ${set.author}. ${set.licence} ${set.licenceUrl}. https://github.com/${set.repo}@${set.commit}. Changed by Mintbeats.`,
    };
    const report = { id: instrument.id, variants: {}, sets: [...new Set(recipe.parts.map((p) => p.set))], changes: changesOfRecipe(recipe, recipe.variants) };
    for (const variant of VARIANTS) {
        const settings = recipe.variants[variant];
        const plan = await planZones(recipe, settings, sources);
        // First at a gain that cannot clip a sample, then at the one that reaches the target, as far as the samples' peaks allow.
        const room = -db(plan.peak) + OVER_DB[recipe.kind];
        const first = Math.min(0, room);
        const measured = await measure(dataOf(instrument, sf2Bytes(zoneBank(about, plan, first))), instrument);
        const gain = Math.min(first + (instrument.drums ? DRUM_TARGET : TARGET) - measured.lufs, room);
        const bank = zoneBank(about, plan, gain);
        const after = await measure(dataOf(instrument, sf2Bytes(bank)), instrument);
        const decoded = decodedBytes(bank);
        const bytes = await sf3Bytes(bank, settings.quality);
        report.variants[variant] = { ...(await save(out, instrument, variant, bytes)), decodedBytes: decoded };
        report[variant] = { lufs: round(after.lufs), peak: +after.peak.toFixed(2), gainDb: round(gain), zones: plan.zones.length, tuning: plan.tuning };
    }
    report.inputs = [...opened.values()].flatMap((s) => [...s.used].map(([path, hash]) => ({ set: s.id, path, sha256: hash })));
    return report;
}

let general;

async function generalUser(dataDir) {
    general ??= (async () => {
        const source = openSet('generaluser', dataDir);
        const bytes = await readFile(await source.get(SETS.generaluser.bank));
        return { source, bank: await loadBank(bytes) };
    })();
    return general;
}

/**
 * A cut goes into the samples. A boost goes there as far as their peaks allow, and then into the attenuation of the zones:
 * the same amount off every zone, so no further than the least attenuated one, which keeps their balance.
 */
function applyGain(bank, gainDb) {
    const room = -db(Math.max(...bank.samples.map((s) => peakOf(s.getAudioData())), 1e-4)) + OVER_DB.generaluser;
    const baked = Math.min(gainDb, room);
    const factor = 10 ** (baked / 20);
    for (const sample of bank.samples) sample.setAudioData(softClip(sample.getAudioData(), factor), sample.sampleRate);
    const rest = Math.round((gainDb - baked) * 10);
    if (rest <= 0) return;
    for (const instrument of bank.instruments) {
        const attenuation = (z) => z.getGenerator(G.initialAttenuation, instrument.globalZone.getGenerator(G.initialAttenuation, 0));
        const off = Math.min(rest, ...instrument.zones.map(attenuation));
        if (off > 0) for (const zone of instrument.zones) zone.setGenerator(G.initialAttenuation, attenuation(zone) - off, true);
    }
}

export async function makeGeneralUser(instrument, dataDir, out) {
    const { source, bank: full } = await generalUser(dataDir);
    const preset = full.presets.find((p) => p.program === instrument.program && p.isDrum === instrument.drums && p.bankMSB === 0 && p.bankLSB === 0);
    if (preset === undefined) throw new Error(`GeneralUser GS has no ${instrument.id}`);
    const set = SETS.generaluser;
    const comment = `One preset of ${set.title} by ${set.author}, split and changed by Mintbeats. ${set.licence}. ${set.caveat}`;
    const single = () => presetBank(full, preset, comment);
    const target = instrument.drums ? DRUM_TARGET : TARGET;
    const before = await measure(dataOf(instrument, sf2Bytes(single())), instrument);
    let gain = target - before.lufs;
    let adjusted = single();
    applyGain(adjusted, gain);
    let after = await measure(dataOf(instrument, sf2Bytes(adjusted)), instrument);
    // Attenuation in a SoundFont is not always taken decibel for decibel: once more with what is still missing.
    if (Math.abs(target - after.lufs) > 1) {
        gain += target - after.lufs;
        adjusted = single();
        applyGain(adjusted, gain);
        after = await measure(dataOf(instrument, sf2Bytes(adjusted)), instrument);
    }
    const report = {
        id: instrument.id,
        variants: {},
        sets: ['generaluser'],
        changes: ['One preset cut out of the bank', 'Samples re-encoded as Ogg Vorbis', 'Loudness matched to the other instruments of the bank'],
    };
    const decoded = decodedBytes(adjusted);
    for (const [variant, quality] of [['medium', 5], ['small', 2]]) {
        const copy = single();
        applyGain(copy, gain);
        report.variants[variant] = { ...(await save(out, instrument, variant, await sf3Bytes(copy, quality))), decodedBytes: decoded };
        report[variant] = { lufs: round(after.lufs), peak: +after.peak.toFixed(2), gainDb: round(gain), silent: after.silent };
    }
    report.inputs = [...source.used].map(([path, hash]) => ({ set: source.id, path, sha256: hash }));
    return report;
}
