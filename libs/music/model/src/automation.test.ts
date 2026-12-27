import type { AutomationPoint } from './automation';
import { automationAt, lineAt, MAX_POINTS } from './automation';
import { changeTrack, deleteBars, insertBars, removePoint, setPoint } from './commands';
import type { Op } from './ops';
import { apply, invert, transform } from './ops';
import { perform } from './playback';
import type { Song } from './song';
import { counter, songWithTracks } from './testing';

const TRACK = 't1';

/** Four bars of 4/4 with a line through these points, in bars and heights. */
function withLine(...points: readonly (readonly [bar: number, value: number])[]): Song {
  let { song } = songWithTracks(1);
  for (const [bar, value] of points) song = apply(song, setPoint(song, TRACK, 'volume', { at: [bar, 1], value }));
  return song;
}

const line = (song: Song): readonly (readonly [number, number])[] =>
  song.tracks[TRACK].automation.volume.map((p: AutomationPoint) => [p.at[0] / p.at[1], p.value]);

/** Makes the edits, and takes them back. */
function both(song: Song, ops: readonly Op[]): Song {
  const next = apply(song, ops);
  expect(apply(next, invert(ops))).toEqual(song);
  return next;
}

describe('the lines of a track', () => {
  it('is straight between two points and level outside them', () => {
    const points = [{ at: 1, value: 0 }, { at: 3, value: 1 }, { at: 3, value: 0.2 }];
    expect([0, 1, 2, 3, 9].map((at) => lineAt(points, at))).toEqual([0, 0, 0.5, 0.2, 0.2]);
    expect(automationAt([], [0, 1])).toBeNull();
  });

  it('keeps its points in order, inside the song and its range, one at a time', () => {
    const song = withLine([2, 0.5], [0, 7], [9, -1]);
    expect(line(song)).toEqual([[0, 1], [2, 0.5], [4, 0]]);
    const moved = both(song, setPoint(song, TRACK, 'volume', { at: [4, 1], value: 0.3 }, [2, 1]));
    expect(line(moved)).toEqual([[0, 1], [4, 0.3]]);
    expect(setPoint(moved, TRACK, 'volume', { at: [4, 1], value: 0.3 })).toEqual([]);
    expect(line(both(moved, removePoint(moved, TRACK, 'volume', [0, 1])))).toEqual([[4, 0.3]]);
    expect(line(both(moved, removePoint(moved, TRACK, 'volume')))).toEqual([]);
  });

  it('holds only so many points', () => {
    const { song } = songWithTracks(1, 300);
    const volume = Array.from({ length: MAX_POINTS }, (_, i): AutomationPoint => ({ at: [i, 1], value: 0.5 }));
    const full = apply(song, changeTrack(song, TRACK, { automation: { ...song.tracks[TRACK].automation, volume } }));
    expect(setPoint(full, TRACK, 'volume', { at: [250, 1], value: 1 })).toEqual([]);
    expect(setPoint(full, TRACK, 'volume', { at: [250, 1], value: 1 }, [3, 1])).not.toEqual([]);
  });

  it('moves along with bars that come in', () => {
    const song = withLine([1, 0], [3, 1]);
    expect(line(both(song, insertBars(song, 2, 2, counter('b'))))).toEqual([[1, 0], [5, 1]]);
  });

  it('is the same after bars that go', () => {
    const song = withLine([0, 0], [1, 1], [3, 0]);
    // Bar 2 goes, with the point at its start; half way down is where the line was at its end.
    expect(line(both(song, deleteBars(song, 1, 1, counter('b'))))).toEqual([[0, 0], [1, 0.5], [2, 0]]);
    expect(line(both(song, deleteBars(song, 0, 2, counter('b'))))).toEqual([[0, 0.5], [1, 0]]);
  });

  it('is undone after somebody else put bars in front, and not after they removed those it is in', () => {
    const song = withLine([2, 0.5]);
    const undo = invert(setPoint(song, TRACK, 'volume', { at: [3, 1], value: 1 }));
    const bars = insertBars(song, 0, 1, counter('b'));
    const after = transform(undo, bars, song);
    expect(after).not.toBeNull();
    expect((after!.ops[0] as Extract<Op, { type: 'track' }>).before!.automation.volume.map((p) => p.at)).toEqual([[3, 1], [4, 1]]);
    const gone = deleteBars(song, 3, 1, counter('b'));
    expect(transform(undo, gone, song)).toBeNull();
  });

  it('is played again in a repeat, from the height it has there', () => {
    const song = { ...withLine([0, 0], [4, 1]), repeats: [{ from: 1, to: 2, times: 2, endings: [] }] };
    const [{ points }] = perform(song).curves;
    // In quarter notes: bars 1 and 2, bar 2 again, then the rest.
    expect([0, 7.999, 8, 11.999, 12, 20].map((at) => Math.round(lineAt(points, at) * 100) / 100)).toEqual([0, 0.5, 0.25, 0.5, 0.5, 1]);
  });
});
