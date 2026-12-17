import { describe, expect, it } from 'vitest';
import { rectangle } from './bench';
import { Board, BoardCourtyard, BoardKeepOut, BoardPad, BoardTrack, BoardVia, BoardZoneFill, DrcRules, drc } from './generated/drc';

// The keep-out areas of the design rule check (docs/mercator_pcb_PRD.md §5.9 A6).

let nextId = 100;
const id = () => nextId++;

function keepOut(b: Board, over: Partial<BoardKeepOut> = {}): number {
  const k = new BoardKeepOut();
  Object.assign(k, { id: id(), points: rectangle(10, 10, 4, 4), layers: 1, noTracks: false, noVias: false, noPours: false, noParts: false }, over);
  b.keepOuts.push(k);
  return k.id;
}
function track(b: Board, layer: number, net: number, x0: number, y0: number, x1: number, y1: number, width = 0.25): number {
  const t = new BoardTrack();
  Object.assign(t, { id: id(), layer, net, x0, y0, x1, y1, width });
  b.tracks.push(t);
  return t.id;
}
function via(b: Board, net: number, x: number, y: number): number {
  const v = new BoardVia();
  Object.assign(v, { id: id(), net, x, y, diameter: 0.8, drill: 0.4, fromLayer: 0, toLayer: 1 });
  b.vias.push(v);
  return v.id;
}
function yard(b: Board, part: number, designator: string, side: number, cx: number, cy: number, w: number, h: number): number {
  const c = new BoardCourtyard();
  Object.assign(c, { id: id(), part, designator, side, points: rectangle(cx, cy, w, h) });
  b.courtyards.push(c);
  return c.id;
}
function pad(b: Board, part: number, designator: string, x: number, y: number, layers = 1): number {
  const p = new BoardPad();
  Object.assign(p, { id: id(), part, designator, number: '1', net: 0, x, y, shape: 0, size: 1, layers, drill: 0, plated: true });
  b.pads.push(p);
  return p.id;
}
const found = (b: Board, code: string) => drc(b, new DrcRules()).filter((m) => m.code === code);
const codes = (b: Board) => drc(b, new DrcRules()).map((m) => m.code);

describe('keep-outs', () => {
  it('flags a track that crosses or lies in a keep-out that forbids tracks, and not one outside, on another layer, or alongside', () => {
    const b = new Board();
    const k = keepOut(b, { noTracks: true });
    const across = track(b, 0, 1, 0, 10, 20, 10);
    track(b, 0, 2, 0, 20, 20, 20);
    track(b, 1, 3, 0, 10.5, 20, 10.5);
    track(b, 0, 4, 0, 7.8, 20, 7.8); // the area's edge is at y = 8, the track's copper ends at 7.925: outside
    const m = found(b, 'keepOutTrack');
    expect(m).toHaveLength(1);
    expect([...m[0].items]).toEqual([k, across]);
    expect(m[0].layer).toBe(0);
  });

  it('flags a track whose copper only overlaps the edge, and lets one that touches it pass', () => {
    const b = new Board();
    keepOut(b, { noTracks: true });
    const clipping = track(b, 0, 1, 0, 7.95, 20, 7.95); // its copper reaches 7.825..8.075: 75 um in
    track(b, 0, 2, 0, 7.875, 20, 7.875); // reaches 8.0 exactly
    expect(found(b, 'keepOutTrack').map((m) => m.items[1])).toEqual([clipping]);
  });

  it('flags a via, only when the area forbids vias', () => {
    const b = new Board();
    const k = keepOut(b, { noTracks: true });
    const v = via(b, 1, 10, 10);
    expect(found(b, 'keepOutVia')).toEqual([]);
    b.keepOuts[0].noVias = true;
    expect(found(b, 'keepOutVia').map((m) => [...m.items])).toEqual([[k, v]]);
  });

  it('covers the layers of its mask: a via spans the top and bottom layers', () => {
    const b = new Board();
    keepOut(b, { noVias: true, layers: 2 });
    via(b, 1, 10, 10);
    expect(found(b, 'keepOutVia')).toHaveLength(1);
    b.keepOuts[0].layers = 4;
    expect(found(b, 'keepOutVia')).toEqual([]);
  });

  it('flags a pour fill inside an area that forbids pours, and one that stops at its edge passes', () => {
    const b = new Board();
    const k = keepOut(b, { noPours: true });
    const z = new BoardZoneFill();
    Object.assign(z, { id: id(), net: 1, layer: 0, points: rectangle(10, 3, 30, 6) });
    b.zones.push(z);
    expect(found(b, 'keepOutPour').map((m) => [...m.items])).toEqual([]);
    z.points = rectangle(10, 10, 30, 30);
    expect(found(b, 'keepOutPour').map((m) => [...m.items])).toEqual([[k, z.id]]);
  });

  it('lets a pour fill that has the area cut out of it pass: its edge only touches', () => {
    const b = new Board();
    keepOut(b, { noPours: true });
    const z = new BoardZoneFill();
    // A C shape around the area (x 8..12, y 8..12), open on the right: it touches the area's edges.
    Object.assign(z, { id: id(), net: 1, layer: 0, points: [0, 0, 30, 0, 30, 8, 12, 8, 8, 8, 8, 12, 12, 12, 30, 12, 30, 20, 0, 20] });
    b.zones.push(z);
    expect(found(b, 'keepOutPour')).toEqual([]);
  });

  it('flags a part by its courtyard on the side the mask covers, once, and not the other side', () => {
    const b = new Board();
    const k = keepOut(b, { noParts: true, layers: 1 });
    const top = yard(b, 1, 'U1', 0, 10, 10, 3, 3);
    yard(b, 2, 'U2', 1, 10, 10, 3, 3);
    yard(b, 3, 'U3', 0, 30, 10, 3, 3);
    const m = found(b, 'keepOutPart');
    expect(m).toHaveLength(1);
    expect([...m[0].items]).toEqual([k, top]);
    expect(m[0].args[0]).toBe('U1');
    b.keepOuts[0].layers = 2; // now the bottom
    expect(found(b, 'keepOutPart').map((x) => x.args[0])).toEqual(['U2']);
  });

  it('judges a part with no courtyard by its pads, one marker for the part', () => {
    const b = new Board();
    keepOut(b, { noParts: true });
    pad(b, 5, 'J1', 9.5, 10);
    pad(b, 5, 'J1', 10.5, 10);
    pad(b, 6, 'J2', 30, 10);
    pad(b, 7, 'J3', 10, 10, 2); // bottom side pad
    const m = found(b, 'keepOutPart');
    expect(m.map((x) => x.args[0])).toEqual(['J1']);
  });

  it('has no finding for an area that forbids nothing, or without points', () => {
    const b = new Board();
    keepOut(b);
    keepOut(b, { points: [], noTracks: true });
    track(b, 0, 1, 0, 10, 20, 10);
    expect(codes(b)).toEqual([]);
  });
});
