// Which General MIDI numbers are a clean recording or a synth of ours, and how each is trimmed to its two sizes (PRD D41).
// Every number that is not named here is cut out of GeneralUser GS (D22).

// layers: velocity layers kept. roots: most recorded pitches kept per part. rate: Hz. seconds: longest sample, or where a loop ends at the latest.
// quality: Vorbis -q.
const sustain = (rate = 44_100) => ({
    medium: { layers: 2, roots: 10, rate, seconds: 2.8, quality: 5 },
    small: { layers: 1, roots: 8, rate: 32_000, seconds: 2.2, quality: 2 },
});
const decay = (seconds = 3.5) => ({
    medium: { layers: 1, roots: 16, rate: 44_100, seconds, quality: 5 },
    small: { layers: 1, roots: 8, rate: 32_000, seconds: seconds * 0.6, quality: 2 },
});
// Four sections share one instrument, so each gets fewer pitches.
const sections = {
    medium: { layers: 2, roots: 4, rate: 32_000, seconds: 2.4, quality: 5 },
    small: { layers: 1, roots: 3, rate: 32_000, seconds: 2, quality: 2 },
};

const vsco = (sfz, low, high) => ({ set: 'vsco2', sfz: `${sfz}.sfz`, low, high });
const stringSections = (suffix) => [
    vsco(`Contrabass${suffix === 'SusVib' ? 'SusVB' : suffix}`, 0, 39),
    vsco(`CelloEns${suffix}`, 40, 54),
    vsco(`ViolaEns${suffix}`, 55, 64),
    vsco(`ViolinEns${suffix}`, 65, 127),
];

/** kind: how the samples are cut. pitched: whether their tuning is measured and corrected. */
export const RECORDED = [
    { program: 0, kind: 'piano', pitched: 'keep-stretch', parts: [{ set: 'salamander', sfz: 'Salamander Grand Piano V3.sfz' }],
        variants: {
            medium: { layers: 3, roots: 15, rate: 44_100, seconds: [7, 2.5], quality: 5 },
            small: { layers: 2, roots: 10, rate: 32_000, seconds: [4, 1.5], quality: 2 },
        } },
    { program: 9, kind: 'decay', parts: [{ ...vsco('Glockenspiel'), octave: 12 }], variants: decay() },
    { program: 12, kind: 'decay', parts: [vsco('Marimba')], variants: decay(2.5) },
    { program: 13, kind: 'decay', parts: [{ ...vsco('Xylophone'), octave: 12 }], variants: decay(1.8) },
    { program: 14, kind: 'decay', parts: [vsco('TubularBells')], variants: decay(5) },
    { program: 19, kind: 'sustain', pitched: true, parts: [vsco('OrganLoud')], variants: sustain() },
    { program: 40, kind: 'sustain', pitched: true, parts: [vsco('SViolinVib')], variants: sustain() },
    { program: 43, kind: 'sustain', pitched: true, parts: [vsco('ContrabassSusVB')], variants: sustain(32_000) },
    { program: 44, kind: 'sustain', pitched: true, parts: stringSections('Trem'), variants: sections },
    { program: 45, kind: 'decay', pitched: true, parts: stringSections('Pizz'), variants: { medium: { ...sections.medium, seconds: 1.8, roots: 5 }, small: { ...sections.small, seconds: 1.2 } } },
    { program: 46, kind: 'decay', pitched: true, parts: [vsco('Harp')], variants: decay() },
    { program: 47, kind: 'decay', parts: [vsco('Timpani')], variants: decay(2.8) },
    { program: 48, kind: 'sustain', pitched: true, parts: stringSections('SusVib'), variants: sections },
    { program: 56, kind: 'sustain', pitched: true, parts: [vsco('TrumpetSus')], variants: sustain() },
    { program: 57, kind: 'sustain', pitched: true, parts: [vsco('TromboneSus')], variants: sustain(32_000) },
    { program: 58, kind: 'sustain', pitched: true, parts: [vsco('TubaSus')], variants: sustain(32_000) },
    { program: 60, kind: 'sustain', pitched: true, parts: [vsco('FHornSus')], variants: sustain(32_000) },
    { program: 68, kind: 'sustain', pitched: true, parts: [vsco('OboeSusVib')], variants: sustain() },
    { program: 70, kind: 'sustain', pitched: true, parts: [vsco('BassoonSus')], variants: sustain(32_000) },
    { program: 71, kind: 'sustain', pitched: true, parts: [vsco('ClarinetSus')], variants: sustain() },
    { program: 72, kind: 'sustain', pitched: true, parts: [{ ...vsco('PiccoloSus'), octave: 12 }], variants: sustain() },
    { program: 73, kind: 'sustain', pitched: true, parts: [vsco('FluteSusVib')], variants: sustain() },
];

/** The standard kit, from the overhead microphones only. */
export const DRUMS = {
    program: 0,
    kind: 'drums',
    parts: [
        { set: 'virtuosity', sfz: 'Programs/01-basic-kit.sfz', only: '/oh/' },
        // The kit has no samba whistle: a piccolo's high G, short and long, stands in for the two.
        { set: 'vsco2', sfz: 'PiccoloSus.sfz', whistles: { 71: 0.18, 72: 0.6 } },
    ],
    variants: {
        medium: { layers: 2, mainLayers: 3, rate: 44_100, seconds: 1.5, cymbalSeconds: 3.5, quality: 5 },
        small: { layers: 1, mainLayers: 2, rate: 32_000, seconds: 0.9, cymbalSeconds: 1.8, quality: 2 },
    },
};

/** Kick, snare and closed hi-hat carry a beat: they get one layer more. */
export const MAIN_KEYS = [36, 38, 42];
export const CYMBAL_KEYS = [46, 49, 51, 52, 53, 55, 57, 59];

/** Program number to the patch of libs/music/engine/src/synths. */
export const SYNTHS = {
    38: 'bass-analog',
    39: 'bass-fm',
    50: 'synth-strings',
    51: 'synth-strings-slow',
    62: 'synth-brass',
    63: 'synth-brass-soft',
    80: 'lead-square',
    81: 'lead-saw',
    86: 'lead-fifths',
    87: 'lead-bass',
    88: 'pad-newage',
    89: 'pad-warm',
    90: 'pad-poly',
    95: 'pad-sweep',
};
