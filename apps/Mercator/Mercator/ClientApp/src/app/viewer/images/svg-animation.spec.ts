import { describe, expect, it } from 'vitest';
import type { SvgChannel, SvgClipTracks, SvgEntityTrack } from './clip-frames';
import { animateSvg, entityGroupOf, STEP_LEAD_S, timelineOf } from './svg-animation';

// The structure S8 verified in Chromium, Firefox and WebKit (docs/mercator_image_icon_export_PRD.md §5): one nested group per transform,
// `animate` for colour, opacity and the path, `calcMode="spline"` with one `keySplines` per interval.

const svgOf = (d = 'M 0 0 L 10 0'): string =>
  [
    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
    '<g id="layer-1" data-layer="Other &amp; Co">',
    '<g data-handle="1A">',
    `<path d="${d}" stroke="#ff0000" fill="none" stroke-width="0.5"/>`,
    '</g>',
    '<g data-handle="1B">',
    '<path d="M 5 5 L 6 6" stroke="#00ff00" fill="none" stroke-width="0.5"/>',
    '</g>',
    '</g>',
    '</svg>',
  ].join('\n');

const entity = (channels: SvgChannel[], vertex: SvgEntityTrack['vertex'] = null): SvgClipTracks => ({ entities: [{ handle: '1A', channels, vertex }], layers: [] });
const options = { durationS: 2, loops: true, fps: 4 };
const count = (text: string, what: string): number => text.split(what).length - 1;
const key = <T>(t: number, value: T, easing: 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step' = 'linear') => ({ t, value, easing });

describe('the timeline of a track', () => {
  it('covers the whole clip: it starts at 0 and ends at the clip\'s end', () => {
    const timeline = timelineOf([key(0.5, 1), key(1, 3)], 2, String);
    expect(timeline.times).toEqual([0, 0.5, 1, 2]);
    expect(timeline.values).toEqual(['1', '1', '3', '3']);
    expect(timeline.easings).toHaveLength(timeline.times.length - 1);
  });

  it('writes a step as a duplicate key a tenth of a millisecond before the next (S8)', () => {
    const timeline = timelineOf([key(0, 1, 'step'), key(1, 5)], 1, String);
    expect(timeline.times).toEqual([0, 1 - STEP_LEAD_S, 1]);
    expect(timeline.values).toEqual(['1', '1', '5']);
  });

  it('cuts a key past the end of the clip', () => {
    expect(timelineOf([key(0, 0), key(1, 1), key(5, 9)], 2, String).times).toEqual([0, 1, 2]);
  });
});

describe('an animated SVG', () => {
  it('moves a shape with a translate in a group of its own, with the easing as a spline', async () => {
    const { svg } = await animateSvg(svgOf(), entity([{ kind: 'move', keys: [key<readonly [number, number]>(0, [0, 0], 'easeInOut'), key<readonly [number, number]>(1, [4, -2])] }]), options);
    expect(svg).toContain('<animateTransform attributeName="transform" type="translate"');
    expect(svg).toContain('values="0 0;4 -2;4 -2"');
    expect(svg).toContain('keyTimes="0;0.5;1"');
    expect(svg).toContain('calcMode="spline" keySplines="0.42 0 0.58 1;0 0 1 1"');
    expect(svg).toContain('dur="2s" repeatCount="indefinite"');
    expect(count(svg, '<g'), 'groups balance').toBe(count(svg, '</g>'));
  });

  it('turns a shape about its base point: the values are the angle and the point', async () => {
    const { svg } = await animateSvg(svgOf(), entity([{ kind: 'rotate', base: [3, 4], keys: [key(0, 0), key(2, -90)] }]), options);
    expect(svg).toContain('type="rotate"');
    expect(svg).toContain('values="0 3 4;-90 3 4"');
  });

  it('scales about the base point with static translations around the animated scale', async () => {
    const { svg } = await animateSvg(svgOf(), entity([{ kind: 'scale', base: [3, 4], keys: [key(0, 1), key(2, 2)] }]), options);
    expect(svg).toContain('<g transform="translate(3 4)"><g><animateTransform attributeName="transform" type="scale"');
    expect(svg).toContain('<g transform="translate(-3 -4)">');
    expect(svg).toContain('values="1;2"');
  });

  it('nests the transforms as the evaluation applies them: scale innermost, then the turn, the move outermost', async () => {
    const { svg } = await animateSvg(
      svgOf(),
      entity([
        { kind: 'scale', base: [0, 0], keys: [key(0, 1), key(2, 2)] },
        { kind: 'rotate', base: [0, 0], keys: [key(0, 0), key(2, 90)] },
        { kind: 'move', keys: [key<readonly [number, number]>(0, [0, 0]), key<readonly [number, number]>(2, [1, 1])] },
      ]),
      options,
    );
    const at = (what: string): number => svg.indexOf(what);
    expect(at('type="translate"')).toBeLessThan(at('type="rotate"'));
    expect(at('type="rotate"')).toBeLessThan(at('type="scale"'));
    expect(at('type="scale"')).toBeLessThan(at('<path'));
  });

  it('animates the colour on the path\'s stroke, not on a fill that is none', async () => {
    const { svg } = await animateSvg(svgOf(), entity([{ kind: 'colour', keys: [key(0, '#ff0000'), key(2, '#0000ff')] }]), options);
    const group = entityGroupOf(svg, '1A')!;
    const inner = svg.slice(group.contentStart, group.contentEnd);
    expect(inner).toContain('<animate attributeName="stroke"');
    expect(inner).toContain('values="#ff0000;#0000ff"');
    expect(inner).not.toContain('attributeName="fill"');
    // The other shape is untouched.
    expect(svg.slice(entityGroupOf(svg, '1B')!.contentStart, entityGroupOf(svg, '1B')!.contentEnd)).not.toContain('<animate');
  });

  it('fades a shape with an opacity animate on a group around it', async () => {
    const { svg } = await animateSvg(svgOf(), entity([{ kind: 'opacity', keys: [key(0, 1), key(1, 0.25), key(2, 1)] }]), options);
    expect(svg).toContain('<g><animate attributeName="opacity"');
    expect(svg).toContain('values="1;0.25;1"');
  });

  it('fades a layer on the layer\'s own group, found by its name', async () => {
    const tracks: SvgClipTracks = { entities: [], layers: [{ layer: 'Other & Co', opacity: [key(0, 1), key(2, 0)] }] };
    const { svg } = await animateSvg(svgOf(), tracks, options);
    expect(svg).toContain('<g id="layer-1" data-layer="Other &amp; Co"><animate attributeName="opacity"');
    expect(svg).toContain('values="1;0"');
  });

  it('plays once and holds the end when the clip does not loop', async () => {
    const { svg } = await animateSvg(svgOf(), entity([{ kind: 'move', keys: [key<readonly [number, number]>(0, [0, 0]), key<readonly [number, number]>(2, [1, 0])] }]), { ...options, loops: false });
    expect(svg).toContain('repeatCount="1" fill="freeze"');
  });

  it('leaves a shape that drew nothing alone', async () => {
    const tracks: SvgClipTracks = { entities: [{ handle: 'FF', channels: [{ kind: 'move', keys: [key<readonly [number, number]>(0, [0, 0]), key<readonly [number, number]>(1, [1, 1])] }], vertex: null }], layers: [] };
    const { svg } = await animateSvg(svgOf(), tracks, options);
    expect(svg).toBe(svgOf());
  });
});

describe('a shape whose vertices move', () => {
  const shared = { sharedTimes: [0, 2], easings: ['easeIn' as const, 'linear' as const] };

  it('animates the path between the keys when its commands stay (S8)', async () => {
    const { svg, stillShapes } = await animateSvg(svgOf(), entity([], shared), {
      ...options,
      vertexSvgAt: async (t) => svgOf(`M 0 0 L ${10 + 5 * t} 0`),
    });
    expect(stillShapes).toEqual([]);
    expect(svg).toContain('<animate attributeName="d"');
    expect(svg).toContain('values="M 0 0 L 10 0;M 0 0 L 20 0"');
    expect(svg).toContain('calcMode="spline" keySplines="0.42 0 1 1"');
  });

  it('writes the path per frame at the export\'s fps when it has an arc', async () => {
    const { svg } = await animateSvg(svgOf(), entity([], shared), {
      ...options,
      vertexSvgAt: async (t) => svgOf(`M 0 0 A 5 5 0 0 1 ${10 + t} 0`),
    });
    // 2 s at 4 fps, looping: 8 frames.
    const values = /<animate attributeName="d"[^>]*values="([^"]*)"/.exec(svg)![1].split(';');
    expect(values).toHaveLength(8);
    expect(svg).toContain('calcMode="discrete"');
    expect(svg).toContain('keyTimes="0;0.125;0.25');
  });

  it('writes the path per frame when the shape\'s vertex tracks have different key times', async () => {
    const { svg } = await animateSvg(svgOf(), entity([], { sharedTimes: null, easings: [] }), {
      ...options,
      vertexSvgAt: async (t) => svgOf(`M 0 0 L ${10 + t} 0`),
    });
    expect(svg).toContain('calcMode="discrete"');
  });

  it('leaves the shape standing when its path changes shape between frames, and says so', async () => {
    const { svg, stillShapes } = await animateSvg(svgOf(), entity([], shared), {
      ...options,
      vertexSvgAt: async (t) => svgOf(t > 0.5 ? 'M 0 0 L 1 1 L 2 2' : 'M 0 0 L 1 1'),
    });
    expect(stillShapes).toEqual(['1A']);
    expect(svg).not.toContain('attributeName="d"');
  });
});
