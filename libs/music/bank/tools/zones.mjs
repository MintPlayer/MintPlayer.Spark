// From a recipe to zones with their audio: which recordings are kept, where each sounds, tuned, evened out and cut to size.
import { loadSfz, pooled } from './fetch.mjs';
import { ccDefaults, ranges, value, velocityGain } from './sfz.mjs';
import { decodeMany } from './audio.mjs';
import { cut, hzOf, loudness, partialOf, softClip, makeLoop, peakOf, pitchOf, rmsOf, trimStart } from './dsp.mjs';
import { CYMBAL_KEYS, MAIN_KEYS } from './recipes.mjs';

const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1];

/** `count` of `list`, spread evenly, the ends included; one is the middle. */
function spread(list, count) {
    if (list.length <= count) return list;
    if (count === 1) return [list[list.length >> 1]];
    return Array.from({ length: count }, (_, i) => list[Math.round((i * (list.length - 1)) / (count - 1))]);
}

/** One region per velocity range, softest first; a second take of the same range is dropped. */
function layersOf(entries) {
    const seen = new Map();
    for (const e of entries) {
        const key = `${e.lovel}-${e.hivel}`;
        if (!seen.has(key)) seen.set(key, e);
    }
    return [...seen.values()].sort((a, b) => a.lovel + a.hivel - (b.lovel + b.hivel) || a.hivel - b.hivel);
}

/** Gives the kept layers the velocities between them. */
function velocityRanges(layers) {
    const bounds = layers.slice(0, -1).map((z, i) => Math.floor((z.lovel + z.hivel + layers[i + 1].lovel + layers[i + 1].hivel) / 4));
    return layers.map((z, i) => ({ ...z, lovel: i === 0 ? 1 : bounds[i - 1] + 1, hivel: i === layers.length - 1 ? 127 : bounds[i] }));
}

const envelope = (r, cc) => ({
    attack: value(r, 'ampeg_attack', cc, 0),
    hold: value(r, 'ampeg_hold', cc, 0),
    decay: value(r, 'ampeg_decay', cc, 0),
    sustain: value(r, 'ampeg_sustain', cc, 100),
    release: value(r, 'ampeg_release', cc, 0.001),
});

const shifted = (range, by) => ({ ...range, lokey: range.lokey + by, hikey: range.hikey + by, root: range.root + by });

/** Every usable region of a recipe's parts, described alike. */
async function regionsOf(recipe, sources) {
    const all = [];
    for (const part of recipe.parts) {
        // Some mappings name their pitches as written, an octave below what the recording sounds.
        const octave = part.octave ?? 0;
        const source = sources(part.set);
        const { control, regions, samplePath } = await loadSfz(source, part.sfz, part.only);
        const cc = ccDefaults(control);
        for (const r of regions) {
            all.push({
                ...shifted(ranges(r), octave),
                part,
                source,
                r,
                cc,
                path: samplePath(r),
                tune: value(r, 'tune', cc, 0) + value(r, 'pitch', cc, 0) + 100 * Number(r.transpose ?? 0),
                gainDb: value(r, 'volume', cc, 0) + 20 * Math.log10(value(r, 'amplitude', cc, 100) / 100),
            });
        }
    }
    return all;
}

/** The kept pitches of each part and the keys each one covers. */
function melodicZones(recipe, variant, regions) {
    const zones = [];
    const kept = recipe.parts.map((part) => {
        const mine = regions.filter((e) => e.part === part);
        const roots = [...new Set(mine.map((e) => e.root))].sort((a, b) => a - b);
        const inside = roots.filter((root) => root >= (part.low ?? 0) - 2 && root <= (part.high ?? 127) + 2);
        return { part, mine, roots: spread(inside.length > 0 ? inside : roots, variant.roots) };
    });
    for (const { part, mine, roots } of kept) {
        const low = part.low ?? 0;
        const high = part.high ?? 127;
        for (const [i, root] of roots.entries()) {
            const lokey = i === 0 ? low : Math.max(low, Math.floor((roots[i - 1] + root) / 2) + 1);
            const hikey = i === roots.length - 1 ? high : Math.min(high, Math.floor((root + roots[i + 1]) / 2));
            if (hikey < lokey) continue;
            let layers = layersOf(mine.filter((m) => m.root === root));
            // A piano recorded at 16 strengths: its very softest are hardly ever played.
            if (layers.length > 8) layers = layers.slice(3, -1);
            for (const e of velocityRanges(spread(layers, variant.layers))) zones.push({ ...e, lokey, hikey });
        }
    }
    return zones;
}

