import { describe, expect, it } from 'vitest';
import { rectangle } from './bench';
import { Board, BoardCourtyard, BoardOutline, BoardPad, BoardTrack, BoardVia, BoardZoneFill, DrcNetClass, DrcRules, drc } from './index';
import { fillZones, holeFreePieces, type PourObstacles, type PourPoint } from './pours';

// What the check says about holes, about copper beside the board, and about rounding (docs/mercator_pcb_quality_PRD.md §4.1 and §4.3).

const TOP = 1;
const BOTTOM = 2;

function boardOf(): { board: Board; id: () => number } {
  const board = new Board();
  board.copperLayers = 2;
  let next = 0;
  return { board, id: () => ++next };
}

type Made = ReturnType<typeof boardOf>;

const outline = ({ board, id }: Made, points: number[]): void => void board.outlines.push(Object.assign(new BoardOutline(), { id: id(), points }));

function track({ board, id }: Made, layer: number, net: number, from: readonly [number, number], to: readonly [number, number], width = 0.25): number {
  const made = Object.assign(new BoardTrack(), { id: id(), layer, net, x0: from[0], y0: from[1], x1: to[0], y1: to[1], width });
  board.tracks.push(made);
  return made.id;
}

function via({ board, id }: Made, net: number, x: number, y: number, diameter = 0.8, drill = 0.4): number {
  const made = Object.assign(new BoardVia(), { id: id(), net, x, y, diameter, drill, fromLayer: 0, toLayer: 1 });
  board.vias.push(made);
  return made.id;
}

function pad({ board, id }: Made, net: number, x: number, y: number, extra: Partial<BoardPad> = {}): number {
  const made = Object.assign(new BoardPad(), { id: id(), part: 1, designator: 'J1', number: '1', net, x, y, shape: 0, size: 2, layers: BOTTOM, drill: 1, plated: false }, extra);
  board.pads.push(made);
  return made.id;
}

const found = ({ board }: Made, code: string, rules = new DrcRules()) => drc(board, rules).filter((marker) => marker.code === code);

// docs/mercator_pcb_capabilities_PRD.md C-D20, C-D22.
describe("a via under a part, for a maker who can't have one there", () => {
  const cant = Object.assign(new DrcRules(), { viasUnderParts: false });
  const part = (made: Made, side = 0): number => {
    const area = Object.assign(new BoardCourtyard(), { id: made.id(), part: 1, designator: 'U1', side, points: rectangle(10, 10, 6, 6) });
    made.board.partAreas.push(area);
    return area.id;
  };

  it('is an error for its whole copper, and none for who can', () => {
    const made = boardOf();
    const area = part(made);
    const [inside, across] = [via(made, 1, 10, 10), via(made, 2, 13.3, 10)];
    via(made, 3, 13.5, 13.5);
    const markers = found(made, 'viaUnderPart', cant);
    expect(markers.map(({ items }) => [...items])).toEqual([[inside, area], [across, area]]);
    expect(markers.map(({ args }) => [...args])).toEqual([['U1'], ['U1']]);
    expect(found(made, 'viaUnderPart')).toHaveLength(0);
  });

  it('counts on the sides that the via reaches', () => {
    const made = boardOf();
    made.board.copperLayers = 4;
    part(made, 1);
    const blind = via(made, 1, 10, 10);
    made.board.vias.find(({ id }) => id === blind)!.toLayer = 1;
    expect(found(made, 'viaUnderPart', cant)).toHaveLength(0);
    made.board.vias.find(({ id }) => id === blind)!.toLayer = 3;
    expect(found(made, 'viaUnderPart', cant)).toHaveLength(1);
  });

  it('is said once when it is in a surface pad too', () => {
    const made = boardOf();
    part(made);
    pad(made, 1, 10, 10, { drill: 0, layers: TOP });
    via(made, 1, 10, 10);
    expect([found(made, 'viaUnderPart', cant).length, found(made, 'viaInPad', cant).length]).toEqual([1, 0]);
    expect(found(made, 'viaInPad')).toHaveLength(1);
  });
});

describe('the holes in a surface pad of a part', () => {
  it('are one warning for the part when they are not plated, and none when they are', () => {
    const made = boardOf();
    pad(made, 4, 10, 10, { designator: 'U1', number: '17', drill: 0, layers: TOP, size: 3 });
    const holes = [9.5, 10.5].map((x) => pad(made, 4, x, 10, { designator: 'U1', number: '17', drill: 0.3, size: 0.6 }));
    const [marker, ...more] = found(made, 'thermalHoles');
    expect([[...marker.items], [...marker.args], more.length]).toEqual([holes, ['U1'], 0]);
    for (const each of made.board.pads) if (each.drill > 0) Object.assign(each, { plated: true, layers: TOP | BOTTOM });
    expect(found(made, 'thermalHoles')).toHaveLength(0);
  });
});

