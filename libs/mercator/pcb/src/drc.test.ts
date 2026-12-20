import { describe, expect, it } from 'vitest';
import { Board, BoardCourtyard, BoardNet, BoardOutline, BoardPad, BoardSilk, BoardTrack, BoardVia, BoardZoneFill, DrcNetClass, DrcRules, DrcSeverity, drc, noNetName } from './index';
import { rectangle } from './bench';
import { DrcLengthGroup, DrcPair } from './generated/drc';

// The design rule check of a board (docs/mercator_pcb_PRD.md §5.6 B7, D13).

let nextId = 1;
const id = () => nextId++;

function track(b: Board, layer: number, net: number, x0: number, y0: number, x1: number, y1: number, width = 0.25): number {
  const t = new BoardTrack();
  Object.assign(t, { id: id(), layer, net, x0, y0, x1, y1, width });
  b.tracks.push(t);
  return t.id;
}

function via(b: Board, net: number, x: number, y: number, diameter = 0.8, drill = 0.4, fromLayer = 0, toLayer = 1): number {
  const v = new BoardVia();
  Object.assign(v, { id: id(), net, x, y, diameter, drill, fromLayer, toLayer });
  b.vias.push(v);
  return v.id;
}

function pad(b: Board, net: number, x: number, y: number, size = 1.0, extra: Partial<BoardPad> = {}): number {
  const p = new BoardPad();
  Object.assign(p, { id: id(), part: 1, designator: 'R1', number: '1', net, x, y, shape: 0, size, layers: 1, drill: 0, plated: true }, extra);
  b.pads.push(p);
  return p.id;
}

function silk(b: Board, side: number, x0: number, y0: number, x1: number, y1: number, width = 0.2): number {
  const s = new BoardSilk();
  Object.assign(s, { id: id(), side, x0, y0, x1, y1, width });
  b.silk.push(s);
  return s.id;
}

function yard(b: Board, part: number, designator: string, side: number, cx: number, cy: number, w: number, h: number) {
  const c = new BoardCourtyard();
  Object.assign(c, { id: id(), part, designator, side, points: rectangle(cx, cy, w, h) });
  b.courtyards.push(c);
}

function outline(b: Board, w: number, h: number) {
  const o = new BoardOutline();
  Object.assign(o, { id: id(), points: [0, 0, w, 0, w, h, 0, h] });
  b.outlines.push(o);
}

const rules = () => new DrcRules();
const codes = (b: Board, r = rules()) => drc(b, r).map((m) => m.code);