function drumZones(variant, regions) {
    const zones = whistleZones(regions.filter((e) => e.part.whistles));
    for (const [key, list] of Map.groupBy(regions.filter((e) => !e.part.whistles), (e) => e.lokey)) {
        if (key < 35 || key > 81) continue;
        const count = MAIN_KEYS.includes(key) ? variant.mainLayers : variant.layers;
        const layers = layersOf(list);
        // With one layer, a firm hit: it is the one a beat is made of.
        const kept = count === 1 ? [layers[Math.floor((layers.length - 1) * 0.7)]] : spread(layers, count);
        for (const e of velocityRanges(kept)) zones.push({ ...e, lokey: key, hikey: key, root: e.root });
    }
    return zones;
}

/** A region played on keys of its own at the pitch it was recorded at, cut short. */
function whistleZones(regions) {
    if (regions.length === 0) return [];
    const highest = regions.reduce((a, b) => (b.root > a.root ? b : a));
    return Object.entries(highest.part.whistles).map(([key, seconds]) => ({ ...highest, lokey: Number(key), hikey: Number(key), root: Number(key), lovel: 1, hivel: 127, seconds }));
}

/** The longest a sample of a zone may be. */
function secondsOf(recipe, variant, zone) {
    if (zone.seconds !== undefined) return zone.seconds;
    if (recipe.kind === 'drums') return CYMBAL_KEYS.includes(zone.lokey) ? variant.cymbalSeconds : variant.seconds;
    if (!Array.isArray(variant.seconds)) return variant.seconds;
    // Low strings ring much longer than high ones.
    const [low, high] = variant.seconds;
    return low + (high - low) * Math.max(0, Math.min(1, (zone.root - 33) / 63));
}

/** SFZ exclusive groups that cut each other, as SF2 exclusive classes: one number for every family. */
function chokeClasses(zones) {
    const family = new Map();
    const of = (g) => {
        while (family.has(g) && family.get(g) !== g) g = family.get(g);
        return g;
    };
    for (const z of zones) {
        if (z.r.off_by === undefined) continue;
        const a = of(z.r.group ?? z.r.off_by);
        const b = of(z.r.off_by);
        family.set(a, b);
        family.set(b, b);
    }
    const numbers = new Map();
    for (const z of zones) {
        const g = z.r.group;
        if (g === undefined || !family.has(g)) continue;
        const root = of(g);
        if (!numbers.has(root)) numbers.set(root, numbers.size + 1);
        z.choke = numbers.get(root);
    }
}

/**
 * Measures what a sample's pitch is against its key and corrects what is out. Returns notes for the build log.
 * A piano keeps its stretch: its high strings are tuned sharp on purpose, up to about 20 cents.
 */
function correctPitch(recipe, zones, rate) {
    const notes = [];
    const done = new Map();
    for (const zone of zones) {
        const key = `${zone.path}|${zone.root}|${zone.tune}`;
        if (!done.has(key)) {
            const expected = hzOf(zone.root) * 2 ** (-zone.tune / 1200);
            const from = recipe.kind === 'sustain' ? 0.4 : 0.08;
            // A piano's top strings are a thud and one partial: only the spectrum tells their pitch.
            const { cents, clarity } = recipe.pitched === 'keep-stretch' && zone.root >= 84 ? partialOf(zone.raw, rate, expected) : pitchOf(zone.raw, rate, expected, from, 1.6);
            let correction = 0;
            if (recipe.pitched === 'keep-stretch') {
                const allowed = 30 * Math.max(0, (zone.root - 72) / 36);
                if (clarity > 0.6 && (cents > allowed + 8 || cents < -12) && Math.abs(cents) < 130) correction = -(cents - (cents > 0 ? allowed : 0));
            } else if (clarity > 0.6 && Math.abs(cents) > 6 && Math.abs(cents) < 70) {
                correction = -cents;
            }
            if (Math.abs(cents) > 25 || correction !== 0) notes.push({ root: zone.root, cents: Math.round(cents), clarity: +clarity.toFixed(2), corrected: Math.round(correction) });
            done.set(key, correction);
        }
        zone.tune += done.get(key);
    }
    return notes;
}

/** Brings each recorded pitch towards the loudness of its neighbours, so that a scale does not jump. */
function evenOut(zones, rate) {
    const level = (z) => 20 * Math.log10(rmsOf(z.data, 0, Math.round(1.2 * rate)) + 1e-9) + z.gainDb;
    const top = new Map();
    for (const z of zones) {
        const key = `${z.part.sfz}|${z.root}`;
        if (!top.has(key) || z.hivel > top.get(key).hivel) top.set(key, z);
    }
    const loud = [...top.values()].sort((a, b) => a.root - b.root);
    const levels = loud.map(level);
    const target = new Map(loud.map((z, i) => [z.root, median(levels.slice(Math.max(0, i - 3), i + 4))]));
    for (const z of zones) {
        const wanted = target.get(z.root);
        if (wanted !== undefined) z.gainDb += Math.max(-24, Math.min(24, wanted - level(z)));
    }
    // A soft layer brought up this far can carry a click far above the rest, which would then set the level of the whole
    // instrument: it is bent down to the highest peak of the loud layers.
    const limit = Math.max(...loud.map((z) => peakOf(z.data) * 10 ** (z.gainDb / 20)));
    for (const z of zones) {
        const gain = 10 ** (z.gainDb / 20);
        if (peakOf(z.data) * gain <= limit) continue;
        z.data = softClip(z.data, gain / limit);
        z.gainDb = 20 * Math.log10(limit);
    }
}

