import { describe, expect, it } from 'vitest';
import {
  AnimationProperty,
  Color,
  EntityAnimation,
  Line,
  Transparency,
  XYZ,
  animateEntity,
  animationClip,
  animationKey,
  animationTrack,
  mirrorAcross,
  rotationAbout,
  scalingAbout,
  transformEntity,
  translation,
  composeSimilarity,
  type AnimationTrack,
  type Entity,
  type Similarity,
} from '@mintplayer/mercator-cad';
import { KeyRefused, cloneAnimation, keyedAnimation, poseOf, setKey, type KeyedEdit } from './key-making';

// M7, D17: the Animate mode's arithmetic. An edit made at a time becomes a key such that posing the shape as drawn at that time gives
// the edited shape, whatever the clip's other tracks already give.

const A = AnimationProperty;
const clips = [animationClip(1, 'spin', 2, true)];
const T = 0.5;

const line = (animation: AnimationTrack[] = []): Line => {
  const made = new Line();
  made.startPoint = new XYZ(0, 0, 0);
  made.endPoint = new XYZ(10, 0, 0);
  if (animation.length > 0) {
    made.animation = new EntityAnimation();
    made.animation.tracks = animation.map((track) => animationTrack(track.clip, track.property, track.keys.map((k) => animationKey(k.time, k.values, k.easing)), [track.baseX, track.baseY, track.baseZ], track.vertex));
  }
  return made;
};

const track = (property: number, keys: [number, number[]][], base: [number, number, number] = [0, 0, 0], vertex = -1): AnimationTrack =>
  animationTrack(1, property, keys.map(([time, values]) => animationKey(time, values)), base, vertex);

/** The shape as the view shows it at `time`: the rest pose with the clip's tracks. */
const posedAt = (rest: Line, time: number): Line => {
  const copy = line(rest.animation?.tracks ?? []);
  animateEntity(copy, clips, 1, time);
  copy.animation = null;
  return copy;
};

/** An edit by a similarity: the posed copy, transformed. Returns what `keyedAnimation` makes of it. */
function keyedMatrix(rest: Line, matrix: Similarity, time = T): { animation: EntityAnimation; edited: Line } {
  const posed = posedAt(rest, time);
  const edited = posedAt(rest, time);
  transformEntity(edited, matrix);
  const animation = keyedAnimation({ rest, posed, edited, clips, clipId: 1, time, edit: { kind: 'matrix', matrix } });
  return { animation, edited };
}

/** Poses a fresh rest shape with `animation` at `time`. */
function poseWith(animation: EntityAnimation, time: number): Line {
  return posedAt(line(animation.tracks), time);
}

const ends = (shape: Line): number[] => [shape.startPoint.x, shape.startPoint.y, shape.endPoint.x, shape.endPoint.y];
const expectEnds = (actual: Line, expected: Line): void => {
  ends(actual).forEach((value, i) => expect(value).toBeCloseTo(ends(expected)[i], 6));
};
const tracksOf = (animation: EntityAnimation, property: number): AnimationTrack[] => animation.tracks.filter((t) => t.property === property);

describe('a move', () => {
  it('on a shape with no track makes a move track: the rest pose at 0 and the offset at the time', () => {
    const rest = line();
    const { animation, edited } = keyedMatrix(rest, translation(3, 2));
    const [move] = tracksOf(animation, A.Move);
    expect(move.keys.map((key) => [key.time, key.values[0], key.values[1]])).toEqual([[0, 0, 0], [T, 3, 2]]);
    expectEnds(poseWith(animation, T), edited);
    // The drawing as drawn stays: the rest pose at time 0 is the line itself.
    expectEnds(poseWith(animation, 0), rest);
  });

  it('at 0 makes one key and no rest key', () => {
    const { animation } = keyedMatrix(line(), translation(1, 0), 0);
    expect(tracksOf(animation, A.Move)[0].keys).toHaveLength(1);
  });

  it('adds only what the clip does not give already: an existing move at the time is not counted twice', () => {
    const rest = line([track(A.Move, [[0, [0, 0, 0]], [1, [4, 0, 0]]])]);
    // At 0.5 the track gives (2, 0); the user moves the shape from there by (0, 3).
    const { animation, edited } = keyedMatrix(rest, translation(0, 3));
    expectEnds(poseWith(animation, T), edited);
    const move = tracksOf(animation, A.Move)[0];
    const key = move.keys.find((k) => Math.abs(k.time - T) < 1e-9)!;
    expect(key.values[0]).toBeCloseTo(2, 9);
    expect(key.values[1]).toBeCloseTo(3, 9);
    // The other keys stay.
    expect(move.keys).toHaveLength(3);
  });

  it('a second edit at the same time replaces the key, never doubles it', () => {
    const first = keyedMatrix(line(), translation(1, 0)).animation;
    const rest = line(first.tracks);
    const { animation } = keyedMatrix(rest, translation(0, 5));
    const move = tracksOf(animation, A.Move)[0];
    expect(move.keys.filter((k) => Math.abs(k.time - T) < 1e-9)).toHaveLength(1);
    expectEnds(poseWith(animation, T), (() => { const e = posedAt(rest, T); transformEntity(e, translation(0, 5)); return e; })());
  });
});

