import type { Song } from '@mintplayer/music-model';
import { toMidi, tracksOf } from '@mintplayer/music-model';
import { read } from '../read';

// Fixtures made up for these tests.

const score = (measures: string, partList = '<score-part id="P1"><part-name>Flute</part-name></score-part>', head = '') =>
  `<?xml version="1.0"?><score-partwise version="4.0">${head}<part-list>${partList}</part-list><part id="P1">${measures}</part></score-partwise>`;

const note = (step: string, duration: number, extra = '', octave = 4) =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration>${extra}</note>`;

const attributes = (more = '') => `<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time>${more}</attributes>`;

const eventsOf = (song: Song, track = 0) =>
  Object.values(tracksOf(song)[track].clips)
    .flatMap((c) => Object.values(c.events))
    .sort((a, b) => a.at[0] / a.at[1] - b.at[0] / b.at[1]);

describe('reading MusicXML', () => {
  it('gives a pickup bar a meter of its own', () => {
    const xml = score(
      `<measure number="0" implicit="yes">${attributes()}${note('G', 2)}</measure><measure number="1">${note('C', 8)}</measure>`,
    );
    const { song, report } = read(xml);
    expect(song.meters).toEqual([
      { bar: 0, beats: 1, unit: 4 },
      { bar: 1, beats: 4, unit: 4 },
    ]);
    expect(report.changed.irregularBars).toBe(1);
  });

  it('keeps the pitches of a transposing part as they sound, and the key as it sounds', () => {
    const transpose = '<key><fifths>2</fifths></key><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>';
    const { song } = read(score(`<measure number="1">${attributes(transpose)}${note('D', 8)}</measure>`));
    expect(tracksOf(song)[0].transpose).toBe(-2);
    expect(eventsOf(song)[0].pitches).toEqual([{ step: 0, alter: 0, octave: 4 }]);
    expect(song.keys).toEqual([{ bar: 0, fifths: 0, mode: 'major' }]);
  });

  it('takes a clef an octave away as a transposition, without moving the pitches', () => {
    const clef = '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>';
    const { song } = read(score(`<measure number="1">${attributes(clef)}${note('C', 8, '', 3)}</measure>`));
    expect(tracksOf(song)[0].transpose).toBe(-12);
    expect(toMidi(eventsOf(song)[0].pitches[0])).toBe(48);
  });

  it('plays percussion with the drum of its instrument', () => {
    const list =
      '<score-part id="P1"><part-name>Drums</part-name><midi-instrument id="P1-I39"><midi-channel>10</midi-channel>' +
      '<midi-unpitched>39</midi-unpitched></midi-instrument></score-part>';
    const hit =
      '<note><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>' +
      '<duration>8</duration><instrument id="P1-I39"/></note>';
    const { song } = read(score(`<measure number="1">${attributes()}${hit}</measure>`, list));
    expect(tracksOf(song)[0].instrument).toBe('drums:0');
    expect(toMidi(eventsOf(song)[0].pitches[0])).toBe(38);
  });

  it('puts the hands of a piano on two staves with two voices', () => {
    const clefs =
      '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>';
    const body =
      note('C', 8, '<voice>1</voice><staff>1</staff>') +
      '<backup><duration>8</duration></backup>' +
      note('E', 8, '<voice>2</voice><staff>1</staff>') +
      '<backup><duration>8</duration></backup>' +
      note('C', 8, '<voice>5</voice><staff>2</staff>', 2);
    const { song } = read(score(`<measure number="1">${attributes(clefs)}${body}</measure>`));
    expect(tracksOf(song)[0].clefs).toEqual(['treble', 'bass']);
    expect(eventsOf(song).map((e) => `${e.staff}.${e.voice}`)).toEqual(['0.0', '0.1', '1.0']);
  });

  it('joins tied notes and keeps triplets', () => {
    const triplet = '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
    const body =
      `<attributes><divisions>6</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>` +
      note('C', 2, triplet) +
      note('D', 2, triplet) +
      note('E', 2, triplet) +
      note('F', 6, '<tie type="start"/>');
    const { song } = read(score(`<measure number="1">${body}</measure><measure number="2">${note('F', 6, '<tie type="stop"/>')}</measure>`));
    expect(eventsOf(song).map((e) => e.length)).toEqual([
      [1, 12],
      [1, 12],
      [1, 12],
      [1, 2],
    ]);
    const [clip] = Object.values(tracksOf(song)[0].clips);
    expect(Object.values(clip.tuplets)).toMatchObject([{ at: [0, 1], length: [1, 4], actual: 3, normal: 2 }]);
  });

  it('reads repeats with a first and a second ending', () => {
    const forward = '<barline location="left"><repeat direction="forward"/></barline>';
    const first = '<barline location="left"><ending number="1" type="start"/></barline>';
    const back = '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>';
    const second = '<barline location="left"><ending number="2" type="start"/></barline>';
    const measures = [
      `<measure number="1">${forward}${attributes()}${note('C', 8)}</measure>`,
      `<measure number="2">${first}${note('D', 8)}${back}</measure>`,
      `<measure number="3">${second}${note('E', 8)}</measure>`,
    ].join('');
    expect(read(score(measures)).song.repeats).toEqual([
      {
        from: 0,
        to: 3,
        times: 2,
        endings: [
          { from: 1, to: 2, passes: [1] },
          { from: 2, to: 3, passes: [2] },
        ],
      },
    ]);
  });

  it('says what it left out, and what the file says about itself', () => {
    const head =
      '<work><work-title>Made up</work-title></work><identification><creator type="composer">Nobody</creator><rights>CC0</rights></identification>';
    const body =
      attributes() +
      '<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>' +
      '<harmony/>' +
      '<note><grace/><pitch><step>C</step><octave>4</octave></pitch></note>' +
      note('C', 8, '<lyric><text>la</text></lyric>');
    const { report } = read(score(`<measure number="1">${body}</measure>`, undefined, head));
    expect(report.left).toEqual({ dynamics: 1, chordSymbols: 1, graceNotes: 1, lyrics: 1 });
    expect(report.metadata).toEqual({ title: 'Made up', composer: 'Nobody', rights: 'CC0' });
  });
});
