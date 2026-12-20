// The board as the fab files take it (docs/mercator_pcb_PRD.md §5.7 F1–F3, D15): plain items the app's worker reads from the board,
// which fab.ts writes as Gerber X2, Excellon, the job file and the CSVs, and board-document.ts as a CAD drawing.
//
// - Coordinates are in mm, on the board as seen from the top, y up.
// - A copper layer is its place from the top (0 the top, copperCount - 1 the bottom); a set of copper layers is a bit mask (bit k: layer k).
// - A side is 0 for the top and 1 for the bottom. A part on the bottom has its items on the bottom's layers already: the reader swapped them.
// - A polygon is x, y pairs, closed implicitly, counter-clockwise or not; a region never has a hole (the reader cut it into pieces).

import type { Stackup } from './generated/stackup';

/** A pad's copper: a circle, a rectangle, a rectangle with semicircular ends, or any polygon. */
export type FabPadShape = 'circle' | 'rect' | 'oval' | 'polygon';

export interface FabPad {
  /** Its part's designator and its own number ("R1", "2"); a loose hole has neither. */
  readonly designator: string;
  readonly number: string;
  /** Its net's name; empty for none. */
  readonly net: string;
  readonly x: number;
  readonly y: number;
  readonly shape: FabPadShape;
  /** The size before the rotation: a circle's diameter is `w`. */
  readonly w: number;
  readonly h: number;
  /** Counter-clockwise, in degrees. */
  readonly rotation: number;
  /** The copper's outline, absolute, for 'polygon' (and given for a rotated rectangle or oval too). */
  readonly polygon: readonly number[];
  /** The copper layers it is on (0 for a hole without copper). */
  readonly layers: number;
  /** The hole's diameter; 0 for a surface pad. */
  readonly drill: number;
  readonly plated: boolean;
  /** How far the solder mask's opening reaches past the copper (0: as large as the copper); null: no opening (a covered pad). */
  readonly maskExpansion: number | null;
  /** How far the paste reaches past the copper (negative shrinks it); null: no paste (a through-hole pad, a fiducial without it). */
  readonly pasteExpansion: number | null;
}

export interface FabTrack {
  readonly net: string;
  readonly layer: number;
  readonly width: number;
  /** x, y pairs: the centreline, round ends and round joins. */
  readonly points: readonly number[];
}

export interface FabVia {
  readonly net: string;
  readonly x: number;
  readonly y: number;
  readonly diameter: number;
  readonly drill: number;
  /**
   * The copper layers it joins, from and to inclusive: its span. A through via is 0 to copperCount - 1; any other is blind (one end on
   * an outer layer; a micro via is a blind span of one layer pair) or buried, and has a drill file of its own.
   */
  readonly from: number;
  readonly to: number;
  /** Covered by the solder mask on both sides (the default), or opened like a pad. */
  readonly tented: boolean;
}

/** A piece of a pour's fill on one copper layer: a solid polygon without holes. */
export interface FabRegion {
  readonly net: string;
  readonly layer: number;
  readonly points: readonly number[];
}

/** What a layer of graphics holds: the silkscreen, the fab drawing (assembly), or a courtyard. */
export type FabGraphicsLayer = 'silk' | 'fab' | 'courtyard';

/** A stroke of a graphics layer, with round ends: a text's strokes, a footprint's lines, arcs flattened. */
export interface FabStroke {
  readonly layer: FabGraphicsLayer;
  readonly side: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly width: number;
}

/** A filled area of a graphics layer (a filled logo, a filled text glyph): a solid polygon without holes. */
export interface FabFill {
  readonly layer: FabGraphicsLayer;
  readonly side: number;
  readonly points: readonly number[];
}

/** A placed part, for the BOM and the pick-and-place file. */
export interface FabPart {
  readonly designator: string;
  /** Its component's name and its value ("Resistor", "10k"). */
  readonly component: string;
  readonly value: string;
  /** Its footprint's name ("R_0603_1608Metric"). */
  readonly footprint: string;
  /** The footprint's origin on the board, and its rotation, counter-clockwise in degrees, as seen from the top. */
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly side: number;
  /** Its parameters by name, its component's and the value's included ("LCSC #", "MPN", "Tolerance"). */
  readonly parameters: Readonly<Record<string, string>>;
  /** Left out of the assembly ("do not populate"): in neither the BOM nor the CPL. */
  readonly dnp: boolean;
  /** Only holes, for wires: there is nothing to buy or to place (multi-board PRD D15). */
  readonly bare?: boolean;
  /** For Gerber X3 and IPC-2581, all optional: how it is mounted (read from its pads when absent), its height in mm, and its body's outline (absolute polygon; the box of its pads when absent). */
  readonly mount?: 'TH' | 'SMD' | 'Other';
  readonly height?: number;
  readonly outline?: readonly number[];
}

