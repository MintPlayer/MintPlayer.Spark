import type { Automated, Song } from '@mintplayer/music-model';
import { apply, setPoint } from '@mintplayer/music-model';
import { songWithTracks } from '@mintplayer/music-model/src/testing';
import { HeadlessEngine } from './headless';
import { channelCounts, curveOutput, DEFAULT_SETTINGS } from './protocol';
import { assignOutputs, changes, scoreOf } from './score';
import { CountingSource } from './testing';

const RATE = 48_000;
/** A quarter note at 100 beats a minute. */
const QUARTER = 28_800;
const VOLUME = curveOutput(DEFAULT_SETTINGS, 0, 0);

function withLine(what: Automated, ...points: readonly (readonly [bar: number, value: number])[]): Song {
  let { song } = songWithTracks(2);
  for (const [bar, value] of points) song = apply(song, setPoint(song, 't1', what, { at: [bar, 1], value }));
  return song;
}

/** The signal of a line, one channel of one output. */
function signal(engine: HeadlessEngine, frames: number, output: number, channel = 0): Float32Array {
  const samples = new Float32Array(frames);
  const start = engine.frame;
  engine.render(frames, (outputs, count, frame) => samples.set((outputs[output] as unknown as Float32Array[])[channel].subarray(0, count), frame - start));
  return samples;
}

function engineWith(song: Song): HeadlessEngine {
  const engine = new HeadlessEngine({ sampleRate: RATE, sources: [new CountingSource()] });
  engine.setSong(song);
  return engine;
}

describe('the lines in the engine', () => {
  it('has a channel for every track, beside the sound', () => {
    expect(channelCounts(DEFAULT_SETTINGS)).toHaveLength(32 + 2 + 4);
    // More tracks than an output has channels: a file is made with all of them.
    const many = { ...DEFAULT_SETTINGS, maxTracks: 64 };
    expect(channelCounts(many)).toHaveLength(64 + 2 + 8);
    expect(curveOutput(many, 3, 40)).toBe(64 + 2 + 7);
  });

  it('follows the volume along the song, on the curve of the slider', () => {
    const engine = engineWith(withLine('volume', [0, 0], [1, 1]));
    engine.send({ type: 'play' });
    const samples = signal(engine, 5 * QUARTER, VOLUME);
    expect(samples[0]).toBe(0);
    expect(samples[2 * QUARTER]).toBeCloseTo(0.25, 1);
    expect(samples[Math.round(4.5 * QUARTER)]).toBeCloseTo(1, 3);
  });

  it('begins at its height, and goes to that of the place after a jump, without a click', () => {
    const engine = engineWith(withLine('pan', [0, -1], [2, 1]));
    const pan = curveOutput(DEFAULT_SETTINGS, 1, 0);
    expect(signal(engine, 128, pan)[0]).toBe(-1);
    engine.send({ type: 'seek', quarter: 8 });
    const samples = signal(engine, 4800, pan);
    expect(samples[0]).toBeLessThan(-0.9);
    expect(samples.at(-1)).toBeCloseTo(1, 3);
    for (let i = 1; i < samples.length; i++) expect(Math.abs(samples[i] - samples[i - 1])).toBeLessThan(0.02);
  });

  it('says nothing for a track without lines, and stops when the line is removed', () => {
    const song = withLine('volume', [0, 0.5]);
    const engine = engineWith(song);
    expect(signal(engine, 128, VOLUME, 1).every((v) => v === 0)).toBe(true);
    engine.setSong(songWithTracks(2).song);
    expect(signal(engine, 128, VOLUME).every((v) => v === 0)).toBe(true);
  });

  it('sends only the track whose line changed', () => {
    const before = withLine('reverb', [0, 0.5]);
    const after = apply(before, setPoint(before, 't1', 'reverb', { at: [1, 1], value: 1 }));
    const outputs = assignOutputs(before, 32);
    const update = changes(scoreOf(before, outputs), scoreOf(after, outputs));
    expect(Object.keys(update)).toEqual(['curves']);
    expect(update.curves?.map((c) => c.track)).toEqual(['t1']);
  });
});