describe('copper beside the board', () => {
  const edge = [0, 0, 40, 0, 40, 30, 0, 30];

  it('flags a via and a track far outside the edge, once each', () => {
    const made = boardOf();
    outline(made, edge);
    const [a, b] = [via(made, 1, 80, 10), track(made, 0, 2, [60, 5], [70, 5])];
    expect(found(made, 'copperOutside').map(({ items }) => items[0]).sort()).toEqual([a, b].sort());
    expect(found(made, 'copperToEdge')).toHaveLength(0);
  });

  it('flags a track that leaves the board, and copper in a cut-out', () => {
    const made = boardOf();
    outline(made, edge);
    outline(made, [10, 10, 20, 10, 20, 20, 10, 20]);
    track(made, 0, 1, [35, 5], [45, 5]);
    via(made, 2, 15, 15);
    expect(found(made, 'copperOutside')).toHaveLength(2);
  });

  it('flags a polygon with every corner outside, and calls one across the edge too close to it', () => {
    const made = boardOf();
    outline(made, edge);
    pad(made, 1, 50, 10, { shape: 1, points: rectangle(50, 10, 2, 1), drill: 0, layers: TOP });
    pad(made, 2, 40, 20, { part: 2, shape: 1, points: rectangle(40, 20, 2, 1), drill: 0, layers: TOP });
    expect(found(made, 'copperOutside')).toHaveLength(1);
    expect(found(made, 'copperToEdge')).toHaveLength(1);
  });

  it('says nothing of copper inside, nor without an edge', () => {
    const inside = boardOf();
    outline(inside, edge);
    via(inside, 1, 5, 5);
    track(inside, 0, 2, [10, 5], [20, 5]);
    expect(found(inside, 'copperOutside')).toHaveLength(0);
    const without = boardOf();
    via(without, 1, 500, 5);
    expect(found(without, 'copperOutside')).toHaveLength(0);
  });
});

describe('a hole that is not plated', () => {
  it('flags a track, a via and a fill over it, whatever their net', () => {
    const made = boardOf();
    const hole = pad(made, 0, 10, 10, { designator: '', number: '', part: 0, layers: 0, drill: 3 });
    const t = track(made, 0, 1, [5, 10], [15, 10]);
    const v = via(made, 2, 11.8, 10.5);
    const zone = Object.assign(new BoardZoneFill(), { id: 900, net: 3, layer: 1, points: rectangle(10, 10, 10, 10) });
    made.board.zones.push(zone);
    const markers = found(made, 'copperOverHole');
    expect(markers.map(({ items }) => items[0]).sort((a, b) => a - b)).toEqual([t, v, 900].sort((a, b) => a - b));
    expect(markers.every(({ items }) => items[1] === hole)).toBe(true);
  });

  it('asks for the distance of the rules, and no more', () => {
    const made = boardOf();
    pad(made, 0, 10, 10, { part: 0, layers: 0, drill: 2 });
    track(made, 0, 1, [5, 11.3], [15, 11.3], 0.2); // 0.2 mm from the hole's edge
    expect(found(made, 'copperOverHole')).toHaveLength(0);
    track(made, 1, 1, [5, 8.75], [15, 8.75], 0.2); // 0.15 mm
    const [marker] = found(made, 'copperOverHole');
    expect([...marker.args]).toEqual(['0.15', '0.2']);
  });

  it("lets its pad's own copper and what joins it on that side be", () => {
    const made = boardOf();
    pad(made, 4, 10, 10);
    track(made, 1, 4, [10, 10], [20, 10]);
    expect(found(made, 'copperOverHole')).toHaveLength(0);
    expect(found(made, 'padBodySide')).toHaveLength(0);
    expect(found(made, 'unroutedNet')).toHaveLength(0);
  });

  it('points at a track that ends on the side without copper, and does not join it', () => {
    const made = boardOf();
    const p = pad(made, 4, 10, 10);
    const t = track(made, 0, 4, [10, 10], [20, 10]);
    const [marker, ...more] = found(made, 'padBodySide');
    expect(more).toHaveLength(0);
    expect([...marker.items]).toEqual([p, t]);
    expect([...marker.args]).toEqual(['J1-1']);
    expect(found(made, 'unroutedNet')).toHaveLength(1);
    expect(found(made, 'copperOverHole')).toHaveLength(0);
  });

  it('has nothing to say of a plated pad, on either side', () => {
    const made = boardOf();
    pad(made, 4, 10, 10, { plated: true, layers: TOP | BOTTOM });
    track(made, 0, 4, [10, 10], [20, 10]);
    track(made, 1, 4, [10, 10], [10, 20]);
    expect(drc(made.board, new DrcRules())).toHaveLength(0);
  });

  it('lets a track pass on the side without copper, where the ring would have been', () => {
    const made = boardOf();
    pad(made, 4, 10, 10); // ring to 1 mm, hole to 0.5 mm
    track(made, 0, 5, [5, 10.85], [15, 10.85], 0.25);
    expect(found(made, 'clearance')).toHaveLength(0);
    expect(found(made, 'copperOverHole')).toHaveLength(0);
    track(made, 1, 6, [5, 10.85], [15, 10.85], 0.25);
    expect(found(made, 'clearance').length + found(made, 'short').length).toBeGreaterThan(0);
  });

  it('still asks for a ring of copper round it, which the lead is soldered to', () => {
    const made = boardOf();
    pad(made, 4, 10, 10, { size: 1.1 });
    expect(found(made, 'annularRing')).toHaveLength(1);
  });

  it('warns of a net on a hole that has no copper at all', () => {
    const made = boardOf();
    pad(made, 4, 10, 10, { layers: 0 });
    const [marker] = found(made, 'holeNet');
    expect(marker.args[0]).toBe('J1-1');
  });
});

