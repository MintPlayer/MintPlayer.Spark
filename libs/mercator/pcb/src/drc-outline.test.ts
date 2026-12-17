import { describe, expect, it } from 'vitest';
import { Board, BoardCourtyard, BoardOutline, BoardPad, DrcRules, DrcSeverity, drc } from './index';
import { rectangle } from './bench';

// DRC's partOutsideOutline (docs/mercator_pcb_PRD.md D22, §5.8 J4): a part's courtyard, or its pads when it has none, in the board's material.

let nextId = 1;
const id = () => nextId++;

function yard(b: Board, part: number, designator: string, side: number, cx: number, cy: number, w: number, h: number) {
  const c = new BoardCourtyard();
  Object.assign(c, { id: id(), part, designator, side, points: rectangle(cx, cy, w, h) });
  b.courtyards.push(c);
}

function pad(b: Board, part: number, designator: string, x: number, y: number, size = 1) {
  const p = new BoardPad();
  Object.assign(p, { id: id(), part, designator, number: '1', net: 0, x, y, shape: 0, size, layers: 1, drill: 0, plated: true });
  b.pads.push(p);
}

function outline(b: Board, points: number[]) {
  const o = new BoardOutline();
  Object.assign(o, { id: id(), points });
  b.outlines.push(o);
}

const edge = (b: Board) => outline(b, [0, 0, 40, 0, 40, 30, 0, 30]);
const only = (b: Board) => drc(b, new DrcRules()).filter((x) => x.code === 'partOutsideOutline');
const names = (b: Board) => only(b).map((x) => [...x.args][0]).sort();

describe('partOutsideOutline', () => {
  it('flags a part whose courtyard leaves the outline, as an error with no layer', () => {
    const b = new Board();
    edge(b);
    yard(b, 1, 'U1', 0, 20, 15, 6, 6);
    yard(b, 2, 'J1', 0, 38, 15, 6, 6);
    yard(b, 3, 'U3', 1, 20, 30, 4, 4);
    expect(names(b)).toEqual(['J1', 'U3']);
    const m = only(b)[0];
    expect(m.severity).toBe(DrcSeverity.Error);
    expect(m.layer).toBe(-1);
    expect(m.items.length).toBe(1);
  });

  it('reports a part once, even with a courtyard on each side', () => {
    const b = new Board();
    edge(b);
    yard(b, 1, 'J1', 0, 40, 15, 6, 6);
    yard(b, 1, 'J1', 1, 40, 15, 6, 6);
    expect(only(b)).toHaveLength(1);
  });

  it('passes a courtyard inside the outline, and one flush with its edge', () => {
    const b = new Board();
    edge(b);
    yard(b, 1, 'U1', 0, 20, 15, 6, 6);
    yard(b, 2, 'U2', 0, 3, 3, 6, 6);
    expect(only(b)).toHaveLength(0);
  });

  it('flags a courtyard that spans a notch in the outline though its corners are inside', () => {
    const b = new Board();
    outline(b, [0, 0, 40, 0, 40, 30, 22, 30, 22, 10, 18, 10, 18, 30, 0, 30]);
    yard(b, 1, 'U1', 0, 20, 20, 10, 4);
    expect(only(b)).toHaveLength(1);
  });

  it('flags a part inside a cut-out', () => {
    const b = new Board();
    edge(b);
    outline(b, rectangle(20, 15, 10, 10));
    yard(b, 1, 'U1', 0, 20, 15, 4, 4);
    yard(b, 2, 'U2', 0, 5, 5, 4, 4);
    expect(names(b)).toEqual(['U1']);
  });

  it('reads the pads of a part with no courtyard, and ignores a board without an outline', () => {
    const b = new Board();
    pad(b, 7, 'C7', 20, 15);
    pad(b, 8, 'C8', 39.8, 15);
    expect(only(b)).toHaveLength(0);
    edge(b);
    expect(names(b)).toEqual(['C8']);
  });

  it('keeps to the courtyard when a part has one, whatever its pads do', () => {
    const b = new Board();
    edge(b);
    yard(b, 1, 'U1', 0, 20, 15, 6, 6);
    pad(b, 1, 'U1', 41, 15);
    expect(only(b)).toHaveLength(0);
  });
});