describe('a rotation', () => {
  it('about a base point makes a rotate track with that base, and the pose shows the turned shape', () => {
    const rest = line();
    const matrix = rotationAbout([5, 0], Math.PI / 2);
    const { animation, edited } = keyedMatrix(rest, matrix);
    const [rotate] = tracksOf(animation, A.Rotate);
    expect([rotate.baseX, rotate.baseY]).toEqual([expect.closeTo(5, 9), expect.closeTo(0, 9)]);
    expect(rotate.keys.map((k) => k.time)).toEqual([0, T]);
    expect(rotate.keys[0].values[0]).toBe(0);
    expect(rotate.keys[1].values[0]).toBeCloseTo(Math.PI / 2, 9);
    expectEnds(poseWith(animation, T), edited);
  });

  it('on top of a move and a scale the clip already has still shows the edited shape at the time', () => {
    const rest = line([track(A.Move, [[0, [0, 0, 0]], [1, [6, 2, 0]]]), track(A.Scale, [[0, [1]], [1, [3]]], [0, 0, 0])]);
    const matrix = composeSimilarity(rotationAbout([1, 1], 0.7), translation(-2, 1));
    const { animation, edited } = keyedMatrix(rest, matrix);
    expectEnds(poseWith(animation, T), edited);
    // Other times are not the edit's business: the pose at 0 is still the rest pose.
    expectEnds(poseWith(animation, 0), rest);
  });

  it('adds to the angle of an existing rotate track and keeps its base', () => {
    const rest = line([track(A.Rotate, [[0, [0]], [1, [1]]], [2, 2, 0])]);
    const { animation, edited } = keyedMatrix(rest, rotationAbout([9, -4], 0.3));
    const [rotate] = tracksOf(animation, A.Rotate);
    expect([rotate.baseX, rotate.baseY]).toEqual([2, 2]);
    const key = rotate.keys.find((k) => Math.abs(k.time - T) < 1e-9)!;
    expect(key.values[0]).toBeCloseTo(0.5 + 0.3, 9);
    expectEnds(poseWith(animation, T), edited);
  });
});

describe('a scale', () => {
  it('about a base point makes a scale track with the factor, and the pose shows the scaled shape', () => {
    const rest = line();
    const { animation, edited } = keyedMatrix(rest, scalingAbout([2, 0], 2));
    const [scale] = tracksOf(animation, A.Scale);
    expect(scale.keys.map((k) => k.values[0])).toEqual([1, expect.closeTo(2, 9)]);
    expect([scale.baseX, scale.baseY]).toEqual([expect.closeTo(2, 9), expect.closeTo(0, 9)]);
    expectEnds(poseWith(animation, T), edited);
  });

  it('multiplies the factor an existing track gives at the time', () => {
    const rest = line([track(A.Scale, [[0, [1]], [1, [3]]], [0, 0, 0])]);
    const { animation, edited } = keyedMatrix(rest, scalingAbout([0, 0], 0.5));
    const key = tracksOf(animation, A.Scale)[0].keys.find((k) => Math.abs(k.time - T) < 1e-9)!;
    // 2 at the time, then halved.
    expect(key.values[0]).toBeCloseTo(1, 9);
    expectEnds(poseWith(animation, T), edited);
  });
});

