import { ON_NO_BOARD, type PcbImplementation } from '@mintplayer/mercator-cad';
import type { Circuit } from '@mintplayer/mercator-pcb';
import { nearestOnTrack, onPad } from './pcb-route-world';

// The parts of a design over the boards of an implementation (docs/mercator_multi_board_PRD.md D3, D8, D44, D48): where each part is or is
// wanted, and what becomes of the copper when parts leave a board.

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/**
 * Where the parts are in an implementation. A part that stands on a board is there. Another has a choice of its own, or goes where its block
 * is (the parts a signal joins to it), or where its block's sheets say, when they all say the same.
 */
export class PartBoards {
  private readonly known = new Map<number, number | null>();
  private readonly own: ReadonlyMap<number, number>;

  constructor(
    private readonly implementation: PcbImplementation,
    private readonly circuit: Circuit,
    private readonly sheets: ReadonlyMap<number, ReadonlySet<string>>,
    /** The board each placed part stands on. */
    private readonly stands: ReadonlyMap<number, number>,
  ) {
    this.own = new Map(implementation.parts.filter(({ board }) => this.isKnown(board)).map(({ part, board }) => [part, board]));
  }

  private isKnown(board: number): boolean {
    return board === ON_NO_BOARD || this.implementation.boards.includes(board);
  }

  /** What a part says itself: where it stands, or its own choice. */
  private said(part: number): number | undefined {
    return this.stands.get(part) ?? this.own.get(part);
  }

  /** The board a part is on or goes to, `ON_NO_BOARD`, or null when nobody chose. */
  of(part: number): number | null {
    const known = this.known.get(part);
    if (known !== undefined) return known;
    const found = this.find(part);
    this.known.set(part, found);
    return found;
  }

  private find(part: number): number | null {
    const said = this.said(part);
    if (said !== undefined) return said;
    const host = this.circuit.follows.get(part);
    if (host !== undefined) return this.of(host);
    if (this.implementation.boards.length === 1) return this.implementation.boards[0];
    const block = this.circuit.blockOf(part).filter((other) => !this.circuit.follows.has(other));
    const chosen = new Set(block.flatMap((other) => this.said(other) ?? []));
    if (chosen.size > 0) return chosen.size === 1 ? [...chosen][0] : null;
    const sheets = new Set(block.flatMap((other) => [...(this.sheets.get(other) ?? [])]));
    const boards = new Set([...sheets].map((sheet) => this.implementation.sheets.find((choice) => sameName(choice.sheet, sheet))?.board ?? null));
    const [only] = boards;
    return boards.size === 1 && only !== null && this.isKnown(only) ? only : null;
  }
}

/** A board's copper as a division reads it. */
export interface DividedBoard {
  readonly pads: readonly { readonly handle: string; readonly net: number; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly round: boolean; readonly polygon: readonly number[]; readonly layers: number }[];
  readonly tracks: readonly { readonly handle: string; readonly net: number; readonly layer: number; readonly width: number; readonly points: readonly number[] }[];
  readonly vias: readonly { readonly handle: string; readonly net: number; readonly x: number; readonly y: number; readonly diameter: number; readonly from: number; readonly to: number }[];
  /** The pours, by their outline: a via that only reaches a pour holds on to it. */
  readonly zones: readonly { readonly net: number; readonly layer: number; readonly outline: readonly (readonly [number, number])[] }[];
}

/** What parts leave behind and take along. */
export interface DividedCopper {
  /** The tracks and vias between the parts that go, by handle: copied to their new board. */
  readonly along: ReadonlySet<string>;
  /** Those the board they leave loses: what only led to them. */
  readonly gone: ReadonlySet<string>;
  /** The vias that would have gone along, but join a layer that the new board does not have. */
  readonly missing: readonly string[];
}