describe('vias and pads', () => {
  it("refuses a via in a component's hole, plated or not, and says it once", () => {
    for (const plated of [true, false]) {
      const made = boardOf();
      const p = pad(made, 4, 10, 10, { plated, layers: plated ? TOP | BOTTOM : BOTTOM });
      const v = via(made, 4, 10.2, 10);
      const [marker, ...more] = found(made, 'viaInHole');
      expect(more).toHaveLength(0);
      expect([...marker.items]).toEqual([v, p]);
      expect(found(made, 'holeToHole')).toHaveLength(0);
      expect(found(made, 'copperOverHole')).toHaveLength(0);
    }
  });

  it('names a mounting hole by its size', () => {
    const made = boardOf();
    pad(made, 0, 10, 10, { designator: '', number: '', part: 0, layers: 0, drill: 3.2 });
    via(made, 4, 10, 10);
    expect([...found(made, 'viaInHole')[0].args]).toEqual(['Ø3.2 mm']);
  });

  it('warns of a via in a surface pad, and not of a thermal pad full of them', () => {
    const made = boardOf();
    const p = pad(made, 4, 10, 10, { shape: 1, points: rectangle(10, 10, 4, 4), size: 4, drill: 0, plated: true, layers: TOP });
    const first = via(made, 4, 9, 9);
    expect([...found(made, 'viaInPad')[0].items]).toEqual([p, first]);
    for (const [x, y] of [[11, 9], [9, 11], [11, 11]]) via(made, 4, x, y);
    expect(found(made, 'viaInPad')).toHaveLength(0);
  });

  it("holds a via to its own minimums, and a component's hole to its own", () => {
    const rules = Object.assign(new DrcRules(), { minDrill: 0.5, minAnnularRing: 0.3, minViaDrill: 0.15, minViaAnnularRing: 0.05 });
    const made = boardOf();
    via(made, 1, 10, 10, 0.4, 0.2);
    expect(drc(made.board, rules).filter(({ code }) => code === 'drill' || code === 'annularRing')).toHaveLength(0);
    pad(made, 2, 20, 10, { size: 0.9, drill: 0.4 });
    expect(found(made, 'drill', rules)).toHaveLength(1);
    expect(found(made, 'annularRing', rules)).toHaveLength(1);
  });
});

