import type { ClipAudio, Song } from '@mintplayer/music-model';
import { apply, findPlaced, moveClip, placeAudio, placedIn, splitClip } from '@mintplayer/music-model';
import { counter, songWithTracks } from '@mintplayer/music-model/src/testing';
import { HeadlessEngine } from './headless';
import { recordingId } from './protocol';
import { CountingSource } from './testing';

// 120 quarters a minute, so a bar is 2 seconds. The file is a rising line: each sample says which frame of the file it is.
const RATE = 48_000;
const FILE = 'a'.repeat(64);
const SECONDS = 3;
const FADE = 144;
const line = Float32Array.from({ length: SECONDS * RATE }, (_, i) => (i + 1) / (SECONDS * RATE));
const audio: ClipAudio = { file: FILE, name: 'line', seconds: SECONDS, start: 0, volume: 1 };

function recorded(bars = 4): { song: Song; track: string; newId: () => string } {
  const newId = counter('r');
  const made = songWithTracks(1, bars);
  const song = { ...made.song, tempos: [{ at: [0, 1] as const, bpm: 120 }] };
  const track = made.voices[0].track;
  return { song: apply(song, placeAudio(song, track, [1, 1], audio, newId)), track, newId };
}

function engineWith(song: Song): HeadlessEngine {
  const engine = new HeadlessEngine({ sources: [new CountingSource()] });
  engine.load(recordingId(FILE), { kind: 'recording', channels: [line] });
  engine.setSong(song);
  return engine;
}

/** The frame of the file that a sample is, counted from 0; -1 for silence. */
const frameOf = (value: number): number => Math.round(value * SECONDS * RATE) - 1;

/** The samples that are not the frame they should be, outside the first milliseconds, in which the sound comes up. */
function wrong(sound: Float32Array, start: number, from: number, length: number): number {
  let count = 0;
  for (let i = FADE; i < length; i++) if (Math.abs(frameOf(sound[start + i]) - (from + i)) > 1) count++;
  return count;
}

describe('recordings', () => {
  it('play from their own frame, in their own bar', () => {
    const { song } = recorded();
    const engine = engineWith(song);
    engine.send({ type: 'play' });
    const [left, right] = engine.record(7 * RATE, 0);
    expect(left.subarray(0, 2 * RATE).every((v) => v === 0)).toBe(true);
    expect(wrong(left, 2 * RATE, 0, 3 * RATE)).toBe(0);
    expect(right).toEqual(left);
    expect(left.subarray(5 * RATE + FADE).every((v) => v === 0)).toBe(true);
  });

  it('are in time after a jump, and fall silent on a stop', () => {
    const engine = engineWith(recorded().song);
    engine.send({ type: 'seek', quarter: 6 });
    engine.send({ type: 'play' });
    expect(wrong(engine.record(RATE, 0)[0], 0, RATE, RATE)).toBe(0);
    engine.send({ type: 'stop' });
    const after = engine.record(RATE, 0)[0];
    expect(after.subarray(FADE).every((v) => v === 0)).toBe(true);
    // It dies away rather than breaking off.
    expect(Math.abs(after[0])).toBeGreaterThan(0.5);
  });

  it('go round in a loop', () => {
    const engine = engineWith(recorded().song);
    engine.send({ type: 'loop', loop: { start: 4, end: 6 } });
    engine.send({ type: 'seek', quarter: 4 });
    engine.send({ type: 'play' });
    const [left] = engine.record(3 * RATE, 0);
    for (const pass of [0, 1, 2]) expect(wrong(left, pass * RATE, 0, RATE)).toBe(0);
  });

  it('sound on without a seam when they are cut, and follow when they are moved', () => {
    const { song, track, newId } = recorded();
    const ref = { track, placement: placedIn(song, song.tracks[track]).find((p) => p.clip.audio !== undefined)!.placement.id };
    const cut = apply(song, splitClip(song, ref, [3, 2], newId));
    const engine = engineWith(cut);
    engine.send({ type: 'play' });
    const [left] = engine.record(5 * RATE, 0);
    expect(wrong(left, 2 * RATE, 0, 3 * RATE)).toBe(0);

    const second = placedIn(cut, cut.tracks[track]).filter((p) => p.clip.audio !== undefined)[1];
    expect(second.clip.audio?.start).toBeCloseTo(1, 9);
    const moved = apply(cut, moveClip(cut, { track, placement: second.placement.id }, [3, 1], newId));
    expect(findPlaced(moved, ref)?.clip.audio?.start).toBe(0);
    const other = engineWith(moved);
    other.send({ type: 'seek', quarter: 12 });
    other.send({ type: 'play' });
    expect(wrong(other.record(RATE, 0)[0], 0, RATE, RATE)).toBe(0);
  });

  it('that are not loaded are silent', () => {
    const engine = new HeadlessEngine({ sources: [new CountingSource()] });
    engine.setSong(recorded().song);
    engine.send({ type: 'play' });
    expect(engine.record(3 * RATE, 0)[0].every((v) => v === 0)).toBe(true);
  });
});