describe('clearance', () => {
  it('flags two nets closer than the minimum, with the layer and both ids', () => {
    const b = new Board();
    const a = track(b, 0, 1, 10, 10, 20, 10);
    const c = track(b, 0, 2, 10, 10.35, 20, 10.35);
    const m = drc(b, rules());
    expect(m.map((x) => x.code)).toEqual(['clearance']);
    expect(m[0].severity).toBe(DrcSeverity.Error);
    expect(m[0].layer).toBe(0);
    expect([...m[0].items]).toEqual([a, c]);
    expect(m[0].args[2]).toBe('0.1');
    expect(m[0].y).toBeCloseTo(10.175, 3);
  });

  it('passes a gap at the minimum, the same net, and other layers', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 10, 10.45, 20, 10.45);
    track(b, 0, 1, 10, 10.3, 20, 10.3);
    track(b, 1, 3, 10, 10.1, 20, 10.1);
    expect(codes(b)).not.toContain('clearance');
  });

  it('uses the larger of the two nets classes', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 10, 10.45, 20, 10.45);
    const r = rules();
    const cls = new DrcNetClass();
    cls.id = 1;
    cls.clearance = 0.3;
    cls.nets.push(2);
    r.netClasses.push(cls);
    expect(codes(b, r)).toEqual(['clearance']);
  });

  it('sees a pad, a via and a pour', () => {
    const b = new Board();
    pad(b, 1, 0, 0, 1.0);
    via(b, 2, 0.85, 0, 0.6, 0.3);
    const z = new BoardZoneFill();
    Object.assign(z, { id: id(), net: 3, layer: 0, points: rectangle(50, 50, 10, 10) });
    b.zones.push(z);
    track(b, 0, 4, 55.2, 40, 55.2, 60);
    expect(codes(b).filter((c) => c === 'clearance')).toHaveLength(2);
  });

  it('calls items that touch a short, not a clearance', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 20, 10, 20, 20);
    const m = drc(b, rules());
    expect(m.map((x) => x.code)).toContain('short');
    expect(m.map((x) => x.code)).not.toContain('clearance');
    const s = m.find((x) => x.code === 'short')!;
    // Nets that neither the design nor a pad names: their ids, marked as ids (followups PRD D4).
    expect([...s.args].sort()).toEqual(['#1', '#2']);
    expect(s.x).toBeCloseTo(20, 3);
  });

  it('names a net without a name after its first pad, R2 before R10, and copper on no net in the page\'s words (D4, #880)', () => {
    const b = new Board();
    const net = new BoardNet();
    net.id = 5;
    b.nets.push(net);
    pad(b, 5, 100, 100, 1.0, { designator: 'R10', number: '1' });
    pad(b, 5, 110, 100, 1.0, { designator: 'R2', number: '2' });
    track(b, 0, 5, 10, 10, 20, 10);
    track(b, 0, 0, 10, 10.35, 20, 10.35);
    const clearance = drc(b, rules()).find((m) => m.code === 'clearance')!;
    expect([...clearance.args].slice(0, 2)).toEqual(['Net-(R2-2)', noNetName()]);
  });

  it('names nets when the board does', () => {
    const b = new Board();
    for (const [n, name] of [[1, 'GND'], [2, 'VCC']] as [number, string][]) {
      const net = new BoardNet();
      net.id = n;
      net.name = name;
      b.nets.push(net);
    }
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 10, 10.35, 20, 10.35);
    expect([...drc(b, rules())[0].args].slice(0, 2)).toEqual(['GND', 'VCC']);
  });
});

describe('widths and holes', () => {
  it('flags a track under the minimum width, and a net class minimum', () => {
    const b = new Board();
    track(b, 0, 1, 0, 0, 10, 0, 0.1);
    track(b, 0, 2, 0, 5, 10, 5, 0.2);
    expect(codes(b)).toEqual(['trackWidth']);
    const r = rules();
    const cls = new DrcNetClass();
    cls.trackWidth = 0.3;
    cls.nets.push(2);
    r.netClasses.push(cls);
    expect(codes(b, r)).toEqual(['trackWidth', 'trackWidth']);
  });

  it('flags a drill under the minimum, on a via and a pad', () => {
    const b = new Board();
    via(b, 1, 10, 10, 0.8, 0.2);
    pad(b, 2, 30, 10, 1.2, { drill: 0.25 });
    via(b, 3, 50, 10, 0.8, 0.3);
    expect(codes(b).filter((c) => c === 'drill')).toHaveLength(2);
  });

  it('flags an annular ring under the minimum, where there is copper', () => {
    const b = new Board();
    via(b, 1, 10, 10, 0.5, 0.3);
    via(b, 2, 20, 10, 0.8, 0.4);
    pad(b, 3, 30, 10, 0.6, { drill: 0.4 });
    pad(b, 0, 40, 10, 0.6, { drill: 0.4, plated: false, layers: 0 });
    const p = new BoardPad();
    Object.assign(p, { id: id(), net: 4, x: 50, y: 10, shape: 1, points: rectangle(50, 10, 0.7, 2), layers: 3, drill: 0.5, plated: true });
    b.pads.push(p);
    const m = drc(b, rules()).filter((x) => x.code === 'annularRing');
    expect(m).toHaveLength(3);
    expect(m[0].args[0]).toBe('0.1');
  });

  it('flags two holes closer than the minimum, edge to edge', () => {
    const b = new Board();
    via(b, 1, 10, 10, 1.2, 0.4);
    via(b, 1, 10.7, 10, 1.2, 0.4);
    via(b, 1, 20, 10, 0.8, 0.4);
    via(b, 1, 21, 10, 0.8, 0.4);
    const m = drc(b, rules()).filter((x) => x.code === 'holeToHole');
    expect(m).toHaveLength(1);
    expect(m[0].args[0]).toBe('0.3');
    expect(m[0].x).toBeCloseTo(10.35, 3);
  });
});