describe("what the board's maker can't make", () => {
  const codes = (made: Made, rules: DrcRules): string[] => drc(made.board, rules).map(({ code }) => code);

  it('is a via with a hole they have no tool for, with the holes there are', () => {
    const rules = Object.assign(new DrcRules(), { viaDrills: [0.6, 1] });
    const made = boardOf();
    const [wrong] = [via(made, 1, 10, 10, 1.6, 0.8), via(made, 1, 20, 10, 1.6, 0.6)];
    const [marker, ...more] = found(made, 'viaSize', rules);
    expect(more).toHaveLength(0);
    expect([...marker.items]).toEqual([wrong]);
    expect([...marker.args]).toEqual(['0.8', '0.6, 1']);
    expect(found(made, 'viaSize')).toHaveLength(0);
  });

  it('is a board that is too thick, and one with too many copper layers', () => {
    const made = boardOf();
    Object.assign(made.board, { thickness: 2.4, copperLayers: 4 });
    outline(made, [0, 0, 40, 0, 40, 30, 0, 30]);
    const [thick] = found(made, 'boardThickness', Object.assign(new DrcRules(), { maxThickness: 1.6 }));
    expect([[...thick.args], thick.x, thick.y]).toEqual([['2.4', '1.6'], 20, 15]);
    const [layers] = found(made, 'copperLayers', Object.assign(new DrcRules(), { maxCopper: 2 }));
    expect([...layers.args]).toEqual(['4', '2']);
    expect(codes(made, Object.assign(new DrcRules(), { maxThickness: 2.4, maxCopper: 4 }))).toEqual([]);
    expect(codes(made, new DrcRules())).toEqual([]);
  });

  it('is no matter of a maker: a surface part on a side without copper, once for the part', () => {
    const made = boardOf();
    for (const [number, x] of [['1', 9], ['2', 11]] as const) pad(made, 4, x, 10, { designator: 'R1', number, shape: 1, points: rectangle(x, 10, 1, 1), size: 1, drill: 0, layers: 0 });
    expect(found(made, 'padNoCopper').map(({ args }) => [...args])).toEqual([['R1']]);
  });
});

describe('a pour keeps its clearance', () => {
  // Every kind of copper at every turn, off the grid, with a fresh fill round it: the round corners of the clearance are chords, and a chord
  // lies inside the arc. The check measures the true distance.
  for (const minWidth of [0.1, 0.2, 0.25, 0.4]) {
    it(`at a minimum width of ${minWidth} mm`, () => {
      const made = boardOf();
      const copper: PourObstacles = { pads: [], vias: [], tracks: [] };
      const turns = [0, 17, 30, 45, 90, 135];
      for (let i = 0; i < 36; i++) {
        const [x, y] = [4 + (i % 6) * 5 + i * 0.0137, 4 + Math.floor(i / 6) * 5 + i * 0.0071];
        const rotation = turns[i % turns.length];
        if (i % 4 === 0) {
          copper.vias.push({ net: 2, x, y, diameter: 0.8 });
          via(made, 2, x, y);
        } else if (i % 4 === 1) {
          copper.tracks.push({ net: 2, a: [x, y], b: [x + 1.7, y + 0.9], width: 0.25 });
          track(made, 0, 2, [x, y], [x + 1.7, y + 0.9]);
        } else if (i % 4 === 2) {
          copper.pads.push({ net: 2, x, y, shape: 'rect', w: 1.5, h: 0.6, rotation });
          const [c, s] = [Math.cos((rotation * Math.PI) / 180), Math.sin((rotation * Math.PI) / 180)];
          const points = [[-0.75, -0.3], [0.75, -0.3], [0.75, 0.3], [-0.75, 0.3]].flatMap(([px, py]) => [x + px * c - py * s, y + px * s + py * c]);
          pad(made, 2, x, y, { shape: 1, points, drill: 0, plated: true, layers: TOP });
        } else {
          copper.pads.push({ net: 2, x, y, shape: 'circle', w: 1.6, h: 1.6 });
          pad(made, 2, x, y, { size: 1.6, drill: 0, plated: true, layers: TOP });
        }
      }
      const edge: PourPoint[] = [[0, 0], [36, 0], [36, 36], [0, 36]];
      outline(made, edge.flat());
      const zone = { id: 'z', net: 1, layer: 'F', outline: edge, priority: 0, clearance: 0.2, minWidth, connection: 'thermal' as const, spokeWidth: 0.3, thermalGap: 0.3, removeIslands: false };
      const rules = new DrcRules();
      rules.netClasses.push(Object.assign(new DrcNetClass(), { id: 0, clearance: 0.2, trackWidth: 0.25, nets: [1, 2] }));
      const fill = fillZones({ zones: [zone], layers: { F: copper }, board: { outline: edge, edgeClearance: rules.copperToEdge } }).get('z')!;
      for (const points of holeFreePieces(fill)) made.board.zones.push(Object.assign(new BoardZoneFill(), { id: 900, net: 1, layer: 0, points }));
      const wrong = drc(made.board, rules).filter(({ code }) => code === 'clearance' || code === 'copperToEdge' || code === 'short');
      expect(wrong.map(({ code, args }) => `${code} ${args.join(' ')}`)).toEqual([]);
    });
  }
});