export interface FabBoard {
  /** The design's name: the files' stem and the job's project. */
  readonly name: string;
  readonly copperCount: number;
  /** Where a board with one copper layer has it: on the bottom, or else on the top. */
  readonly copperBottom?: boolean;
  /** In mm; and the copper's weight in oz per square foot, outer and inner. */
  readonly thickness: number;
  readonly outerCopperOz: number;
  readonly innerCopperOz: number;
  /** The surface finish's key: haslLeadFree, hasl, enig, osp, immersionSilver, immersionTin. */
  readonly finish: string;
  /** The board's smallest clearance and track width (its rules), for the job file's design rules. */
  readonly clearance: number;
  readonly trackWidth: number;
  /** The board's edge first, then its cut-outs, each a closed polygon. */
  readonly outlines: readonly (readonly number[])[];
  /** V-cuts across a panel (docs/mercator_multi_board_PRD.md D34), as x0, y0, x1, y1. */
  readonly vcuts?: readonly (readonly [number, number, number, number])[];
  readonly pads: readonly FabPad[];
  readonly tracks: readonly FabTrack[];
  readonly vias: readonly FabVia[];
  readonly regions: readonly FabRegion[];
  readonly strokes: readonly FabStroke[];
  readonly fills: readonly FabFill[];
  readonly parts: readonly FabPart[];
}

/** The copper layer on a side of the board (0 the top, 1 the bottom); -1 on the side of a one-layer board that has none. */
export const copperOnSide = ({ copperCount, copperBottom = false }: Pick<FabBoard, 'copperCount' | 'copperBottom'>, side: number): number =>
  copperCount <= 1 ? ((side === 1) === copperBottom ? 0 : -1) : side === 0 ? 0 : copperCount - 1;

/** The side a copper layer is on: 0 the top, 1 the bottom, null for an inner one. */
export const sideOfCopper = (board: Pick<FabBoard, 'copperCount' | 'copperBottom'>, layer: number): 0 | 1 | null =>
  layer === copperOnSide(board, 0) ? 0 : layer === copperOnSide(board, 1) ? 1 : null;

/** Whether a board has the copper layer that is `layer` on another board: an outer one by its side, an inner one by its place from the top. */
export function hasCopperOf(board: Pick<FabBoard, 'copperCount' | 'copperBottom'>, other: Pick<FabBoard, 'copperCount' | 'copperBottom'>, layer: number): boolean {
  const side = sideOfCopper(other, layer);
  return side === null ? layer < board.copperCount - 1 : copperOnSide(board, side) >= 0;
}

/** The fabs whose file names fab.ts knows (§5.7 F2), and plain X2 names for any other. */
export type FabHouse = 'jlcpcb' | 'pcbway' | 'eurocircuits' | 'aisler' | 'generic';
export const FAB_HOUSES: readonly FabHouse[] = ['jlcpcb', 'pcbway', 'eurocircuits', 'aisler', 'generic'];

/** Whose eye a bottom part's turn is for: somebody above the board, as the rest of the file, or somebody who turned it over. */
export type BottomParts = 'above' | 'below';

/** The fabs whose own viewer was looked at for it (docs/mercator_pcb_quality_PRD.md SP4); the makers' documents start with the same. */
export const FAB_BOTTOM_PARTS: Readonly<Partial<Record<FabHouse, BottomParts>>> = { jlcpcb: 'below' };

export interface FabOptions {
  readonly fab: FabHouse;
  /** The Gerber's `.CreationDate` and the job's: an ISO 8601 time, given by the caller so a test is stable. */
  readonly date: string;
  /** The writing program and its version, for `.GenerationSoftware`. */
  readonly software: string;
  readonly version: string;
  /** Which files: the Gerbers and drills always; the job file, the BOM and the CPL when asked. */
  readonly job: boolean;
  readonly bom: boolean;
  readonly cpl: boolean;
  /** More files, each off by default: the IPC-D-356A netlist for the electrical test, Gerber X3's component layers, and IPC-2581 revision C. */
  readonly ipcD356: boolean;
  readonly gerberX3: boolean;
  readonly ipc2581: boolean;
  /** Degrees added to a part's rotation in the CPL, by footprint name (a fab's reel orientation differs from the footprint's). */
  readonly rotationOffsets: Readonly<Record<string, number>>;
  /** How the CPL turns a part on the bottom (docs/mercator_pcb_quality_PRD.md Q-D25); as seen from above without a word. */
  readonly bottomParts?: BottomParts;
  /** The board's stack-up, for the job file's `MaterialStackup`; without it the job file has none. */
  readonly stackup?: Stackup;
}

/** A file of the set: its name in the zip, and its text. */
export interface FabFile {
  readonly name: string;
  readonly text: string;
}