describe('the board edge', () => {
  it('flags copper close to the outline, and not copper well inside it', () => {
    const b = new Board();
    outline(b, 40, 30);
    const near = track(b, 0, 1, 10, 0.2, 20, 0.2);
    track(b, 0, 2, 10, 15, 20, 15);
    pad(b, 3, 20, 29.9, 1.0);
    const m = drc(b, rules()).filter((x) => x.code === 'copperToEdge');
    expect(m).toHaveLength(2);
    expect(m.some((x) => x.items[0] === near)).toBe(true);
  });

  it('has no edge check without an outline', () => {
    const b = new Board();
    track(b, 0, 1, 10, 0.2, 20, 0.2);
    expect(codes(b)).toEqual([]);
  });
});

describe('silk and courtyards', () => {
  it('flags silk over a pad of its own side, and not on the other side', () => {
    const b = new Board();
    const padId = pad(b, 1, 10, 10, 1.0, { designator: 'C3', number: '2' });
    pad(b, 2, 30, 10, 1.0, { designator: 'C4', number: '1' });
    silk(b, 0, 9, 10, 11, 10);
    silk(b, 1, 29, 10, 31, 10);
    silk(b, 0, 20, 5, 22, 5);
    const m = drc(b, rules()).filter((x) => x.code === 'silkOverPad');
    expect(m).toHaveLength(1);
    expect(m[0].items[1]).toBe(padId);
    expect(m[0].args[0]).toBe('C3-2');
    expect(m[0].severity).toBe(DrcSeverity.Warning);
  });

  it('sees silk over a through-hole pad from the bottom too', () => {
    const b = new Board();
    pad(b, 1, 10, 10, 1.6, { layers: 3, drill: 0.8 });
    silk(b, 1, 9, 10, 11, 10);
    expect(codes(b)).toEqual(['silkOverPad']);
  });

  it('flags silk under the minimum width', () => {
    const b = new Board();
    silk(b, 0, 0, 0, 5, 0, 0.1);
    silk(b, 0, 0, 5, 5, 5, 0.2);
    expect(codes(b)).toEqual(['silkWidth']);
  });

  it('flags overlapping courtyards of two parts on one side', () => {
    const b = new Board();
    yard(b, 1, 'U1', 0, 10, 10, 6, 6);
    yard(b, 2, 'U2', 0, 14, 10, 6, 6);
    yard(b, 3, 'U3', 1, 14, 10, 6, 6);
    yard(b, 4, 'U4', 0, 30, 10, 6, 6);
    yard(b, 5, 'U5', 0, 10, 10, 1, 1);
    const m = drc(b, rules()).filter((x) => x.code === 'courtyardOverlap');
    expect(m).toHaveLength(2);
    expect(m.map((x) => [...x.args].join('/')).sort()).toEqual(['U1/U2', 'U1/U5']);
  });
});

