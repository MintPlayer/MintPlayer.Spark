import { strToU8, zipSync } from 'fflate';
import { detect } from './detect';
import type { FormatErrorCode } from './errors';
import { FormatError } from './errors';
import { handle } from './handle';
import type { LimitName } from './limits';
import { LIMITS } from './limits';
import { writeMidi } from './midi/write';
import { read } from './read';
import { randomSong } from './testing';

function refusal(input: Uint8Array | string, name?: string): [FormatErrorCode, LimitName | undefined] | 'read' {
  try {
    read(input, { name });
    return 'read';
  } catch (error) {
    if (!(error instanceof FormatError)) throw error;
    return [error.code, error.limit];
  }
}

const score = (body: string, head = '') =>
  `<?xml version="1.0"?>${head}<score-partwise version="4.0"><part-list><score-part id="P1"/></part-list><part id="P1">${body}</part></score-partwise>`;
const bar = '<measure number="1"><attributes><divisions>1</divisions></attributes><note><rest/><duration>4</duration></note></measure>';

/** A MIDI file of one track with these bytes as its events. */
const midi = (events: readonly number[]) =>
  Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, events.length, ...events]);

describe('hostile and broken input', () => {
  it('reads the control files', () => {
    expect(refusal(score(bar))).toBe('read');
    expect(refusal(midi([0, 0x90, 60, 90, 0x83, 0x60, 0x80, 60, 0, 0, 0xff, 0x2f, 0]))).toBe('read');
  });

  it('refuses a file that is cut off, instead of giving a short song', () => {
    const xml = score(bar);
    expect(refusal(xml.slice(0, xml.length - 40))).toEqual(['truncated', undefined]);
    const bytes = writeMidi(randomSong(1)).bytes;
    expect(refusal(bytes.subarray(0, bytes.length - 5))).toEqual(['truncated', undefined]);
  });

  it('refuses what is over a limit, naming it', () => {
    expect(refusal(`X:1\nK:C\n${'C'.repeat(LIMITS.abcBytes)}`)).toEqual(['limit', 'abcBytes']);
    const big = new Uint8Array(LIMITS.midiBytes + 1);
    big.set(midi([]));
    expect(refusal(big)).toEqual(['limit', 'midiBytes']);
    expect(refusal(score(`${bar}<!--${' '.repeat(LIMITS.xmlBytes)}-->`))).toEqual(['limit', 'xmlBytes']);
    expect(refusal(score('<a/>'.repeat(LIMITS.xmlTags)))).toEqual(['limit', 'xmlTags']);
    expect(refusal(score(`${'<a>'.repeat(LIMITS.xmlDepth)}${'</a>'.repeat(LIMITS.xmlDepth)}`))).toEqual(['limit', 'xmlDepth']);
  });

  it('refuses entity declarations', () => {
    const laughs = '<!DOCTYPE score-partwise [<!ENTITY a "ha"><!ENTITY b "&a;&a;&a;">]>';
    expect(refusal(score(bar, laughs))).toEqual(['entityDeclaration', undefined]);
  });

  it('refuses archives that are too full or unpack too large', () => {
    const container = strToU8('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>');
    const bomb = zipSync({ 'META-INF/container.xml': container, 'score.xml': new Uint8Array(LIMITS.xmlBytes + 1) });
    expect(refusal(bomb)).toEqual(['limit', 'xmlBytes']);
    const many = Object.fromEntries(Array.from({ length: LIMITS.zipEntries + 1 }, (_, i) => [`f${i}`, new Uint8Array(1)]));
    expect(refusal(zipSync(many))).toEqual(['limit', 'zipEntries']);
    expect(refusal(zipSync({ 'other.txt': new Uint8Array(1) }))).toEqual(['invalid', undefined]);
  });

  it('refuses times that would make a song without end', () => {
    // A note after a silence of 2^28 ticks.
    const late = midi([0xff, 0xff, 0xff, 0x7f, 0x90, 60, 90, 0x83, 0x60, 0x80, 60, 0, 0, 0xff, 0x2f, 0]);
    expect(refusal(late)).toEqual(['limit', 'bars']);
    const long = '<measure number="1"><attributes><divisions>1</divisions></attributes><forward><duration>1e12</duration></forward></measure>';
    expect(refusal(score(long))).toEqual(['invalid', undefined]);
  });

  it('refuses what is not one of the formats', () => {
    expect(refusal('hello')).toEqual(['unknownFormat', undefined]);
    expect(refusal(midi([0, 0xff, 0x2f, 0]))).toEqual(['empty', undefined]);
    expect(refusal(score(bar).replaceAll('score-partwise', 'score-timewise'))).toEqual(['unsupportedTimewise', undefined]);
  });

  it('never throws anything but its own error on damaged files', () => {
    const bytes = writeMidi(randomSong(2)).bytes;
    const xml = new TextEncoder().encode(score(bar));
    for (let seed = 0; seed < 300; seed++) {
      for (const source of [bytes, xml]) {
        const damaged = source.slice();
        damaged[(seed * 7919) % damaged.length] = (seed * 31) % 256;
        expect(() => refusal(damaged, 'x.mid')).not.toThrow();
      }
    }
  });

  it('answers a worker message with an error value', () => {
    expect(handle({ input: 'hello' })).toEqual({ ok: false, error: { code: 'unknownFormat', limit: undefined } });
  });

  it('knows a format by its content before its name', () => {
    expect(detect(midi([]), 'song.abc')).toBe('midi');
    expect(detect(score(bar), 'song.mid')).toBe('musicxml');
    expect(detect('X:1\nT:t\nK:C\n')).toBe('abc');
    expect(detect('nothing', 'song.mid')).toBe('midi');
    expect(detect('nothing')).toBe('unknown');
  });
});
