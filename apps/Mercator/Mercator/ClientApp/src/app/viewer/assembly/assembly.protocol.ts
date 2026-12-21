import type { CadRecords, CaseModel, EnclosureCase } from '@mintplayer/mercator-cad';
import type { Box2, CableEnd, CaseProblem, Opening } from '@mintplayer/mercator-enclosure';
import type { Item3D } from '@mintplayer/mercator-pcb';
import type { MeshData, Model3D } from '@mintplayer/mercator-view3d';
import type { Board3DFacts, PcbMarker } from '../annotate/annotation.protocol';

// What a page and the assembly worker say to each other (docs/mercator_multi_board_PRD.md §8.4): the drawings go in as they are stored or open, and
// what stands in them in 3D comes out. Lengths are in mm, z is up.

/** A design or an enclosure, whole. `version` says which of its states this is; the same one twice is read once. */
export interface AssemblyDrawing {
  readonly key: string;
  /** Its document id, which the references to it name. */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly records: CadRecords;
}

export interface AssemblyAsk {
  /** The enclosures to show, by key. */
  readonly enclosures: readonly string[];
  /** The designs whose boards can stand in them. */
  readonly designs: readonly string[];
  /** The designs, by key, whose boards are shown too when they stand in none of the enclosures. */
  readonly others: readonly string[];
  /** The implementation to show of a design, by its key; all boards that the enclosures hold when it says nothing of one. */
  readonly implementations: Readonly<Record<string, number>>;
  /** The nets that are lit, by the design's key and by name (D45). */
  readonly lit: Readonly<Record<string, readonly string[]>>;
  /** What the page has already of how boards look (`AssembledBoard.look`). */
  readonly have: readonly string[];
  /** The designs, by key, whose boards are checked too (D50, §8.7): those that are not open in the page, which checks its own. */
  readonly checks?: readonly string[];
}

/** What a design's checks found on each of its boards (D50); a sheet's findings belong to no board and stay in the design's Checks window. */
export interface DesignChecks {
  readonly design: string;
  readonly boards: readonly { readonly board: number; readonly markers: readonly PcbMarker[] }[];
}

export type AssemblyRequest =
  | { readonly kind: 'drawing'; readonly drawing: AssemblyDrawing }
  /** A bought case's file as the page read it (D47): only a page can run the reader of STEP files. Null: it couldn't be read. */
  | { readonly kind: 'model'; readonly key: string; readonly model: Model3D | null }
  | { readonly kind: 'assemble'; readonly seq: number; readonly ask: AssemblyAsk };

export interface AssembledBoard {
  /** Its design's document id and PcbBoard.id. */
  readonly design: string;
  readonly board: number;
  readonly designKey: string;
  readonly designName: string;
  /** The board's own name, and its design's boards, which number one without. */
  readonly name: string;
  readonly among: readonly { readonly id: number }[];
  /** Names how it looks: the key in `Assembly.looks`. */
  readonly look: string;
  /** The insert that shows it in the enclosure's drawing, by its handle; null when its stack or its edge puts it there. */
  readonly copy: string | null;
  /** From the board to its unit, column-major. */
  readonly matrix: readonly number[];
  readonly group: number;
  readonly level: number;
  /** Its lowest corner above the floor. */
  readonly height: number;
  readonly upsideDown: boolean;
  /** It is plugged into another board, or it would be if it wasn't taken apart. */
  readonly inStack: boolean;
  /** Its connectors, for the openings. */
  readonly connectors: readonly { readonly designator: string; readonly inside: boolean }[];
  readonly lit: readonly Item3D[];
  /** While it has parts and no outline: the box round them, which stands in for its plate. */
  readonly plate: Box2 | null;
  /** It has neither an outline nor parts: there is nothing of it to see. */
  readonly empty: boolean;
}

export interface AssembledCase {
  readonly settings: EnclosureCase;
  /** A board takes its edge from this drawing: its case is drawn round that shape, so that the two don't chase each other (D20). */
  readonly givesEdge: boolean;
  /** The closed shapes of the drawing that can be its outline, the largest first, with their size. */
  readonly shapes: readonly { readonly handle: string; readonly width: number; readonly depth: number }[];
  /** The one that is. */
  readonly shape: string | null;
  readonly case: MeshData | null;
  readonly lid: MeshData | null;
  /** Null while there is none, and for a bought one. */
  readonly made: {
    readonly outside: readonly [width: number, depth: number, height: number];
    readonly inside: readonly [width: number, depth: number, height: number];
    readonly top: number;
    readonly openings: readonly Opening[];
    readonly posts: number;
    /** Its edges that don't have exactly two faces: none, or its files are refused (D25). */
    readonly defects: { readonly case: number; readonly lid: number };
    /** In cm³. */
    readonly plastic: { readonly case: number; readonly lid: number };
  } | null;
  /** Of a bought case: its file wasn't read yet, or can't be. */
  readonly model: { readonly state: 'wanted' | 'failed' | 'read'; readonly file: CaseModel; readonly bodies: readonly string[] } | null;
}

/** What is moved as one: an enclosure with its boards, or boards that stand in none. */
export interface AssembledUnit {
  /** The enclosure's key, or the design's with the board's id. */
  readonly key: string;
  readonly name: string;
  readonly box: Box2;
  readonly enclosure: AssembledCase | null;
  readonly boards: readonly AssembledBoard[];
  /**
   * What is wrong in 3D (D24, D50): what is in something else, and of an enclosure what is wrong with the case itself. Boards that are plugged together
   * without an enclosure are checked too.
   */
  readonly problems: readonly CaseProblem[];
}

export interface AssembledCable {
  readonly name: string;
  readonly width: number;
  readonly thickness: number;
  /** 0 is not known. */
  readonly length: number;
  /** One of its wires carries a net that is lit. */
  readonly lit: boolean;
  /** `board`: the design's document id and PcbBoard.id, with a slash between them. */
  readonly ends: readonly (CableEnd & { readonly unit: string; readonly board: string })[];
}

export interface Assembly {
  readonly units: readonly AssembledUnit[];
  readonly cables: readonly AssembledCable[];
  /** How the boards look that the page didn't have. */
  readonly looks: ReadonlyMap<string, Board3DFacts>;
  /** What the checks of the designs that were asked for (`AssemblyAsk.checks`) found. */
  readonly checks?: readonly DesignChecks[];
}

export type AssemblyResponse =
  /** Null when a later question took its place. */
  | { readonly kind: 'assembled'; readonly seq: number; readonly assembly: Assembly | null }
  | { readonly kind: 'failed'; readonly seq: number; readonly error: string };
