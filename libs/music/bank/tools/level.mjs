// How loud an instrument is, measured by playing it: the same few notes for every one.
import { loudness, peakOf } from './dsp.mjs';
import { play, RATE } from './engine.mjs';

/**
 * The loudness every instrument is brought to, in LUFS over its loudest 400 ms, at velocity 90. It is as loud as the samples
 * allow: the synthesizer plays a full-scale sample at about this level, and ten tracks together need the room.
 */
export const TARGET = -30;
/** A kit: a hit is over long before 400 ms, so it reads lower than it sounds. */
export const DRUM_TARGET = -34;

const DRUM_KEYS = [36, 38, 42, 46, 49, 51];
const EVERY = 1.6;

export function testNotes(instrument, velocity = 90) {
    const { low, high } = instrument.range;
    const keys = instrument.drums ? DRUM_KEYS : [0.15, 0.32, 0.5, 0.68, 0.85].map((f) => Math.round(low + f * (high - low)));
    return keys.map((key, i) => ({ key, velocity, at: i * EVERY, length: 1 }));
}

/** The mean loudness of the test notes and the highest sample. Silent notes are listed. */
export async function measure(data, instrument, velocity = 90) {
    const notes = testNotes(instrument, velocity);
    const [left, right] = await play(data, notes, notes.length * EVERY);
    const levels = notes.map((n) => {
        const from = Math.round(n.at * RATE);
        const to = Math.round((n.at + EVERY) * RATE);
        return loudness(left.subarray(from, to), right.subarray(from, to), RATE);
    });
    const heard = levels.filter((l) => l > -70);
    return {
        lufs: heard.length > 0 ? heard.reduce((a, b) => a + b, 0) / heard.length : -100,
        peak: Math.max(peakOf(left), peakOf(right)),
        silent: notes.filter((_, i) => levels[i] <= -70).map((n) => n.key),
    };
}
