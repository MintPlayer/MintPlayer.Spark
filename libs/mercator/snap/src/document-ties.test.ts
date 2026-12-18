import { describe, expect, it } from 'vitest';
import { settleTie, shiftOf, TieFollower, type TieBox, type TieState } from './document-ties';
import type { Vec2 } from '@mintplayer/mercator-core';

// docs/mercator_command_ui_PRD.md D57, S8: a cut-out tied to a connector, in two drawings that each change only themselves. The two are played
// here as the app runs them: an enclosure that copies the board, and a design that reads the enclosure, each when the other was saved.

const IDENTITY = [1, 0, 0, 1] as const;
const CUTOUT: TieBox = [8, -4, 16, 4];
const add = ([x0, y0, x1, y1]: TieBox, [dx, dy]: Vec2): TieBox => [x0 + dx, y0 + dy, x1 + dx, y1 + dy];

/** The two drawings. Each move and each update counts as a save, at the next tick of one clock. */
class Pair {
  private clock = 0;
  private board = { at: [10, 0] as Vec2, saved: 0 };
  private case = { box: CUTOUT, saved: 0, tie: { anchor: [10, 0], box: CUTOUT } as TieState, copied: 0 };
  private follower = new TieFollower();
  updates = 0;

  moveConnector([dx, dy]: Vec2): void {
    this.board = { at: [this.board.at[0] + dx, this.board.at[1] + dy], saved: ++this.clock };
  }

  moveCutout(by: Vec2): void {
    this.case = { ...this.case, box: add(this.case.box, by), saved: ++this.clock };
  }

  /** The enclosure takes the board's copy, as it does when it opens and when the board was saved. */
  enclosureReads(): boolean {
    if (this.board.saved <= this.case.copied) return false;
    const settled = settleTie(this.case.tie, this.board.at, this.case.box, IDENTITY, this.board.saved > this.case.saved);
    const moved = settled?.move ?? null;
    this.case = {
      box: moved === null ? this.case.box : add(this.case.box, moved),
      tie: settled?.tie ?? this.case.tie,
      copied: this.board.saved,
      saved: ++this.clock,
    };
    this.updates++;
    return true;
  }

  /** The design reads the enclosure, as it does when it opens and when the enclosure was saved. */
  designReads(): boolean {
    const { tie, box } = this.case;
    const shift = shiftOf(tie.box!, box)!;
    const places = [{ designator: 'J1', from: tie.anchor, to: [tie.anchor[0] + shift[0], tie.anchor[1] + shift[1]] as Vec2 }];
    const [move] = this.follower.take(places, () => this.board.at);
    if (move === undefined) return false;
    this.board = { at: move.to, saved: ++this.clock };
    this.updates++;
    return true;
  }

  /** The design's page closed and opened again: what it followed is forgotten. */
  reopenDesign(): void {
    this.follower = new TieFollower();
  }

  /** Both open: each reads the other until nothing moves. */
  rest(): void {
    this.updates = 0;
    for (let round = 0; round < 10; round++) if (![this.designReads(), this.enclosureReads()].some((moved) => moved)) return;
    throw new Error('The two do not come to rest.');
  }

  /** Where the two stand, from where they began. */
  get places(): { connector: Vec2; cutout: Vec2 } {
    return { connector: [this.board.at[0] - 10, this.board.at[1]], cutout: [this.case.box[0] - CUTOUT[0], this.case.box[1] - CUTOUT[1]] };
  }
}

const both = (x: number, y: number) => ({ connector: [x, y], cutout: [x, y] });

describe('a cut-out tied to a connector (D57)', () => {
  it('goes along with the connector, and the two are at rest after one update', () => {
    const pair = new Pair();
    pair.moveConnector([5, 2]);
    pair.rest();
    expect(pair.places).toEqual(both(5, 2));
    expect(pair.updates).toBe(1);
  });

  it('takes the connector along, and the two are at rest after one update on each side', () => {
    const pair = new Pair();
    pair.moveCutout([5, 2]);
    pair.rest();
    expect(pair.places).toEqual(both(5, 2));
    expect(pair.updates).toBe(2);
  });

  it('follows each side in turn, while one is closed and when it opens again', () => {
    const pair = new Pair();
    // The enclosure is closed: it catches up when it opens.
    pair.moveConnector([3, 0]);
    pair.moveConnector([1, 0]);
    pair.enclosureReads();
    expect(pair.places).toEqual(both(4, 0));
    // The design is closed meanwhile, and follows when it opens; the enclosure is closed by then.
    pair.moveCutout([0, 6]);
    pair.reopenDesign();
    pair.designReads();
    expect(pair.places).toEqual(both(4, 6));
    pair.reopenDesign();
    expect(pair.designReads()).toBe(false);
    // The user moves the connector on from there, before the enclosure opens: the cut-out goes to the connector, and not twice as far.
    pair.moveConnector([1, 1]);
    pair.rest();
    expect(pair.places).toEqual(both(5, 7));
  });

  it('keeps the cut-out where it was put when it is moved on while the connector follows', () => {
    const pair = new Pair();
    pair.moveCutout([2, 0]);
    pair.designReads();
    pair.moveCutout([3, 0]);
    pair.rest();
    expect(pair.places).toEqual(both(5, 0));
  });

  it('lets the last move count when both were moved meanwhile', () => {
    const connectorLast = new Pair();
    connectorLast.moveCutout([0, 5]);
    connectorLast.moveConnector([3, 0]);
    connectorLast.rest();
    expect(connectorLast.places).toEqual(both(3, 0));

    const cutoutLast = new Pair();
    cutoutLast.moveConnector([3, 0]);
    cutoutLast.moveCutout([0, 5]);
    cutoutLast.rest();
    expect(cutoutLast.places).toEqual(both(0, 5));
  });

  it('takes the connector back when the cut-out goes back before the enclosure has the new copy', () => {
    const pair = new Pair();
    pair.moveCutout([4, 0]);
    pair.designReads();
    pair.moveCutout([-4, 0]);
    pair.rest();
    expect(pair.places).toEqual(both(0, 0));
  });
});

describe('settleTie', () => {
  it('moves the shape through the turn of the reference', () => {
    const quarter = [0, 1, -1, 0] as const;
    expect(settleTie({ anchor: [0, 0], box: CUTOUT }, [2, 0], CUTOUT, quarter, true)).toEqual({ move: [0, 2], tie: { anchor: [2, 0], box: add(CUTOUT, [0, 2]) } });
  });

  it('moves a shape that was given another size all the way, for that is no move of its own', () => {
    const wider: TieBox = [6, -4, 18, 4];
    expect(settleTie({ anchor: [0, 0], box: CUTOUT }, [2, 0], wider, IDENTITY, false)).toEqual({ move: [2, 0], tie: { anchor: [2, 0], box: add(wider, [2, 0]) } });
  });

  it('notes the box of a tie made before it was kept, and is null when nothing moved', () => {
    expect(settleTie({ anchor: [1, 1], box: null }, [1, 1], CUTOUT, IDENTITY, true)).toEqual({ move: null, tie: { anchor: [1, 1], box: CUTOUT } });
    expect(settleTie({ anchor: [1, 1], box: CUTOUT }, [1, 1], CUTOUT, IDENTITY, true)).toBeNull();
  });
});
