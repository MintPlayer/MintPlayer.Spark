// Writes zones as a SoundFont, and cuts one preset out of a bigger one. SF2 is 16-bit PCM, SF3 the same with Vorbis samples.
import { BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes as G, Modulator, SPESSASYNTH_DEFAULT_MODULATORS, SampleTypes, SoundBankLoader } from 'spessasynth_core';
import { encodeVorbis } from './audio.mjs';
import { softClip } from './dsp.mjs';

const DATE = new Date('2026-01-01T00:00:00Z');

/** Splits a velocity range so that a fixed attenuation is never more than 0.75 dB off the SFZ curve. */
function velocitySteps(zone) {
    if (zone.velocityDb === undefined) return [{ low: zone.lovel, high: zone.hivel, db: 0 }];
    const steps = [];
    for (let v = zone.lovel; v <= zone.hivel; v++) {
        const db = zone.velocityDb(v);
        const last = steps.at(-1);
        if (last && Math.max(last.max, db) - Math.min(last.min, db) <= 1.5) Object.assign(last, { high: v, min: Math.min(last.min, db), max: Math.max(last.max, db) });
        else steps.push({ low: v, high: v, min: db, max: db });
    }
    return steps.map((s) => ({ low: s.low, high: s.high, db: (s.min + s.max) / 2 }));
}

const timecents = (seconds) => Math.max(-12000, Math.min(8000, Math.round(1200 * Math.log2(Math.max(seconds, 0.001)))));

/** A bank with one preset. `gainDb` goes into the samples on top of each zone's own. */
export function zoneBank({ name, program, drums, comment, licence }, plan, gainDb) {
    const bank = new BasicSoundBank('sf2');
    Object.assign(bank.soundBankInfo, { name, creationDate: DATE, copyright: licence, comment });
    const samples = new Map();
    const ids = new Map();
    const sampleOf = (zone) => {
        const gain = 10 ** ((zone.gainDb + gainDb) / 20);
        // Zones that share a recording and a gain share a sample.
        if (!ids.has(zone.data)) ids.set(zone.data, ids.size);
        const key = `${ids.get(zone.data)}|${gain.toFixed(5)}`;
        if (!samples.has(key)) {
            const data = softClip(zone.data, gain);
            const sample = new BasicSample(`s${samples.size}`, plan.rate, 60, 0, SampleTypes.monoSample, zone.loop?.start ?? 0, zone.loop?.end ?? data.length - 1);
            sample.setAudioData(data, plan.rate);
            samples.set(key, sample);
            bank.addSamples(sample);
        }
        return samples.get(key);
    };
    const instrument = new BasicInstrument();
    instrument.name = name.slice(0, 20);
    if (plan.zones.some((z) => z.velocityDb !== undefined)) {
        const noVelocity = Modulator.copyFrom(SPESSASYNTH_DEFAULT_MODULATORS[0]);
        noVelocity.transformAmount = 0;
        instrument.globalZone.addModulators(noVelocity);
    }
    for (const zone of plan.zones) {
        const sample = sampleOf(zone);
        const tune = Math.round(zone.tune);
        for (const step of velocitySteps(zone)) {
            const z = instrument.createZone(sample);
            z.keyRange = { min: zone.lokey, max: zone.hikey };
            z.velRange = { min: step.low, max: step.high };
            const generators = [
                [G.overridingRootKey, zone.root],
                [G.fineTune, tune % 100],
                [G.coarseTune, Math.trunc(tune / 100)],
                [G.scaleTuning, zone.keytrack],
                [G.initialAttenuation, Math.max(0, Math.round(-step.db * 10))],
                [G.pan, Math.max(-500, Math.min(500, 5 * zone.pan))],
                [G.attackVolEnv, timecents(zone.env.attack)],
                [G.holdVolEnv, timecents(zone.env.hold)],
                [G.decayVolEnv, timecents(zone.env.decay)],
                [G.sustainVolEnv, Math.round(Math.min(1440, -200 * Math.log10(Math.max(zone.env.sustain, 0.001) / 100)))],
                // A hit ignores the note off, which SF2 lacks: a release far longer than the sample comes closest.
                [G.releaseVolEnv, zone.oneShot ? 8000 : timecents(zone.env.release)],
                [G.sampleModes, zone.loop ? 1 : 0],
            ];
            if (zone.choke !== undefined) generators.push([G.exclusiveClass, zone.choke]);
            for (const [type, v] of generators) z.setGenerator(type, v, true);
        }
    }
    bank.addInstruments(instrument);
    const preset = new BasicPreset(bank);
    preset.name = name.slice(0, 20);
    preset.program = program;
    preset.isGMGSDrum = drums;
    preset.createZone(instrument);
    bank.addPresets(preset);
    bank.flush();
    return bank;
}

export const loadBank = async (bytes) => {
    await BasicSoundBank.ready;
    return SoundBankLoader.fromArrayBuffer(new Uint8Array(bytes).slice().buffer);
};

/** One preset of a bank, on its own. */
export function presetBank(full, preset, comment) {
    const bank = new BasicSoundBank('sf2');
    Object.assign(bank.soundBankInfo, full.soundBankInfo, { comment, creationDate: DATE });
    bank.defaultModulators = full.defaultModulators.map((m) => Modulator.copyFrom(m));
    bank.clonePreset(preset);
    bank.flush();
    return bank;
}

export const sf2Bytes = (bank) => new Uint8Array(bank.writeSF2({ software: 'mintbeats-bank' }));

/** A shorter sample is kept as PCM: it saves next to nothing, and Vorbis is at its worst there. */
const SHORTEST_VORBIS = 8192;

/** The jump where a loop closes, against the largest step between samples around it. */
function seam(x, start, end) {
    let local = 1e-9;
    for (let i = Math.max(start + 1, end - 200); i < end; i++) local = Math.max(local, Math.abs(x[i] - x[i - 1]));
    for (let i = start + 1; i < Math.min(end, start + 200); i++) local = Math.max(local, Math.abs(x[i] - x[i - 1]));
    return Math.abs(x[start] - x[end - 1]) / local;
}

/** The bank as SF3. It changes the bank's samples, so it is the last thing done with it. */
export async function sf3Bytes(bank, quality) {
    const samples = bank.samples.filter((s) => s.getAudioData().length >= SHORTEST_VORBIS);
    const pcm = samples.map((s) => ({ pcm: s.getAudioData(), rate: s.sampleRate }));
    const encoded = await encodeVorbis(pcm, quality);
    samples.forEach((s, i) => {
        const before = s.loopStart > 0 && s.loopEnd > s.loopStart + 8 ? seam(pcm[i].pcm, s.loopStart, s.loopEnd) : undefined;
        s.setRawData(encoded[i], pcm[i].pcm.length);
        if (before === undefined) return;
        const after = seam(s.getAudioData(), s.loopStart, s.loopEnd);
        // A loop that Vorbis would make click stays as it was.
        if (after > 1 && after > 2 * before) s.setAudioData(pcm[i].pcm, pcm[i].rate);
    });
    return new Uint8Array(bank.writeSF3({ software: 'mintbeats-bank' }));
}

/** Bytes of memory the samples take once decoded to 32-bit floats. */
export const decodedBytes = (bank) => bank.samples.reduce((n, s) => n + s.getAudioData().length * 4, 0);