/** How loud each piece of a kit is next to the kick, in dB. Percussion that is not named sits at -8. */
const KIT_BALANCE = {
    35: 0, 36: 0, 37: -6, 38: 0, 39: -3, 40: 0, 41: -1, 42: -10, 43: -1, 44: -12, 45: -1, 46: -8, 47: -2,
    48: -1, 49: -3, 50: -1, 51: -9, 53: -8, 55: -5, 57: -4, 59: -9,
};
/** Drum hits may lose this much of their first peak to be heard: it is not heard as distortion. */
const CLIP_DB = 4;

/** Sets every piece by its hardest hit, keeping the steps between its layers as recorded. */
function balanceKit(zones, rate) {
    const pieces = [...Map.groupBy(zones, (z) => z.lokey)].map(([key, list]) => {
        const top = list.reduce((a, b) => (b.hivel > a.hivel ? b : a));
        const level = loudness(top.data, top.data, rate);
        const room = -20 * Math.log10(Math.max(...list.map((z) => peakOf(z.data))) + 1e-9) + CLIP_DB;
        return { list, level, room, wanted: KIT_BALANCE[key] ?? -8 };
    });
    // As loud as kick and snare can be.
    const reference = median(pieces.filter((p) => p.wanted === 0).map((p) => p.level + p.room));
    for (const piece of pieces) {
        const gain = Math.min(piece.room, reference + piece.wanted - piece.level);
        for (const z of piece.list) {
            z.data = softClip(z.data, 10 ** (gain / 20));
            z.gainDb = 0;
        }
    }
}

/**
 * The zones of a recorded instrument or kit in one size, each with `data` (Float32Array at `rate`), a loop when it is held,
 * and the gain already in the samples.
 */
export async function planZones(recipe, variant, sources) {
    const regions = await regionsOf(recipe, sources);
    const zones = recipe.kind === 'drums' ? drumZones(variant, regions) : melodicZones(recipe, variant, regions);
    const rate = variant.rate;
    const files = new Map();
    await pooled(zones, 6, async (z) => files.set(z, await z.source.get(z.path)));
    const unique = [...new Set(files.values())];
    const decoded = new Map((await decodeMany(unique, rate)).map((data, i) => [unique[i], data]));
    for (const z of zones) {
        const offset = Math.round((Number(z.r.offset ?? 0) * rate) / 44_100);
        z.raw = trimStart(decoded.get(files.get(z)).subarray(offset), rate, recipe.kind === 'sustain' ? 0.04 : 0.01);
    }
    const tuning = recipe.pitched ? correctPitch(recipe, zones, rate) : [];
    const shaped = new Map();
    for (const z of zones) {
        const seconds = secondsOf(recipe, variant, z);
        const key = `${z.path}|${z.r.offset ?? 0}|${seconds}`;
        if (!shaped.has(key)) {
            const loop = recipe.kind === 'sustain' ? makeLoop(z.raw, rate, seconds) : undefined;
            shaped.set(key, loop ? { data: loop.data, loop: { start: loop.start, end: loop.end } } : { data: cut(z.raw, rate, seconds) });
        }
        Object.assign(z, shaped.get(key));
    }
    if (recipe.kind === 'drums') balanceKit(zones, rate);
    else evenOut(zones, rate);
    for (const z of zones) {
        const r = z.r;
        z.env = envelope(r, z.cc);
        z.oneShot = r.loop_mode === 'one_shot';
        z.keytrack = Number(r.pitch_keytrack ?? 100);
        z.pan = value(r, 'pan', z.cc, 0);
        // SF2's own velocity curve is that of SFZ at amp_veltrack=100; another response needs zones of its own.
        const ownCurve = value(r, 'amp_veltrack', z.cc, 100) !== 100 || Object.keys(r).some((k) => k.startsWith('amp_velcurve_'));
        if (ownCurve) z.velocityDb = (v) => Math.max(-60, 20 * Math.log10(Math.max(1e-4, velocityGain(r, z.cc, v))));
    }
    chokeClasses(zones);
    return { zones, rate, tuning, peak: Math.max(...zones.map((z) => peakOf(z.data) * 10 ** (z.gainDb / 20))) };
}
