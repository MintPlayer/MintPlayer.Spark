import type { Technique, TrackTab } from '@mintplayer/music-model';
import { GUITAR, withTab } from '@mintplayer/music-model';
import { describeHit, readingOrder } from './describe';
import { drawScore } from './drawing.testing';
import { SPACE, STRING_SPACE } from './geometry';
import { hitTest } from './hit';
import { DARK, LIGHT, overlayShapes } from './overlay';
import { buildScore } from './score';
import type { TrackSpec } from './testing';
import { songOf } from './testing';

const strings = (view: TrackTab['view'], voice = 'E4:q C4.E4:q E2:q r:q | A3:w', name = 'Guitar'): TrackSpec => ({
  staves: [{ clef: 'treble', voices: [voice] }],
  name,
  tab: { tuning: GUITAR, capo: 0, view },
});

describe('a tab', () => {
  it('stands under its staff, alone, or not at all', () => {
    const tabs = (view: TrackTab['view']) => buildScore(songOf({ tracks: [strings(view)] })).staves.map((s) => s.tab !== null);
    expect([tabs('staff'), tabs('both'), tabs('tab')]).toEqual([[false], [false, true], [true]]);
  });

  it('is not made for an instrument on two staves', () => {
    const track: TrackSpec = { ...strings('both'), staves: [{ clef: 'treble', voices: ['E4:w'] }, { clef: 'bass', voices: ['C3:w'] }] };
    expect(buildScore(songOf({ tracks: [track] })).staves.map((s) => s.tab)).toEqual([null, null]);
  });

  it('has a fret on its string for every pitch', () => {
    const { layout } = drawScore(songOf({ tracks: [strings('both')] }));
    const [system] = layout.systems;
    const heads = layout.geometry(0).items.filter((i) => i.kind === 'head' && i.staff === 1 && i.bar === 0);
    expect(heads).toHaveLength(4);
    const on = heads.map((h) => Math.round((h.y + h.h / 2 - system.staffTops[1]) / STRING_SPACE) + 1).sort();
    expect(on).toEqual([1, 1, 2, 6]);
  });

  it('leaves room for the line of a bend', () => {
    const gap = (technique?: Technique) => {
      const song = songOf({ tracks: [strings('both', 'E4:q E4:q E4:q E4:q')] });
      const clip = song.tracks['t0'].clips['c0'];
      const events = Object.fromEntries(Object.entries(clip.events).map(([id, e], i) => [id, i === 0 ? { ...e, pitches: e.pitches.map((p) => withTab(p, { technique })) } : e]));
      const { layout } = drawScore({ ...song, tracks: { t0: { ...song.tracks['t0'], clips: { c0: { ...clip, events } } } } }, { width: 250 });
      const [a, b] = layout.geometry(0).items.filter((i) => i.kind === 'head' && i.staff === 1);
      return b.x - a.x;
    };
    const released = [[0, 0], [0.25, 3], [0.5, 3], [0.75, 0]].map(([at, semitones]) => ({ at, semitones }));
    expect(gap({ bend: released })).toBeGreaterThan(gap() + SPACE);
  });

  it('is found by its strings, also where nothing is written', () => {
    const { layout } = drawScore(songOf({ tracks: [strings('both')] }));
    const [system] = layout.systems;
    const bar = layout.geometry(0).bars[0];
    const at = (string: number, x: number) => hitTest(layout, x, system.y + system.staffTops[1] + (string - 1) * STRING_SPACE, { grid: [1, 4] });
    // Between the last rest and the bar line, which is an item too.
    const open = at(3, bar.noteEndX - 12);
    expect(open).toMatchObject({ string: 3, staff: 0, row: 1, item: null, pitch: { step: 4, octave: 3 } });
    const head = layout.geometry(0).items.find((i) => i.kind === 'head' && i.staff === 1);
    expect(at(1, (head?.x ?? 0) + (head?.w ?? 0) / 2)).toMatchObject({ string: 1, barTime: [0, 1], item: { kind: 'head' } });
    // On the staff above it there are no strings.
    expect(hitTest(layout, bar.noteEndX - 2, system.y + system.staffTops[0] + 20, { grid: [1, 4] })?.string).toBeNull();
  });

  it('says the string and the fret, and the staff above it does not', () => {
    const score = buildScore(songOf({ tracks: [strings('both')] }));
    const pitches = (row: number) => {
      const [first] = readingOrder(score, row);
      return first.description.kind === 'note' ? first.description.pitches[0].fretted : null;
    };
    expect([pitches(0), pitches(1)]).toEqual([undefined, { string: 1, fret: 0 }]);
  });

  it('is one staff to who listens', () => {
    const { layout } = drawScore(songOf({ tracks: [strings('both')] }));
    const hit = hitTest(layout, 300, layout.systems[0].staffTops[1], { grid: [1, 4] });
    expect(hit).not.toBeNull();
    expect(hit === null ? 0 : describeHit(layout.score, hit).staves).toBe(1);
  });

  it('shows the caret on one string, and on the whole track without one', () => {
    const { layout } = drawScore(songOf({ tracks: [strings('both')] }));
    const heights = (string: number | null) =>
      [...overlayShapes(layout, { cursors: [{ id: 'c', name: '', color: 'red', track: 't0', staff: 0, string, time: 0 }] }, LIGHT, new Set([0])).values()]
        .flat()
        .map((s) => (s.kind === 'rect' ? s.h : 0));
    expect(heights(3)).toEqual([STRING_SPACE]);
    expect(heights(null)).toHaveLength(1);
    expect(heights(null)[0]).toBeGreaterThan(10 * STRING_SPACE);
  });

  it('colours the fret of a note that sounds', () => {
    const song = songOf({ tracks: [strings('tab', 'G4:w')] });
    const { layout } = drawScore(song);
    const [event] = Object.keys(song.tracks['t0'].clips['c0'].events);
    const shapes = [...overlayShapes(layout, { sounding: new Set([event]), playhead: 0 }, DARK, new Set([0])).values()].flat();
    expect(shapes.filter((s) => s.kind === 'text')).toMatchObject([{ text: '3', font: 'fret', fill: DARK.sounding }]);
  });
});
