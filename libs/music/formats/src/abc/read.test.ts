import { perform, toMidi, tracksOf } from '@mintplayer/music-model';
import { read } from '../read';

// Tunes made up for these tests.

const tune = (body: string, key = 'C', meter = '4/4') => `X:1\nT:Made up\nM:${meter}\nL:1/8\nK:${key}\n${body}\n`;

const played = (abc: string) => perform(read(abc, { format: 'abc' }).song).notes.map((n) => `${n.midi}:${n.length}`);

describe('reading ABC', () => {
  it('applies the key, and accidentals to the end of their bar', () => {
    expect(played(tune('F ^c c|c', 'D'))).toEqual(['66:0.5', '73:0.5', '73:0.5', '73:0.5']);
    expect(played(tune('^F F|F'))).toEqual(['66:0.5', '66:0.5', '65:0.5']);
  });

  it('carries an accidental over a tie', () => {
    expect(played(tune('^F8-|F8'))).toEqual(['66:8']);
  });

  it('plays repeats with their endings', () => {
    expect(played(tune('|:C|1 D:|2 E|]'))).toEqual(['60:0.5', '62:0.5', '60:0.5', '64:0.5']);
    expect(played(tune('|:C::D:|'))).toEqual(['60:0.5', '60:0.5', '62:0.5', '62:0.5']);
  });

  it('takes three for a quintuplet in compound time', () => {
    const { song } = read(tune('(5CDEFG', 'C', '6/8'));
    const [clip] = Object.values(tracksOf(song)[0].clips);
    expect(Object.values(clip.tuplets)).toMatchObject([{ actual: 5, normal: 3 }]);
  });

  it('gives an octave clef a transposition', () => {
    const { song } = read(tune('C8', 'C clef=treble-8'));
    const [track] = tracksOf(song);
    expect(track.transpose).toBe(-12);
    const [event] = Object.values(Object.values(track.clips)[0].events);
    expect(toMidi(event.pitches[0])).toBe(48);
  });

  it('gives each voice its own name and instrument', () => {
    const voices = 'V:1 name="Violin"\n%%MIDI program 40\nC8|\nV:2 name="Cello"\n%%MIDI program 2 42\nC,8|\nV:3\nE8|';
    expect(tracksOf(read(tune(voices)).song).map((t) => [t.name, t.instrument])).toEqual([
      ['Violin', 'gm:40'],
      ['Cello', 'gm:42'],
      ['Made up 3', 'gm:0'],
    ]);
  });

  it('takes the instrument of the header for every voice', () => {
    const { song } = read('X:1\nT:Made up\n%%MIDI program 73\nL:1/8\nK:C\nV:1\nC8|\nV:2\nE8|\n');
    expect(tracksOf(song).map((t) => t.instrument)).toEqual(['gm:73', 'gm:73']);
  });

  it('reads the first tune of a book, and says how many more there are', () => {
    const book = `${tune('C8')}\n${tune('D8')}\n${tune('E8')}`;
    const { report } = read(book);
    expect(report.left.otherTunes).toBe(2);
    expect(report.metadata.title).toBe('Made up');
  });

  it('says what it left out', () => {
    const { report } = read(tune('"Am"{g}!f!C8'));
    expect(report.left).toEqual({ chordSymbols: 1, graceNotes: 1, dynamics: 1 });
  });
});
