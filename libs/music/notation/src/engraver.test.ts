import { apply, fraction, moveSteps, toDiatonic } from '@mintplayer/music-model';
import { drawScore } from './drawing.testing';
import { boxesOfEvent, boxOfBar, hitTest, placeOfTime, selectRectangle, timeAt } from './hit';
import { overlaps } from './overlap.testing';
import { FIXTURES, songOf } from './testing';

/** Two half heads a second apart touch by the width of the stem between them. */
const TOLERANCE = 2.5;

describe.each(FIXTURES)('$name', ({ song, width }) => {
  const drawn = drawScore(songOf(song), { width: width ?? 900 });
  const { layout } = drawn;

  it('has no glyph over another', () => {
    expect(drawn.glyphs.flatMap((line) => overlaps(line, TOLERANCE))).toEqual([]);
  });

  it('finds every note head back from its place', () => {
    layout.systems.forEach((system, index) => {
      for (const item of layout.geometry(index).items.filter((i) => i.kind === 'head')) {
        const hit = hitTest(layout, item.x + item.w / 2, system.y + item.y + item.h / 2, { grid: fraction(1, 96) });
        const glyph = layout.score.bars[item.bar].staves[item.staff].voices[item.voice][item.glyph];
        const written = glyph.heads.find((h) => h.index === item.head)!.written;
        expect(hit?.bar).toBe(item.bar);
        expect(hit?.row).toBe(item.staff);
        expect(toDiatonic(hit!.written)).toBe(toDiatonic(written));
        expect(hit?.barTime).toBeDefined();
      }
    });
  });

  it('keeps every line inside the width', () => {
    for (const system of layout.systems) {
      if (system.end - system.first > 1) expect(system.width).toBeLessThanOrEqual((width ?? 900) + 1);
    }
  });
});

const fixture = (name: string) => FIXTURES.find((f) => f.name === name)!;

it('draws the two halves of a tie over a line break', () => {
  const drawn = drawScore(songOf(fixture('ties over a line break').song), { width: 380 });
  expect(drawn.layout.systems.length).toBeGreaterThan(1);
  const second = drawn.layout.systems[1];
  expect(drawn.layout.score.bars[second.first].staves[0].voices[0][0].tieFrom).toBe(true);
  // VexFlow draws a tie as two curves.
  expect(drawn.calls[1].filter((c) => c.name === 'quadraticCurveTo').length).toBeGreaterThanOrEqual(2);
});

it('moves a lower chord aside when it is a second under the upper voice', () => {
  const drawn = drawScore(songOf({ tracks: [{ staves: [{ clef: 'treble', voices: ['C5:w', 'G4.B4:w'] }] }] }));
  const heads = drawn.layout.geometry(0).items.filter((i) => i.kind === 'head');
  const upper = heads.find((h) => h.voice === 0)!;
  for (const lower of heads.filter((h) => h.voice === 1)) expect(lower.x).toBeGreaterThanOrEqual(upper.x + upper.w - TOLERANCE);
});

describe('editing', () => {
  const bars = Array.from({ length: 40 }, () => 'C5:h E5:h').join(' | ');
  const song = songOf({ tracks: [{ staves: [{ clef: 'treble', voices: [bars] }] }] });
  // One note of bar 18, a step up.
  const edited = () => {
    const event = Object.values(song.tracks['t0'].clips['c0'].events)[34];
    return apply(song, moveSteps(song, { track: 't0', clip: 'c0', events: new Set([event.id]) }, 1));
  };

  it('draws and measures only what changed', () => {
    const drawn = drawScore(song, { width: 700 });
    const before = drawn.layout.signatures;
    drawn.update(edited(), { width: 700 });
    expect(drawn.layout.measured).toBe(1);
    const changed = drawn.layout.signatures.filter((s, i) => s !== before[i]);
    expect(changed).toHaveLength(1);
  });

  it('keeps a fixed number of bars on a line', () => {
    const drawn = drawScore(song, { width: 500, barsPerLine: 2 });
    expect(drawn.layout.systems.every((s) => s.end - s.first <= 2)).toBe(true);
    expect(drawn.layout.systems).toHaveLength(20);
  });
});

describe('places', () => {
  const drawn = drawScore(songOf({ tracks: [{ staves: [{ clef: 'treble', voices: ['C5:q D5:q E5:q F5:q | 3[G4:8 A4:8 B4:8] C5:q D5:h'] }] }] }));
  const { layout } = drawn;

  it('goes from a time to x and back', () => {
    for (const time of [0, 0.25, 0.5, 1, 1.25, 1.75]) {
      const place = placeOfTime(layout, time)!;
      expect(timeAt(layout, place.x, layout.systems[place.system].y + 10)).toBeCloseTo(time, 3);
    }
  });

  it('snaps to the slots of a triplet', () => {
    const place = placeOfTime(layout, 1 + 1 / 12)!;
    const hit = hitTest(layout, place.x, layout.systems[0].y + layout.systems[0].staffTops[0] - 30, { grid: fraction(1, 8) });
    expect(hit?.barTime).toEqual([1, 12]);
  });

  it('gives the boxes of a note and a bar', () => {
    const [first] = layout.score.bars[0].staves[0].voices[0];
    expect(boxesOfEvent(layout, first.event!)).toHaveLength(1);
    expect(boxOfBar(layout.systems, 1)!.x).toBeGreaterThan(boxOfBar(layout.systems, 0)!.x);
  });

  it('selects what a rectangle touches', () => {
    const [selected] = selectRectangle(layout, { x: 0, y: 0, w: boxOfBar(layout.systems, 1)!.x, h: layout.height });
    expect(selected.events.size).toBe(4);
  });
});
