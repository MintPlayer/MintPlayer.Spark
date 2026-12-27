import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { GpBeat, GpDocument, GpNote } from './index';
import { readGuitarPro } from './index';
import type { TestBar, Version } from './test-file';
import { testFile } from './test-file';

const own = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../test-files/${name}.gp5`, import.meta.url)));
const beatsOf = (document: GpDocument, voice = 0, track = 0): GpBeat[] => document.tracks[track].staves[0].bars.flatMap((b) => b.voices[voice]?.beats ?? []);
const notesOf = (document: GpDocument): GpNote[] => beatsOf(document).flatMap((b) => b.notes);
const note = (string: number, fret: number) => ({ string, fret });

const VERSIONS: readonly Version[] = ['3.00', '4.06', '5.00', '5.10'];

describe.each(VERSIONS)('version %s', (version) => {
  it('has the bars, the track, the strings and the words', () => {
    const bars: TestBar[] = [
      { flags: 1 | 2, rest: [3, 4], beats: [{ notes: [note(1, 3), note(6, 0)] }, { notes: [] }, { value: 1, notes: [note(2, 1)] }] },
      { beats: [{ value: -2, notes: [note(3, 0)] }] },
    ];
    const document = readGuitarPro(testFile(version, bars, 'Hel-lo you'));
    expect(document.title).toBe('Été');
    expect(document.words).toBe(version.startsWith('5') ? 'Words' : '');
    expect(document.music).toBe('Music');
    expect(document.bars.map((b) => [b.beats, b.unit, b.fifths])).toEqual([[3, 4, 1], [3, 4, 1]]);
    expect(document.bars[0].tempos.map((t) => t.bpm)).toEqual([100]);
    const [track] = document.tracks;
    expect(track).toMatchObject({ name: 'Guitar', isDrums: false, program: 25, transpose: -12, volume: 0.5, pan: 1 });
    expect(track.staves[0]).toMatchObject({ tuning: [40, 45, 50, 55, 59, 64], capo: 2 });
    expect(beatsOf(document).map((b) => [b.value, b.notes.map((n) => [n.string, n.fret, n.midi])])).toEqual([
      [4, [[1, 3, 69], [6, 0, 42]]],
      [4, []],
      [8, [[2, 1, 62]]],
      [1, [[3, 0, 57]]],
    ]);
    if (version !== '3.00') expect(beatsOf(document).map((b) => b.words.join())).toEqual(['Hel-', '', 'lo', 'you']);
  });

  it('has chords, tuplets, dots and tempos on the way', () => {
    const beats = [
      { chord: 'long' as const, notes: [note(1, 1)] },
      { chord: 'short' as const, bpm: 140, dotted: true, notes: [note(1, 2)] },
      ...[1, 2, 3].map((fret) => ({ value: 1, tuplet: 3, notes: [note(2, fret)] })),
    ];
    const document = readGuitarPro(testFile(version, [{ beats }]));
    expect(document.bars[0].tempos.map((t) => [t.position, t.bpm])).toEqual([[0, 100], [0.25, 140]]);
    expect(beatsOf(document).map((b) => [b.dots, b.actual, b.normal])).toEqual([[0, 1, 1], [1, 1, 1], [0, 3, 2], [0, 3, 2], [0, 3, 2]]);
    expect(beatsOf(document).map((b) => b.marks)).toEqual([['chord'], ['chord', 'mix'], [], [], []]);
  });

  it('ties a note to the one before on its string', () => {
    const beats = [{ notes: [note(1, 5), note(2, 5)] }, { notes: [{ ...note(1, 0), kind: 'tie' as const }] }, { notes: [{ ...note(1, 7), kind: 'dead' as const }] }];
    const notes = notesOf(readGuitarPro(testFile(version, [{ beats }])));
    expect(notes.map((n) => [n.midi, n.isTied, n.isDead])).toEqual([[71, true, false], [66, false, false], [71, false, false], [73, false, true]]);
  });

  it('has hammer-ons, bends and grace notes', () => {
    const point = (at: number, height: number): number[] => [at, 0, 0, 0, height, 0, 0, 0, 0];
    const grace = version.startsWith('5') ? [3, 6, 0, 1, 0] : [3, 6, 0, 1];
    const beats = [
      { notes: [{ ...note(1, 5), effects: [2, 0] as const }] },
      { notes: [{ ...note(1, 7), effects: [1, 0, 1, 100, 0, 0, 0, 2, 0, 0, 0, ...point(0, 0), ...point(30, 100)] as const }] },
      { notes: [{ ...note(1, 7), effects: [16, 0, ...grace] as const }] },
    ];
    const read = beatsOf(readGuitarPro(testFile(version, [{ beats }])));
    expect(read.map((b) => b.isGrace)).toEqual([false, false, true, false]);
    expect(read[0].notes[0].isHammered).toBe(true);
    expect(read[1].notes[0].bend.map((p) => [p.at, p.semitones])).toEqual([[0, 0], [0.5, 2]]);
    expect(read[2].notes[0]).toMatchObject({ string: 1, fret: 3 });
  });

  it('is refused when it ends too early, wherever that is', () => {
    const file = testFile(version, [{ beats: [{ notes: [note(1, 3)] }] }], 'La');
    for (let end = 31; end < file.length; end += 7) expect(() => readGuitarPro(file.slice(0, end)), `${end}`).toThrow('truncated');
  });
});

describe('what differs by version', () => {
  const slide = (version: Version, value: number): number =>
    notesOf(readGuitarPro(testFile(version, [{ beats: [{ notes: [{ ...note(1, 5), effects: [0, 8, value] }] }] }])))[0].slides;

  it('counts slides in version 4 and adds them up in version 5', () => {
    expect([1, 2, 3, 4, -1, -2].map((v) => slide('4.06', v))).toEqual([1, 2, 4, 8, 16, 32]);
    expect(slide('5.10', 2 | 16)).toBe(18);
  });

  const beats = [{ value: -2, notes: [] }];
  const endingsOf = (bars: readonly TestBar[]): (readonly number[])[] => readGuitarPro(testFile('4.06', bars)).bars.map((b) => b.endings);

  it('takes the number of an ending before version 5 as its last pass', () => {
    // :| is 8 and has the times after the first, |: is 4, an ending 16.
    expect(endingsOf([{ flags: 4, beats }, { flags: 24, rest: [3, 3], beats }, { flags: 16, rest: [4], beats }])).toEqual([[], [1, 2, 3], [4]]);
    expect(endingsOf([{ flags: 4 | 8, rest: [1], beats }, { flags: 16, rest: [2], beats }])).toEqual([[], [2]]);
  });
});

describe('files that Guitar Pro 8 saved', () => {
  it('has the points of a bend', () => {
    expect(notesOf(readGuitarPro(own('bends'))).filter((n) => n.bend.length > 0).length).toBeGreaterThan(4);
  });

  it('has the words in UTF-8', () => {
    expect(beatsOf(readGuitarPro(own('words'))).flatMap((b) => b.words)).toContain('lé');
  });

  it('has the drums by their key', () => {
    const document = readGuitarPro(own('drums'));
    expect(document.tracks.map((t) => t.isDrums)).toEqual([false, true]);
    expect(document.tracks[1].staves[0].tuning).toEqual([]);
    const notes = beatsOf(document, 0, 1).flatMap((b) => b.notes);
    expect(notes).toHaveLength(11);
    expect(notes.every((n) => n.string === 0 && n.midi >= 27 && n.midi <= 87)).toBe(true);
  });

  it('has the marks on the notes', () => {
    const notes = notesOf(readGuitarPro(own('techniques')));
    expect(notes).toHaveLength(17);
    expect(notes.filter((n) => n.isDead)).toHaveLength(3);
    expect(notes.some((n) => n.slides === 128)).toBe(true);
  });
});

/** An archive with one file, without a checksum: the reader looks at the sizes only. */
function zipped(text: string, method: 0 | 8 = 8, size?: number): Uint8Array {
  const body = Buffer.from(text);
  const packed = method === 8 ? deflateRawSync(body) : body;
  const name = Buffer.from('Content/score.gpif');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(size ?? body.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + packed.length, 16);
  return new Uint8Array(Buffer.concat([local, name, packed, central, name, end]));
}

const gpif = (beat = '', noteXml = ''): string => `<?xml version="1.0"?><!-- ours --><GPIF><GPVersion>8.1.5</GPVersion>
<Score><Title><![CDATA[A <b> & c]]></Title><Artist>&#201;t&#xe9; &amp; co</Artist></Score>
<MasterTrack><Automations><Automation><Type>Tempo</Type><Bar>0</Bar><Position>0.5</Position><Value>90 3</Value></Automation></Automations></MasterTrack>
<Tracks><Track id="0"><Name>Banjo</Name><InstrumentSet><Type>banjo</Type></InstrumentSet>
<Sounds><Sound><MIDI><Program>105</Program></MIDI></Sound></Sounds><Transpose><Chromatic>0</Chromatic><Octave>-1</Octave></Transpose>
<Staves><Staff><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Staff></Staves></Track></Tracks>
<MasterBars><MasterBar><Key><AccidentalCount>-3</AccidentalCount><Mode>Minor</Mode></Key><Time>6/8</Time><Bars>0</Bars></MasterBar>
<MasterBar><Time>6/8</Time><Repeat start="false" end="true" count="3"/><AlternateEndings>1 2</AlternateEndings><Bars>1</Bars></MasterBar></MasterBars>
<Bars><Bar id="0"><Clef>F4</Clef><Voices>0 -1 -1 -1</Voices></Bar><Bar id="1"><Clef>F4</Clef><Voices>-1 -1 -1 -1</Voices><SimileMark>Simple</SimileMark></Bar></Bars>
<Voices><Voice id="0"><Beats>0 0</Beats></Voice></Voices>
<Beats><Beat id="0"><Dynamic>P</Dynamic><Rhythm ref="0"/><Notes>0</Notes>${beat}</Beat></Beats>
<Notes><Note id="0">${noteXml}<Properties><Property name="Fret"><Fret>2</Fret></Property><Property name="String"><String>5</String></Property>
<Property name="ConcertPitch"><Pitch><Step>G</Step><Accidental>b</Accidental><Octave>4</Octave></Pitch></Property>
<Property name="Slide"><Flags>17</Flags></Property><Property name="Bended"><Enable/></Property>
<Property name="BendOriginValue"><Float>0</Float></Property><Property name="BendDestinationOffset"><Float>50</Float></Property>
<Property name="BendDestinationValue"><Float>100</Float></Property></Properties></Note></Notes>
<Rhythms><Rhythm id="0"><NoteValue>Eighth</NoteValue><AugmentationDot count="1"/><PrimaryTuplet num="3" den="2"/></Rhythm></Rhythms></GPIF>`;

describe('version 8', () => {
  it.each([0, 8] as const)('is read from an archive with method %i', (method) => {
    const document = readGuitarPro(zipped(gpif('<Lyrics><Line>la-</Line></Lyrics>', '<Tie origin="true" destination="false"/><Vibrato>Wide</Vibrato>'), method));
    expect(document).toMatchObject({ version: '8.1.5', title: 'A <b> & c', artist: 'Été & co' });
    expect(document.bars[0]).toMatchObject({ beats: 6, unit: 8, fifths: -3, isMinor: true });
    expect(document.bars[0].tempos.map((t) => [t.position, t.bpm])).toEqual([[0.5, 135]]);
    // The key goes on.
    expect(document.bars[1]).toMatchObject({ fifths: -3, repeatEnd: 3, endings: [1, 2] });
    expect(document.tracks[0]).toMatchObject({ name: 'Banjo', instrument: 'banjo', program: 105, transpose: -12, hasMix: false });
    expect(document.tracks[0].staves[0].bars.map((b) => [b.clef, b.sameAs, b.voices.length])).toEqual([['bass', 0, 4], ['bass', 1, 4]]);
    const [beat] = beatsOf(document);
    expect(beat).toMatchObject({ value: 8, dots: 1, actual: 3, normal: 2, velocity: 49, words: ['la-'] });
    expect(beat.notes[0]).toMatchObject({ midi: 66, step: 4, alter: -1, string: 1, fret: 2, isTied: true, vibrato: 2, slides: 17 });
    expect(beat.notes[0].bend.map((p) => [p.at, p.semitones])).toEqual([[0, 0], [0.5, 2]]);
  });

  it('counts equal things each time that they are used', () => {
    // A small file whose tables name each other could be endless work.
    const many = gpif().replace('<Beats>0 0</Beats>', `<Beats>${'0 '.repeat(250_000)}</Beats>`);
    expect(() => readGuitarPro(zipped(many))).toThrow('limit:notes');
  });

  it.each([
    ['a declaration', '<!DOCTYPE GPIF [<!ENTITY a "aaaa">]><GPIF>&a;</GPIF>', 'invalid'],
    ['an unknown entity', '<GPIF>&a;</GPIF>', 'invalid'],
    ['a wrong end tag', '<GPIF><a></GPIF>', 'invalid'],
    ['no end', '<GPIF><a>', 'truncated'],
    ['another document', '<html/>', 'invalid'],
    ['much depth', '<a>'.repeat(100), 'limit:depth'],
  ])('refuses %s', (_, text, message) => {
    expect(() => readGuitarPro(zipped(text))).toThrow(message);
  });

  it('refuses an archive that lies about its sizes', () => {
    expect(() => readGuitarPro(zipped(gpif(), 8, 10))).toThrow('invalid');
    expect(() => readGuitarPro(zipped(gpif(), 8, 100_000_000))).toThrow('limit:bytes');
    expect(() => readGuitarPro(zipped(gpif()).slice(0, 500))).toThrow('truncated');
  });
});

it('refuses other versions and other files', () => {
  expect(() => readGuitarPro(testFile('2.21' as Version, []))).toThrow('unsupported');
  expect(() => readGuitarPro(new TextEncoder().encode('BCFZ and more'))).toThrow('unsupported');
  expect(() => readGuitarPro(new Uint8Array())).toThrow('unsupported');
});