const inside = (outline: readonly (readonly [number, number])[], x: number, y: number): boolean => {
  let odd = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [[ax, ay], [bx, by]] = [outline[i], outline[j]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
};

/** A place on a piece of copper where something else joins it. `spot` tells the two ends and the middle of a track apart. */
interface Contact {
  readonly spot: string;
  /** Another piece's handle, or an anchor's: a pad's footprint, or a pour, by its layer. */
  readonly piece?: string;
  readonly pad?: string;
  readonly pour?: number;
}

/**
 * The copper when the footprints `going` leave (D8). The tracks between them go along, the tracks to what stays are taken off, and the tracks
 * between what stays are left alone: what is left on each side is what still leads from one of its pads to another. A run that both sides need
 * is on both. `layers` says whether the new board has a copper layer. With `pours` the pours come along too, and so does what leads from those
 * footprints to a pour, and the vias that only join pours. A via in one of their own pads goes with them (docs/mercator_pcb_quality_PRD.md Q-D8).
 */
export function divideCopper(board: DividedBoard, going: ReadonlySet<string>, layers: (copper: number) => boolean, pours = false): DividedCopper {
  const contacts = new Map<string, Contact[]>();
  const note = (handle: string, contact: Contact): void => void contacts.set(handle, [...(contacts.get(handle) ?? []), contact]);
  const ends = ({ points }: DividedBoard['tracks'][number]): readonly (readonly [number, number])[] => [[points[0], points[1]], [points[points.length - 2], points[points.length - 1]]];
  const spans = (via: DividedBoard['vias'][number], layer: number): boolean => layer >= Math.min(via.from, via.to) && layer <= Math.max(via.from, via.to);
  const byNet = new Map<number, DividedBoard['tracks'][number][]>();
  for (const track of board.tracks) if (track.points.length >= 4) byNet.set(track.net, [...(byNet.get(track.net) ?? []), track]);

  for (const tracks of byNet.values()) {
    const [{ net }] = tracks;
    const pads = board.pads.filter((pad) => pad.net === net);
    const vias = board.vias.filter((via) => via.net === net);
    for (const track of tracks) {
      ends(track).forEach(([x, y], end) => {
        for (const pad of pads) if ((pad.layers & (1 << track.layer)) !== 0 && onPad(pad, x, y)) note(track.handle, { spot: `${end}`, pad: pad.handle });
        for (const other of tracks) {
          if (other === track || other.layer !== track.layer || nearestOnTrack(other.points, x, y).distance > other.width / 2 + 1e-6) continue;
          note(track.handle, { spot: `${end}`, piece: other.handle });
          const at = ends(other).findIndex(([ox, oy]) => Math.hypot(ox - x, oy - y) <= other.width / 2 + 1e-6);
          note(other.handle, { spot: at < 0 ? `${x.toFixed(4)},${y.toFixed(4)}` : `${at}`, piece: track.handle });
        }
      });
      for (const via of vias) {
        if (!spans(via, track.layer) || nearestOnTrack(track.points, via.x, via.y).distance > via.diameter / 2 + 1e-6) continue;
        const at = ends(track).findIndex(([x, y]) => Math.hypot(x - via.x, y - via.y) <= via.diameter / 2 + 1e-6);
        note(track.handle, { spot: at < 0 ? `v${via.handle}` : `${at}`, piece: via.handle });
        note(via.handle, { spot: track.handle, piece: track.handle });
      }
    }
  }
  for (const via of board.vias) {
    for (const pad of board.pads) if (pad.net === via.net && onPad(pad, via.x, via.y)) note(via.handle, { spot: `p${pad.handle}`, pad: pad.handle });
    for (const zone of board.zones) if (zone.net === via.net && spans(via, zone.layer) && inside(zone.outline, via.x, via.y)) note(via.handle, { spot: `z${zone.layer}`, pour: zone.layer });
  }

  const pieces = [...board.tracks.filter(({ points }) => points.length >= 4).map(({ handle }) => handle), ...board.vias.map(({ handle }) => handle)];
  /** The pieces that still lead somewhere when only these are there and only these pads hold them: the dead ends taken off until there are none. */
  const leading = (there: Iterable<string>, holds: (pad: string) => boolean, holdsPour: (layer: number) => boolean): Set<string> => {
    const left = new Set(there);
    for (let before = -1; before !== left.size; ) {
      before = left.size;
      for (const piece of [...left]) {
        const spots = new Set((contacts.get(piece) ?? []).filter(({ piece: other, pad, pour }) => (other !== undefined ? left.has(other) : pad !== undefined ? holds(pad) : holdsPour(pour!))).map(({ spot }) => spot));
        if (spots.size < 2) left.delete(piece);
      }
    }
    return left;
  };

  const layerOf = new Map(board.tracks.map(({ handle, layer }) => [handle, layer]));
  const viaOf = new Map(board.vias.map((via) => [via.handle, via]));
  const fits = (piece: string): boolean => {
    const via = viaOf.get(piece);
    return via === undefined ? layers(layerOf.get(piece)!) : layers(via.from) && layers(via.to);
  };
  const inTheirPads = (piece: string): boolean => (contacts.get(piece) ?? []).some(({ pad }) => pad !== undefined && going.has(pad));
  /** What goes along of these pieces. */
  const taken = (there: readonly string[]): Set<string> => {
    const along = leading(there, (pad) => going.has(pad), (layer) => pours && layers(layer));
    // A loop without a pad of theirs is nothing to take along. What only pours hold is part of them.
    const ofPours = (piece: string): boolean => pours && contacts.get(piece)!.every(({ piece: other, pour }) => pour !== undefined || (other !== undefined && along.has(other)));
    const reached = new Set<string>();
    const queue = [...along].filter((piece) => inTheirPads(piece) || ofPours(piece));
    for (const piece of queue) {
      if (reached.has(piece)) continue;
      reached.add(piece);
      for (const { piece: next } of contacts.get(piece) ?? []) if (next !== undefined && along.has(next)) queue.push(next);
    }
    for (const piece of there) if (viaOf.has(piece) && inTheirPads(piece)) reached.add(piece);
    return reached;
  };
  const along = taken(pieces.filter(fits));
  const missing = board.vias.every(({ handle }) => fits(handle)) ? [] : [...taken(pieces)].filter((piece) => viaOf.has(piece) && !fits(piece));
  const all = () => true;
  const before = leading(pieces, all, all);
  const after = leading(pieces, (pad) => !going.has(pad), all);
  const gone = new Set([...before].filter((piece) => !after.has(piece)));
  // A dead end on one of their pads led nowhere before, and has nothing to hold on to now.
  for (const piece of pieces) if (inTheirPads(piece) && !after.has(piece)) gone.add(piece);
  return { along, gone, missing };
}