describe('a grip', () => {
  const grip = (rest: Line, to: [number, number], time = T): { animation: EntityAnimation; edited: Line } => {
    const posed = posedAt(rest, time);
    const edited = posedAt(rest, time);
    edited.endPoint = new XYZ(to[0], to[1], 0);
    return { animation: keyedAnimation({ rest, posed, edited, clips, clipId: 1, time, edit: { kind: 'diff' } }), edited };
  };

  it('makes a vertex track for the vertex that moved and none for the other', () => {
    const { animation, edited } = grip(line(), [12, 3]);
    const vertices = tracksOf(animation, A.Vertex);
    expect(vertices.map((v) => v.vertex)).toEqual([1]);
    expect(vertices[0].keys.map((k) => [k.time, ...k.values])).toEqual([[0, 0, 0, 0], [T, 2, 3, 0]]);
    expectEnds(poseWith(animation, T), edited);
  });

  it('turns the offset back through the pose the clip gives, so the vertex lands where it was dropped', () => {
    const rest = line([track(A.Rotate, [[0, [0]], [1, [Math.PI]]], [0, 0, 0]), track(A.Scale, [[0, [1]], [1, [2]]])]);
    const { animation, edited } = grip(rest, [-7, -1]);
    expectEnds(poseWith(animation, T), edited);
  });

  it('adds to an existing vertex key at the time', () => {
    const first = grip(line(), [11, 1]).animation;
    const rest = line(first.tracks);
    const { animation, edited } = grip(rest, [14, 4]);
    expect(tracksOf(animation, A.Vertex)).toHaveLength(1);
    expectEnds(poseWith(animation, T), edited);
  });

  it('is refused when the grip moved no vertex', () => {
    const rest = line();
    const posed = posedAt(rest, T);
    expect(() => keyedAnimation({ rest, posed, edited: posedAt(rest, T), clips, clipId: 1, time: T, edit: { kind: 'diff' } })).toThrow(KeyRefused);
  });
});

describe('Properties', () => {
  const props = (rest: Line, change: (shape: Line) => void): EntityAnimation => {
    const posed = posedAt(rest, T);
    const edited = posedAt(rest, T);
    change(edited);
    return keyedAnimation({ rest, posed, edited, clips, clipId: 1, time: T, edit: { kind: 'diff' } });
  };

  it('a colour is a colour track: the shape\'s own colour (white when it has none) at 0, the new one at the time', () => {
    const animation = props(line(), (shape) => (shape.color = Color.fromRgb(10, 20, 30)));
    const [colour] = tracksOf(animation, A.Colour);
    expect(colour.keys.map((k) => [k.time, ...k.values])).toEqual([[0, 255, 255, 255], [T, 10, 20, 30]]);
  });

  it('a colour keeps the shape\'s own colour as the first key', () => {
    const rest = line();
    rest.color = Color.fromRgb(1, 2, 3);
    const animation = props(rest, (shape) => (shape.color = Color.fromRgb(9, 9, 9)));
    expect(tracksOf(animation, A.Colour)[0].keys[0].values).toEqual([1, 2, 3]);
  });

  it('a transparency is an opacity key: 50 percent transparent is 0.5, and the rest is 1', () => {
    const animation = props(line(), (shape) => (shape.transparency = Transparency.of(50)));
    const [opacity] = tracksOf(animation, A.Opacity);
    expect(opacity.keys.map((k) => [k.time, k.values[0]])).toEqual([[0, 1], [T, 0.5]]);
  });

  it('ByLayer is no colour: nothing to key', () => {
    expect(() => props(line(), (shape) => (shape.color = Color.fromIndex(256)))).toThrow(KeyRefused);
  });
});

describe('what is refused', () => {
  it('a mirror, which no track holds', () => {
    const rest = line();
    const matrix = mirrorAcross([0, 0], [0, 1]);
    expect(() => keyedMatrix(rest, matrix)).toThrow(expect.objectContaining({ reason: 'mirror' }));
  });

  it('an identity, which changed nothing', () => {
    expect(() => keyedMatrix(line(), translation(0, 0))).toThrow(expect.objectContaining({ reason: 'nothing' }));
  });

  it('a clip that does not exist', () => {
    const rest = line();
    expect(() => keyedAnimation({ rest, posed: rest, edited: rest, clips, clipId: 9, time: 0, edit: { kind: 'diff' } as KeyedEdit })).toThrow(expect.objectContaining({ reason: 'clip' }));
  });
});

describe('helpers', () => {
  it('poseOf is the identity without tracks, and clones are independent', () => {
    expect(poseOf([], 0.5)).toEqual([1, 0, 0, 1, 0, 0]);
    const original = new EntityAnimation();
    original.tracks = [track(A.Move, [[0, [0, 0, 0]]])];
    const copy = cloneAnimation(original);
    copy.tracks[0].keys[0].values[0] = 9;
    expect(original.tracks[0].keys[0].values[0]).toBe(0);
  });

  it('setKey inserts in time order and replaces within a micro-second', () => {
    const t = track(A.Opacity, [[1, [0]]]);
    setKey(t, 0.5, [0.5], [1]);
    setKey(t, 0.5 + 1e-8, [0.7], [1]);
    expect(t.keys.map((k) => [k.time, k.values[0]])).toEqual([[1, 0], [0.5, 0.7]].sort((a, b) => a[0] - b[0]));
  });
});

export type { Entity };
