import { describe, expect, it } from 'vitest';
import { AnimationProperty, Color, EntityAnimation, Layer, LayerAnimation, Line, XYZ, animationClip, animationKey, animationTrack } from '@mintplayer/mercator-cad';
import { FRAME_BACKGROUND, animatedIn, fadedLayerNames, frameEntity, isFramed } from './frame-set';
import { labelsFitting, rulerTicks } from '../../editor/timeline/timeline-geometry';

// S9 (M7): which shapes the editor's frame draws, and how it fades them.

const clips = [animationClip(1, 'spin', 2, true), animationClip(2, 'blink', 1, false)];
const line = (tracks: ReturnType<typeof animationTrack>[] = [], layer: Layer | null = null): Line => {
  const made = new Line();
  made.startPoint = new XYZ(0, 0, 0);
  made.endPoint = new XYZ(10, 0, 0);
  made.layer = layer;
  if (tracks.length > 0) {
    made.animation = new EntityAnimation();
    made.animation.tracks = tracks;
  }
  return made;
};
const fading = (clip: number): Layer => {
  const layer = new Layer('fade');
  layer.animation = new LayerAnimation();
  layer.animation.tracks = [animationTrack(clip, AnimationProperty.Opacity, [animationKey(0, [1]), animationKey(1, [0])])];
  return layer;
};

describe('which shapes the frame draws', () => {
  it('a shape with a track in the clip, and not one that has tracks in another clip only', () => {
    const move = animationTrack(2, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(1, [1, 0, 0])]);
    expect(animatedIn(line([move]), 2)).toBe(true);
    expect(animatedIn(line([move]), 1)).toBe(false);
    expect(animatedIn(line(), 1)).toBe(false);
  });

  it('a shape on a layer the clip fades, with no track of its own', () => {
    const layer = fading(1);
    const faded = fadedLayerNames([layer], 1);
    expect([...faded]).toEqual(['fade']);
    expect(isFramed(line([], layer), 1, faded)).toBe(true);
    expect(isFramed(line(), 1, faded)).toBe(false);
    // The same layer in a clip that does not fade it.
    expect(fadedLayerNames([layer], 2).size).toBe(0);
  });
});

describe('a shape in the frame', () => {
  const opacity = (value: number): ReturnType<typeof animationTrack> => animationTrack(1, AnimationProperty.Opacity, [animationKey(0, [value])]);

  it('is posed from the rest pose and kept at full colour while it is opaque', () => {
    const shape = line([animationTrack(1, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [4, 0, 0])])]);
    shape.color = Color.fromRgb(200, 100, 50);
    expect(frameEntity(shape, clips, 1, 1, 1)).toBe(true);
    expect(shape.endPoint.x).toBeCloseTo(12, 9);
    expect([shape.color.r, shape.color.g, shape.color.b]).toEqual([200, 100, 50]);
  });

  it('fades towards the background by its opacity times its layer\'s', () => {
    const shape = line([opacity(0.5)]);
    shape.color = Color.fromRgb(230, 230, 230);
    expect(frameEntity(shape, clips, 1, 0, 0.5)).toBe(true);
    // 0.5 * 0.5 = 0.25 of the way from the background to the colour.
    const expected = Math.round(FRAME_BACKGROUND[0] + (230 - FRAME_BACKGROUND[0]) * 0.25);
    expect(shape.color.r).toBe(expected);
  });

  it('a shape that is not seen at all is left out', () => {
    expect(frameEntity(line([opacity(0)]), clips, 1, 0, 1)).toBe(false);
    expect(frameEntity(line(), clips, 1, 0, 0)).toBe(false);
  });

  it('a clip that is not there leaves the shape as drawn', () => {
    const shape = line();
    expect(frameEntity(shape, clips, 9, 0, 1)).toBe(true);
    expect(shape.endPoint.x).toBe(10);
  });
});

describe('the ruler', () => {
  it('labels about every tenth of the clip on a round step, from 0 to its end', () => {
    const ticks = rulerTicks(2, 30);
    expect(ticks[0]).toEqual({ time: 0, label: '0.00' });
    expect(ticks.at(-1)!.time).toBe(2);
    expect(rulerTicks(0, 30)).toEqual([]);
    expect(rulerTicks(120, 30).length).toBeLessThanOrEqual(13);
  });

  it('steps a whole number of frames where one fits, so each label is its frame\'s time', () => {
    // A quarter second at 30 fps is 7.5 frames: its marks were rounded to 0.27 and 0.77.
    expect(rulerTicks(2, 30).map((tick) => tick.label)).toEqual(['0.00', '0.20', '0.40', '0.60', '0.80', '1.00', '1.20', '1.40', '1.60', '1.80', '2.00']);
    // At 24 fps a quarter second is 6 frames.
    expect(rulerTicks(2.5, 24).map((tick) => tick.label)).toEqual(['0.00', '0.25', '0.50', '0.75', '1.00', '1.25', '1.50', '1.75', '2.00', '2.25', '2.50']);
  });

  it('takes as many labels as the ruler has room for, so the end\'s label stays clear of the one before', () => {
    // A ruler of 380 pixels, as the docked window gave: the fifths of a second ran "1.80" into "2.00".
    expect(labelsFitting(380)).toBe(5);
    expect(rulerTicks(2, 30, labelsFitting(380)).map((tick) => tick.label)).toEqual(['0.00', '0.50', '1.00', '1.50', '2.00']);
    expect(labelsFitting(2000)).toBe(12);
    expect(labelsFitting(60)).toBe(2);
    expect(labelsFitting(0)).toBe(12);
  });
});
