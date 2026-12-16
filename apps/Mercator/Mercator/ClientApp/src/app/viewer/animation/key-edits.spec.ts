import { describe, expect, it } from 'vitest';
import { AnimationEasing, AnimationProperty } from '@mintplayer/mercator-cad';
import { copyKeys, deleteKeys, dropClip, pasteKeys, retimeKeys, setEasing, snapToFrame, type AnimationShape } from './key-edits';
import { changedClips, freshClipName, type ClipData } from './clip-edits';

// M7, D17: the Timeline's edits of keys and clips.

const key = (time: number, value = time, easing: number = AnimationEasing.Linear) => ({ time, easing, values: [value] });
const animation = (): AnimationShape => ({
  tracks: [
    { clip: 1, property: AnimationProperty.Rotate, baseX: 1, baseY: 2, baseZ: 0, vertex: -1, keys: [key(0), key(0.5), key(1)] },
    { clip: 1, property: AnimationProperty.Opacity, baseX: 0, baseY: 0, baseZ: 0, vertex: -1, keys: [key(0.5, 1), key(2, 0)] },
    { clip: 2, property: AnimationProperty.Rotate, baseX: 0, baseY: 0, baseZ: 0, vertex: -1, keys: [key(0.25)] },
  ],
});
const times = (shape: AnimationShape, track: number): number[] => shape.tracks[track].keys.map((k) => k.time);

describe('retiming', () => {
  it('moves the selected keys and keeps the track sorted', () => {
    const shape = animation();
    retimeKeys(shape, [{ track: 0, key: 1 }], 0.3, 2);
    expect(times(shape, 0)).toEqual([0, 0.8, 1].map((t) => expect.closeTo(t, 6)));
  });

  it('keeps a group together and inside the clip: the delta is limited by the key that would leave first', () => {
    const shape = animation();
    retimeKeys(shape, [{ track: 0, key: 0 }, { track: 1, key: 1 }], -1, 2);
    // The key at 0 cannot go earlier, so none moves.
    expect(times(shape, 0)[0]).toBe(0);
    expect(times(shape, 1)).toEqual([0.5, 2]);
    retimeKeys(shape, [{ track: 0, key: 2 }, { track: 1, key: 1 }], 5, 2);
    expect(times(shape, 1)).toEqual([0.5, 2]);
    expect(times(shape, 0)[2]).toBe(1);
  });

  it('a key that lands on another takes its place', () => {
    const shape = animation();
    retimeKeys(shape, [{ track: 0, key: 0 }], 0.5, 2);
    expect(shape.tracks[0].keys.map((k) => [k.time, k.values[0]])).toEqual([[0.5, 0], [1, 1]]);
  });

  it('snaps a time to the frames of a rate', () => {
    expect(snapToFrame(0.51, 30)).toBeCloseTo(0.5, 9);
    expect(snapToFrame(0.52, 30)).toBeCloseTo(15.6 / 30 > 0.5 ? 16 / 30 : 0.5, 9);
  });
});

describe('easing and deleting', () => {
  it('sets the easing of the selected keys only', () => {
    const shape = animation();
    setEasing(shape, [{ track: 0, key: 1 }, { track: 1, key: 0 }], AnimationEasing.Step);
    expect(shape.tracks[0].keys.map((k) => k.easing)).toEqual([0, AnimationEasing.Step, 0]);
    expect(shape.tracks[1].keys.map((k) => k.easing)).toEqual([AnimationEasing.Step, 0]);
  });

  it('deletes keys, and a track left with none goes', () => {
    const shape = animation();
    deleteKeys(shape, [{ track: 1, key: 0 }, { track: 1, key: 1 }, { track: 0, key: 2 }]);
    expect(shape.tracks).toHaveLength(2);
    expect(times(shape, 0)).toEqual([0, 0.5]);
  });

  it('a deleted clip leaves no track behind', () => {
    const shape = animation();
    expect(dropClip(shape, 1)).toBe(true);
    expect(shape.tracks.map((t) => t.clip)).toEqual([2]);
    expect(dropClip(shape, 7)).toBe(false);
  });
});

