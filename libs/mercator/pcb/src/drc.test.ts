import { describe, expect, it } from 'vitest';
import { Board, BoardCourtyard, BoardNet, BoardOutline, BoardPad, BoardSilk, BoardTrack, BoardVia, BoardZoneFill, DrcNetClass, DrcRules, DrcSeverity, drc } from './index';
import { rectangle } from './bench';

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
    expect([...s.args].sort()).toEqual(['1', '2']);
    expect(s.x).toBeCloseTo(20, 3);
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

  it('flags an annular ring under the minimum, plated holes only', () => {
    const b = new Board();
    via(b, 1, 10, 10, 0.5, 0.3);
    via(b, 2, 20, 10, 0.8, 0.4);
    pad(b, 3, 30, 10, 0.6, { drill: 0.4 });
    pad(b, 0, 40, 10, 0.6, { drill: 0.4, plated: false });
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