describe('connectivity', () => {
  it('draws a missing link of a net in two pieces, at its midpoint, and none once it is routed', () => {
    const b = new Board();
    const a = pad(b, 1, 10, 10);
    const c = pad(b, 1, 20, 10);
    const m = drc(b, rules());
    expect(m.map((x) => x.code)).toEqual(['unroutedNet']);
    expect(m[0].x).toBeCloseTo(15, 3);
    expect(m[0].y).toBeCloseTo(10, 3);
    expect([...m[0].items].sort()).toEqual([a, c].sort());
    track(b, 0, 1, 10, 10, 20, 10);
    expect(codes(b)).toEqual([]);
  });

  it('draws one link per missing join', () => {
    const b = new Board();
    pad(b, 1, 10, 10);
    pad(b, 1, 20, 10);
    pad(b, 1, 30, 10);
    expect(codes(b)).toEqual(['unroutedNet', 'unroutedNet']);
  });

  it('flags a via that touches one layer, or none, and not one that joins two', () => {
    const b = new Board();
    const lone = via(b, 1, 10, 10);
    const half = via(b, 2, 20, 10);
    track(b, 0, 2, 20, 10, 30, 10);
    const ok = via(b, 3, 40, 10);
    track(b, 0, 3, 40, 10, 50, 10);
    track(b, 1, 3, 40, 10, 40, 20);
    const m = drc(b, rules()).filter((x) => x.code === 'danglingVia');
    expect(m.map((x) => x.items[0]).sort()).toEqual([lone, half].sort());
    expect(m.map((x) => x.items[0])).not.toContain(ok);
  });

  it('counts a through-hole pad as copper on both layers for a via', () => {
    const b = new Board();
    via(b, 1, 10, 10, 0.8, 0.4);
    pad(b, 1, 10, 10, 1.6, { layers: 3, drill: 0.8 });
    expect(codes(b)).not.toContain('danglingVia');
  });

  it('names two nets that a pour joins', () => {
    const b = new Board();
    pad(b, 1, 10, 10);
    pad(b, 2, 12, 10);
    const z = new BoardZoneFill();
    Object.assign(z, { id: id(), net: 0, layer: 0, points: rectangle(11, 10, 6, 3) });
    b.zones.push(z);
    expect(codes(b)).toContain('short');
  });
});

describe('the result', () => {
  it('is a clean board for no findings, deterministic, and sorted errors first, top to bottom', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 10, 10.35, 20, 10.35);
    silk(b, 0, 0, 0, 5, 0, 0.1);
    track(b, 0, 3, 0, 40, 10, 40, 0.1);
    const first = drc(b, rules());
    const second = drc(b, rules());
    expect(first.map((m) => [m.code, m.x, m.y])).toEqual(second.map((m) => [m.code, m.x, m.y]));
    expect(first.map((m) => m.code)).toEqual(['trackWidth', 'clearance', 'silkWidth']);
    expect(drc(new Board(), rules())).toEqual([]);
  });

  it('checks a 5,000 item board quickly', () => {
    const b = new Board();
    // 40 rows of nets, 100 one-millimetre-wide segments of track each, a via every 4th segment's start on the same net, and pads at the ends.
    for (let r = 0; r < 40; r++) {
      const net = r + 1;
      const y = r * 2;
      pad(b, net, -1, y, 1.0);
      for (let s = 0; s < 100; s++) {
        track(b, r % 2, net, s, y, s + 1, y, 0.25);
        if (s % 4 === 0) {
          via(b, net, s, y, 0.6, 0.3, 0, 1);
          track(b, (r + 1) % 2, net, s, y, s + 0.5, y, 0.25);
        }
      }
      pad(b, net, 101, y, 1.0);
      track(b, r % 2, net, 100, y, 101, y, 0.25);
    }
    expect(b.tracks.length + b.vias.length + b.pads.length).toBeGreaterThan(4000);
    const t0 = performance.now();
    const m = drc(b, rules());
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
    expect(m.map((x) => x.code).filter((c) => c === 'clearance' || c === 'short')).toEqual([]);
  });
});