describe('copy and paste', () => {
  it('pastes the copied keys from the time given, keeping their spread, easing and values', () => {
    const shape = animation();
    setEasing(shape, [{ track: 0, key: 2 }], AnimationEasing.EaseOut);
    const copied = copyKeys(shape, [{ track: 0, key: 1 }, { track: 0, key: 2 }]);
    expect(copied.map((c) => c.offset)).toEqual([0, 0.5]);
    const target: AnimationShape = { tracks: [] };
    expect(pasteKeys(target, 3, copied, 1, 4)).toBe(2);
    expect(target.tracks).toHaveLength(1);
    expect(target.tracks[0]).toMatchObject({ clip: 3, property: AnimationProperty.Rotate, baseX: 1, baseY: 2 });
    expect(target.tracks[0].keys.map((k) => [k.time, k.easing])).toEqual([[1, 0], [1.5, AnimationEasing.EaseOut]]);
  });

  it('replaces a key at the same time, and leaves out keys past the clip', () => {
    const shape = animation();
    const copied = copyKeys(shape, [{ track: 0, key: 2 }]);
    expect(pasteKeys(shape, 1, copied, 0.5, 2)).toBe(1);
    expect(shape.tracks[0].keys.find((k) => k.time === 0.5)?.values[0]).toBe(1);
    expect(shape.tracks[0].keys).toHaveLength(3);
    expect(pasteKeys(shape, 1, copied, 3, 2)).toBe(0);
  });
});

describe('clips', () => {
  const clips: ClipData[] = [{ id: 1, name: 'spin', duration: 2, loops: true }];

  it('a new clip has the next id, one second and loops', () => {
    const made = changedClips(clips, { kind: 'new', name: ' blink ' });
    expect(made).toEqual({ clips: [clips[0], { id: 2, name: 'blink', duration: 1, loops: true }], id: 2 });
  });

  it('refuses an empty name and one in use, whatever the case', () => {
    expect(changedClips(clips, { kind: 'new', name: '  ' })).toEqual({ refused: 'empty' });
    expect(changedClips(clips, { kind: 'new', name: 'SPIN' })).toEqual({ refused: 'duplicate' });
  });

  it('renames, but not to another clip\'s name, and not what is no clip', () => {
    const two = [...clips, { id: 2, name: 'blink', duration: 1, loops: false }];
    expect(changedClips(two, { kind: 'rename', id: 2, name: 'pulse' })).toMatchObject({ clips: [clips[0], { id: 2, name: 'pulse' }] });
    expect(changedClips(two, { kind: 'rename', id: 2, name: 'spin' })).toEqual({ refused: 'duplicate' });
    expect(changedClips(two, { kind: 'rename', id: 9, name: 'x' })).toEqual({ refused: 'unknown' });
  });

  it('deletes, sets the length and the loop', () => {
    expect(changedClips(clips, { kind: 'delete', id: 1 })).toEqual({ clips: [], id: null });
    expect(changedClips(clips, { kind: 'duration', id: 1, duration: 3.5 })).toMatchObject({ clips: [{ duration: 3.5 }] });
    expect(changedClips(clips, { kind: 'duration', id: 1, duration: 0 })).toEqual({ refused: 'duration' });
    expect(changedClips(clips, { kind: 'loops', id: 1, loops: false })).toMatchObject({ clips: [{ loops: false }] });
  });

  it('does not change the list it was given', () => {
    changedClips(clips, { kind: 'rename', id: 1, name: 'other' });
    expect(clips[0].name).toBe('spin');
  });

  it('names a fresh clip after the ones there are', () => {
    expect(freshClipName([], 'Clip')).toBe('Clip 1');
    expect(freshClipName([{ id: 1, name: 'clip 1', duration: 1, loops: true }], 'Clip')).toBe('Clip 2');
  });
});