describe('via spans (P6)', () => {
  const fourLayers = () => {
    const b = new Board();
    b.copperLayers = 4;
    return b;
  };
  const spanOf = (b: Board, r = rules()) => drc(b, r).filter((m) => m.code === 'viaSpan');

  it('accepts a through via, and flags blind and buried ones until the rules allow them', () => {
    const b = fourLayers();
    via(b, 1, 10, 10, 0.8, 0.4, 0, 3);
    const blind = via(b, 2, 20, 10, 0.8, 0.4, 0, 1);
    const blindBottom = via(b, 3, 30, 10, 0.8, 0.4, 2, 3);
    const buried = via(b, 4, 40, 10, 0.8, 0.4, 1, 2);
    const m = spanOf(b);
    expect(m.map((x) => [x.items[0], x.args[0], x.args[1]])).toEqual(
      expect.arrayContaining([
        [blind, 'blind', 'notAllowed'],
        [blindBottom, 'blind', 'notAllowed'],
        [buried, 'buried', 'notAllowed'],
      ]),
    );
    expect(m).toHaveLength(3);
    const r = rules();
    r.allowBlindBuried = true;
    expect(spanOf(b, r)).toEqual([]);
  });

  it('flags a span outside the board, or backwards', () => {
    const b = fourLayers();
    via(b, 1, 10, 10, 0.8, 0.4, 0, 4);
    via(b, 2, 20, 10, 0.8, 0.4, 2, 1);
    const r = rules();
    r.allowBlindBuried = true;
    expect(spanOf(b, r).map((x) => x.args[0] + '/' + x.args[1])).toEqual(['invalid/range', 'invalid/range']);
  });

  it('allows a micro via only when enabled, and only up to the maximum span', () => {
    const b = fourLayers();
    const m = (net: number, x: number, from: number, to: number) => {
      const id1 = via(b, net, x, 10, 0.3, 0.1, from, to);
      b.vias[b.vias.length - 1].micro = true;
      return id1;
    };
    const short = m(1, 10, 0, 1);
    const long = m(2, 20, 0, 2);
    expect(spanOf(b).map((x) => x.args[1])).toEqual(['notAllowed', 'notAllowed']);
    const r = rules();
    r.allowMicro = true;
    const found = spanOf(b, r);
    expect(found.map((x) => [x.items[0], x.args[0], x.args[1]])).toEqual([[long, 'micro', 'tooLong']]);
    expect(found.map((x) => x.items[0])).not.toContain(short);
    r.microMaxSpan = 2;
    expect(spanOf(b, r)).toEqual([]);
  });

  it('holds a micro via to its own drill and diameter minimums, and not to the plain ones', () => {
    const b = fourLayers();
    via(b, 1, 10, 10, 0.3, 0.1, 0, 1);
    via(b, 2, 20, 10, 0.2, 0.08, 0, 1);
    for (const v of b.vias) v.micro = true;
    const r = rules();
    r.allowMicro = true;
    const found = drc(b, r);
    expect(found.filter((x) => x.code === 'microVia')).toHaveLength(1);
    expect(found.filter((x) => x.code === 'microVia')[0].items[0]).toBe(b.vias[1].id);
    expect(found.map((x) => x.code)).not.toContain('drill');
    expect(found.map((x) => x.code)).not.toContain('annularRing');
  });
});

describe('differential pairs and length groups (P6)', () => {
  const pairOf = (positive: number, negative: number, gap = 0.2, maxSkew = 0.2) => {
    const p = new DrcPair();
    Object.assign(p, { positive, negative, gap, maxSkew });
    return p;
  };

  it('requires the pair gap between its two nets instead of the class clearance', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 10, 10.375, 20, 10.375); // edge to edge 0.125: under the 0.127 minimum
    expect(codes(b)).toEqual(['clearance']);
    b.pairs.push(pairOf(1, 2, 0.1));
    expect(codes(b)).toEqual([]);
  });

  it('flags a pair closer than its gap, and still holds it to the class clearance against other nets', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 20, 10);
    track(b, 0, 2, 10, 10.4, 20, 10.4); // 0.15
    track(b, 0, 3, 10, 10.75, 20, 10.75); // 0.1 from net 2
    b.pairs.push(pairOf(1, 2, 0.2));
    const m = drc(b, rules());
    expect(m.map((x) => x.code).sort()).toEqual(['clearance', 'pairGap']);
    const gap = m.find((x) => x.code === 'pairGap')!;
    expect(gap.args[2]).toBe('0.15');
    expect(gap.args[3]).toBe('0.2');
  });

  it('warns about a skew over the limit, counting a via by its height, and not within it', () => {
    const b = new Board();
    track(b, 0, 1, 0, 0, 10, 0);
    track(b, 0, 2, 0, 1, 10.1, 1);
    b.pairs.push(pairOf(1, 2, 0.2, 0.2));
    expect(codes(b)).toEqual([]);
    track(b, 0, 2, 20, 1, 20.5, 1); // 0.6 longer in total
    let m = drc(b, rules()).filter((x) => x.code === 'pairSkew');
    expect(m).toHaveLength(1);
    expect(m[0].severity).toBe(DrcSeverity.Warning);
    expect([...m[0].args].slice(2)).toEqual(['10', '10.6', '0.2']);
    const v = via(b, 1, 50, 50);
    b.vias[b.vias.length - 1].height = 0.6;
    expect(v).toBeGreaterThan(0);
    m = drc(b, rules()).filter((x) => x.code === 'pairSkew');
    expect(m).toEqual([]);
  });

  it('warns for each net of a length group off its target or, with none, off the longest', () => {
    const b = new Board();
    track(b, 0, 1, 0, 0, 10, 0);
    track(b, 0, 2, 0, 3, 9, 3);
    track(b, 0, 3, 0, 6, 9.8, 6);
    const g = new DrcLengthGroup();
    g.nets.push(1, 2, 3);
    g.tolerance = 0.5;
    b.lengthGroups.push(g);
    let m = drc(b, rules()).filter((x) => x.code === 'lengthOutOfRange');
    expect(m.map((x) => [x.items[0], ...x.args.slice(1)])).toEqual([[2, '9', '10', '0.5']]);
    g.target = 9.9;
    m = drc(b, rules()).filter((x) => x.code === 'lengthOutOfRange');
    expect(m.map((x) => x.items[0]).sort()).toEqual([2]);
    g.tolerance = 2;
    expect(codes(b)).toEqual([]);
  });
});

describe('teardrops (P6)', () => {
  const drop = (b: Board, net: number, points: number[], layer = 0) => {
    const z = new BoardZoneFill();
    Object.assign(z, { id: id(), net, layer, points, teardrop: true });
    b.zones.push(z);
    return z.id;
  };

  it('does not clear a teardrop against its own net, and warns when no track of its net touches it', () => {
    const b = new Board();
    pad(b, 1, 10, 10, 1.0);
    track(b, 0, 1, 10, 10, 15, 10);
    drop(b, 1, [10.3, 9.5, 11, 9.9, 11, 10.1, 10.3, 10.5]);
    expect(codes(b)).toEqual([]);
    const lone = new Board();
    pad(lone, 1, 10, 10, 1.0);
    track(lone, 1, 1, 10, 10, 15, 10); // on the other layer
    const dropId = drop(lone, 1, [10.3, 9.5, 11, 9.9, 11, 10.1, 10.3, 10.5]);
    const m = drc(lone, rules()).filter((x) => x.code === 'teardropDetached');
    expect(m).toHaveLength(1);
    expect(m[0].items[0]).toBe(dropId);
    expect(m[0].severity).toBe(DrcSeverity.Warning);
  });

  it('still keeps a teardrop clear of another net', () => {
    const b = new Board();
    track(b, 0, 1, 10, 10, 15, 10);
    drop(b, 1, [10.3, 9.5, 11, 9.9, 11, 10.1, 10.3, 10.5]);
    track(b, 0, 2, 10.3, 10.65, 15, 10.65);
    expect(codes(b)).toEqual(['clearance']);
  });
});
