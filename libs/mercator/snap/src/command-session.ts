import type { Draft, EnclosureCase, RenumberRule, SideView, Similarity } from '@mintplayer/mercator-cad';
import { angleOf, distance, ellipseOutline, fromUcs, GEOMETRY_TOLERANCE, normalize, parsePointEntry, polar, projectOnLine, splineOutline, sub, toUcs, WORLD_UCS, type Segment, type TangentCurve, type Ucs, type Vec2 } from '@mintplayer/mercator-core';
import type { PlaceHeight } from './cell-snaps';
import { heightsAlong, type PlacedCorner } from './draft-heights';
import type { GripMove } from './grips';
import type { KernelOp } from './kernel-edits';
import type { MeasureContext, MeasureCursor } from './measure-tool';
import type { NodeOp, SnappedPlace } from './nodes';
import type { OrganiseChange } from './order-groups';
import type { PlaneDraft, PlaneSource } from './plane-region';
import type { AnnotationChange } from './annotation-ops';
import type { SheetChange } from './sheet-ops';
import type { AnnotateChange, AnnotationHost } from './dimension-ops';
import type { PcbChange } from './pcb-place';
import type { LineFinder } from '@mintplayer/mercator-fit';
import type { AutorouteStarter } from '@mintplayer/mercator-pcb';
import type { LinkChange } from './document-link-ops';
import type { AnnotationSpace } from './annotation-space';
import type { FieldContext } from './attribute-fields';
import type { BlockInfo } from './block-plans';
import type { TextStyleInfo } from './text-styles';
import type { PanelField, PanelFieldState, PointPanel } from './point-panel';
import type { PropertyChange, QuickSelectQuery } from './properties';
import type { StyleChanges } from './styles';
import type { SymbolChoice, SymbolOp } from './styles-library';
import type { SelectedEntity, SelectionMode, SelectionSet } from './selection';
import type { SnapKind, SnapOptions, SnapResult } from './snap-index';
import { chainOf, type ShapeChain } from './shape-chain';
import { StationFinder } from './station-finder';
import { canSetPerpendicular, meetsCurve, perpendicularDistance, solveLength, solvePerpendicular, type Station } from './stations';
import { divisionOverride, MIN_DIVISIONS, resolveCursor, snapOverride, type ResolvedCursor } from './tracking';

// Drafting commands (D30, PRD §5.34): a command is an async function that awaits its points from the page, through a
// session the page drives like its measuring tool: the pointer hovers and picks, the command line types, Enter and
// Escape end.

/** The snaps that land on a vertex, where a node is shared (§5.42). */
const VERTEX_SNAPS: ReadonlySet<SnapKind> = new Set<SnapKind>(['endpoint', 'node', 'insertion']);

/** Escape: the command ends where it is, quietly. What it drew stays, each its own undoable step. */
export class CommandCancelled extends Error {
  constructor() {
    super('The command was cancelled.');
  }
}

/** A keyword option at a prompt: its key (the page names it) and the alias typed for it (`C` for close). */
export interface CommandOption {
  readonly key: string;
  readonly alias: string;
}

/** A command's request for a point. */
export interface PointRequest {
  /** The prompt's key: the page names it. */
  readonly prompt: string;
  /** What the prompt's `{0}`, `{1}` stand for, as text: PLACEBOARD's part and how many more wait (PCB followups PRD D21). */
  readonly fills?: readonly string[];
  /** Where a rubber band, relative input (`@`) and direct distance start: the command's last point. */
  readonly from?: Vec2;
  readonly options?: readonly CommandOption[];
  /** Whether Enter (or an empty line) ends the prompt: the answer is null. */
  readonly enter?: boolean;
  /** What the command would draw with its point at the cursor. */
  readonly preview?: (cursor: Vec2) => readonly Draft[];
  /**
   * Holds the point to a line (PARALLEL, PERPENDICULAR, §5.35): picks, the cursor and a typed point follow it, so a
   * typed direct distance runs along it.
   */
  readonly constrain?: (point: Vec2) => Vec2;
  /** Ctrl answers the option `cycle` (Insert symbol's insertion point, styles PRD D27); see `CommandSession.cycle`. */
  readonly cycle?: boolean;
  /**
   * The copper layer the command works on, from the top (ROUTE, docs/mercator_command_ui_PRD.md D40): the page marks it in the layer list, and
   * another one chosen there answers the prompt (`CommandSession.chooseCopper`).
   */
  readonly copper?: number;
  /** Takes the click where it is, with no object snap: a command that picks the curve under it (PLANE) finds it itself. */
  readonly raw?: boolean;
  /**
   * The click only shows something: a side, a window, a place on a shape, where a text stands. Point confirmation never asks for its
   * coordinates (docs/mercator_point_confirmation_PRD.md D5).
   */
  readonly indicates?: true;
  /** An option's alias pressed on its own answers it, with no Enter, while no text is typed: R turns the part that is dragged (command UI PRD D43). */
  readonly keys?: boolean;
  /** The nets whose unrouted lines the preview draws: the page leaves its own of them out meanwhile (D43). */
  readonly unrouted?: ReadonlySet<number>;
  /**
   * Holds the point to the line the function gives for the cursor (PAR and PERP, D40): as `constrain`, but the line may
   * depend on the cursor (a tangent to a circle is one of two), and with `meets` the point takes the first curve the line
   * meets near the cursor, with an intersection snap for the page's marker.
   */
  readonly hold?: (cursor: Vec2) => HeldLine | null;
  readonly meets?: boolean;
  /**
   * A start that may lie on a shape (D40, point-on-shape PRD D10): the panel offers the perpendicular distance D to
   * `reference` besides the two distances, first where the point is on another shape than the reference, and a lone number
   * typed on the command line is that distance.
   */
  readonly stations?: { readonly reference: TangentCurve };
  /** The panel's Ctrl+Enter, or its Split button on touch, also splits the shape the point is held on (POINT only, D15). */
  readonly splits?: boolean;
  /**
   * Extend's end (docs/mercator_line_tools_PRD.md D4, D19): the point is the new end of the line, held along its carrier. A click
   * holds it, with the panel's Δ and L boxes (`PanelField` `delta`, `total`); a number typed on the command line is Δ, the
   * signed change, and answers at once.
   */
  readonly extend?: ExtendRequest;
  /**
   * The prompt takes an area too (dividing a parcel, surveying PRD D23): the function gives the area the cursor stands for, which
   * the page shows beside it, and a number typed is an area (`CommandSession.areaEntry`), answered as `{ area }`. Use `io.area`.
   */
  readonly area?: (cursor: Vec2) => number | null;
  /** The point becomes a corner, which has a height (docs/mercator_leftovers_PRD.md D28, D29). */
  readonly corner?: CornerRequest;
  /** The key of the option that Enter answers. */
  readonly entered?: string;
  /** Shown over the drawing with a button per option, as {@link ChoiceRequest.review}, while a click still answers a point: FINDLINES' proposals. */
  readonly review?: boolean;
  /** What is drawn meanwhile. */
  readonly shown?: readonly ShownDrafts[];
}

/**
 * What a corner takes for its height. On a shape that has one there, that height, and where several lie above each other the one
 * the user chooses; elsewhere the height of the corner before it. A Z that is typed wins over both.
 */
export interface CornerRequest {
  /** The height on an empty place, in place of the corner's before it: a grip's own, or none for a point. */
  readonly height?: number | null;
  /** False keeps `height` on a shape too: the corner of a shape without heights that is dragged. */
  readonly takes?: boolean;
  /** Enter after a Z alone answers the prompt where `from` is: a corner that gets another height and stays where it is. */
  readonly alone?: true;
}

/** A point prompt that takes an area as well (`CommandIo.area`). */
export type AreaRequest = Omit<PointRequest, 'area'> & { readonly area: (cursor: Vec2) => number | null };

/** What an area prompt answers: a point picked, an area typed in drawing units squared, an option, or null for Enter. */
export type AreaAnswer = Vec2 | { readonly area: number } | { readonly option: string } | null;

/** Whether an answer is an area typed (see {@link AreaAnswer}). */
export const isArea = (answer: unknown): answer is { readonly area: number } =>
  typeof answer === 'object' && answer !== null && !Array.isArray(answer) && typeof (answer as { area?: unknown }).area === 'number';

/** What a point request needs to follow Extend's end: where it is, and how far along its carrier a point is. */
export interface ExtendRequest {
  /** The end that stays, and the moving end as it was: the panel's `far` and `near`. */
  readonly fixed: Vec2;
  readonly end: Vec2;
  /** The length of the whole before the change: L is this plus Δ. */
  readonly length: number;
  /** Δ of a point near the carrier: the signed distance along it from the original end, positive running on. */
  readonly deltaOf: (cursor: Vec2) => number;
  /** The end for a change of Δ (on the carrier); null when it would leave nothing of the line. */
  readonly at: (delta: number) => Vec2 | null;
}

/** A line through `point` along the unit `direction`. */
export interface HeldLine {
  readonly point: Vec2;
  readonly direction: Vec2;
}

/** A command's request for a length or a direction from a base point (§5.35): the radius, the angle. */
export interface ValueRequest extends PointRequest {
  readonly from: Vec2;
  /** What Enter answers; the prompt shows it as `<2.5>`. */
  readonly default?: number;
  /**
   * An angle typed is a turn, counter-clockwise from +x in the readout's unit (ROTATE's, AutoCAD's ANGDIR 0), not a
   * bearing (§5.37). A pick is the direction to it either way.
   */
  readonly turn?: boolean;
}

/** A command's request for a length that has no base point yet: typed, or a first point picked. */
export type LengthRequest = Omit<ValueRequest, 'from'>;

/** A command's request for a whole number, typed only (POLYGON's sides). */
export interface CountRequest {
  readonly prompt: string;
  readonly options?: readonly CommandOption[];
  readonly default?: number;
  readonly min?: number;
  readonly max?: number;
}

/** Shapes that stand on the drawing while the user chooses: in the colour of a copper layer, as connections still to make, or as a preview. */
export interface ShownDrafts {
  readonly drafts: readonly Draft[];
  /** A copper layer, from the top. */
  readonly copper?: number;
  readonly wires?: boolean;
  /** Lines found in the points of a strip (docs/mercator_3d_views_PRD.md D48): taken or left out, and whether they may be wrong. */
  readonly found?: { readonly taken: boolean; readonly doubtful: boolean };
}

/** A command's request for one of its options, typed or Enter for the default (POLYGON's Inscribed or Circumscribed). */
export interface ChoiceRequest {
  readonly prompt: string;
  /** What the prompt's `{0}`, `{1}` stand for: see {@link PointRequest.fills}. */
  readonly fills?: readonly string[];
  readonly options: readonly CommandOption[];
  /** The option's key Enter takes. */
  readonly default?: string;
  /**
   * The page shows the prompt over the drawing with a button per option, not only on the command line (docs/mercator_command_ui_PRD.md D45): the
   * result of a command that is kept or discarded, or one at work that can be stopped. An option's letter answers it, with no Enter.
   */
  readonly review?: boolean;
  /** What is drawn meanwhile. */
  readonly shown?: readonly ShownDrafts[];
  /** The nets whose unrouted lines `shown` draws, or leaves none of: see {@link PointRequest.unrouted}. */
  readonly unrouted?: ReadonlySet<number>;
}

/** What of a question can change while it stands. */
export type ChoiceUpdate = Pick<ChoiceRequest, 'prompt' | 'fills' | 'shown' | 'unrouted'>;

/** A command's request for a line of text, typed only (a group's name, §5.41): Enter answers the empty string. */
export interface TextRequest {
  readonly prompt: string;
  /** Words of the drawing for the prompt instead of its translation (an attribute's own prompt, annotation PRD D17). */
  readonly label?: string;
  /** What Enter stands for, shown as `<value>`; the command reads the empty answer as it. */
  readonly default?: string;
  /**
   * The text is placed in the drawing (TEXT, MTEXT, D39): a page with an in-place editor opens it there instead of
   * waiting for the command line, and answers through `type` with what was written, MTEXT codes for `mtext`.
   */
  readonly inPlace?: InPlaceEdit;
}

/** Where and how an in-place text editor opens (D39): the text's start or box in the world, its turn and size. */
export type InPlaceEdit =
  | { readonly kind: 'text'; readonly at: Vec2; readonly height: number; readonly rotation: number; readonly justify: TextJustify; readonly style: string | null }
  // `at` is the box's top-left corner as the rotation sees it, `width` and `boxHeight` the box.
  | { readonly kind: 'mtext'; readonly at: Vec2; readonly width: number; readonly boxHeight: number; readonly rotation: number; readonly style: string | null };

/** TEXT's justifications (AutoCAD's); `aligned` and `fit` run between two points. */
export type TextJustify =
  | 'left' | 'center' | 'right' | 'aligned' | 'middle' | 'fit'
  | 'topLeft' | 'topCenter' | 'topRight' | 'middleLeft' | 'middleCenter' | 'middleRight' | 'bottomLeft' | 'bottomCenter' | 'bottomRight';

/** What the drafting commands ask the page to put in the drawing besides drafts and modifications (D39, D37). */
export type CommandOp =
  | {
      readonly kind: 'text';
      readonly at: Vec2;
      /** The second point of `aligned` and `fit`, which fix the baseline; null for the others. */
      readonly end: Vec2 | null;
      /** Null for `aligned`: the width of the text sets the height. */
      readonly height: number | null;
      /** Radians from world X: the system's angle by default. */
      readonly rotation: number;
      readonly justify: TextJustify;
      /** A text style's name; null for the drawing's current one. */
      readonly style: string | null;
      readonly value: string;
      /** Set when the height was given in mm on paper (annotation PRD D1): the worker keeps it so (`setPaperHeight`). */
      readonly paper?: { readonly mm: number; readonly scale: number };
    }
  | {
      readonly kind: 'mtext';
      /** The box's top-left corner as the rotation sees it. */
      readonly at: Vec2;
      readonly width: number;
      readonly rotation: number;
      readonly style: string | null;
      /** MTEXT codes (the text library's `mtext-codes.ts`). */
      readonly value: string;
      /** The text's height when the user gave one (the Height option); without it the style's. */
      readonly height?: number;
      /** Set when the height was given in mm on paper (D1). */
      readonly paper?: { readonly mm: number; readonly scale: number };
    }
  | UcsOp
  | InverseOp;

/** The bearing and distance between two points (surveying PRD D20): the page writes them in its units. Nothing is drawn. */
export interface InverseOp {
  readonly kind: 'inverse';
  /** The two places, for the distance on the ground (D28). */
  readonly from: Vec2;
  readonly to: Vec2;
  readonly distance: number;
  readonly dx: number;
  readonly dy: number;
  /** Radians clockwise from grid north. */
  readonly bearing: number;
}

/**
 * What the UCS commands ask of the page (D37), which keeps the table and the active system: it applies the op, and
 * says on the command line when it cannot (an unknown name).
 */
export type UcsOp =
  /** Makes `ucs` the active system. A `temporary` one is never saved, not in the table and not in the header. */
  | { readonly kind: 'ucs'; readonly ucs: Ucs; readonly temporary: boolean }
  /** Saves the active system under a name in the table, replacing one of that name. */
  | { readonly kind: 'ucsSave'; readonly name: string }
  | { readonly kind: 'ucsRestore'; readonly name: string }
  | { readonly kind: 'ucsDelete'; readonly name: string }
  | { readonly kind: 'ucsWorld' }
  /** The system active before the last change. */
  | { readonly kind: 'ucsPrevious' };

/** A command's request for a line, an arc or a circle under the cursor (TTR, PARALLEL). */
export interface ObjectRequest {
  readonly prompt: string;
  readonly options?: readonly CommandOption[];
  readonly enter?: boolean;
  /** A POINT entity may be picked where no curve is (Connect's first object, D2): the pick has `onPoint`. */
  readonly points?: boolean;
  readonly preview?: (cursor: Vec2) => readonly Draft[];
}

/** A curve picked: what a tangent or a parallel is drawn to, where it was picked, and the piece, to highlight. */
export interface PickedObject {
  readonly id: string;
  /** A segment's (infinite) line, or an arc's or circle's circle. */
  readonly curve: TangentCurve;
  readonly point: Vec2;
  readonly draft: Draft;
  /** The cell its snaps came from by number (null for the edit layer's), where the worker finds its records (§5.37). */
  readonly cell: number | null;
  /** Whether Shift was held at the pick: TRIM and EXTEND do the other when it is. */
  readonly shift: boolean;
  /** Whether the pick was a double-click: Pythagoras' connect then brings the second object to the meeting point too (D44). */
  readonly double?: boolean;
  /** A POINT entity picked at an object prompt that takes them: `curve` is then a circle of radius 0 at the point. */
  readonly onPoint?: boolean;
  /**
   * The whole of the entity the pick lies on, in order along it (S2): set by a click, not by a hover. Whether it is closed, and
   * which are its ends, are what a polyline's one clicked segment cannot say. Null for a shape that is no chain (an ellipse).
   */
  readonly shape?: ShapeChain | null;
}

/**
 * The shape the last point was snapped to (docs/mercator_line_tools_PRD.md S2). `curve` is the line or circle of the segment the
 * snap lies on, null for a snap on a point alone; `id` is its entity (the first, for an intersection).
 */
export interface PointSnap {
  readonly kind: SnapKind;
  readonly point: Vec2;
  readonly id: string | null;
  readonly cell: number | null;
  readonly curve: TangentCurve | null;
}

/** A command's request for the objects it changes (§5.37): picks, windows and crossings until Enter. */
export interface SelectRequest {
  readonly prompt: string;
  /** One entity, picked (MATCHPROP's source): a click answers at once, and a window does nothing (§5.38). */
  readonly single?: boolean;
  /** Ignores the selection made before the command, and lets go of it (MATCHPROP's prompts). */
  readonly fresh?: boolean;
}

/** A command's request for a form the page shows (QSELECT's dialog): answered by `submit`, null when it is dismissed. */
export interface DialogRequest {
  readonly prompt: string;
  /** Which form: the page names it. */
  readonly dialog: string;
  /** What the form is about: the command and its form agree on it (the pairs a fit has so far, surveying PRD D21). */
  readonly data?: unknown;
}

/** How a quick select's result joins the selection (§5.38). */
export type QuickSelectMode = 'replace' | 'add' | 'exclude';

/** What a quick select asks of the page: the query, and how its result joins the selection. */
export interface QuickSelectRequest {
  readonly query: QuickSelectQuery;
  readonly mode: QuickSelectMode;
}

/**
 * What a modify command does to the entities it took (§5.37): erase them, or transform them by a similarity (M5b), in
 * place or, with `copy`, as copies beside them; or a kernel tool (M5c: offset, trim, extend, fillet, break, join,
 * explode). A grip edit (§5.38) moves grips of the entities to points, each grip found by where it is; `copy` leaves
 * the entities and stretches copies. `properties` sets the panel's rows on each; `match` gives each the general
 * properties of the source entity.
 */
export type Modification =
  | { readonly kind: 'erase' }
  /** What came with a strip of a point cloud goes: its points and its picture (docs/mercator_3d_views_PRD.md D45). */
  | { readonly kind: 'stripRemove' }
  /** The shapes go on the clipboard as 3D polylines, at their place in the project (D46). The drawing doesn't change. */
  | { readonly kind: 'stripCopy' }
  /** The shapes go on the clipboard as they look from the side: across a line, to its left, as deep as this (D46). The drawing doesn't change. */
  | ({ readonly kind: 'sideView' } & SideView)
  // `affine`: the matrix is no similarity (a fit onto points, surveying PRD D21); arcs stay arcs, fitted at their centres.
  | { readonly kind: 'transform'; readonly matrix: Similarity; readonly copy: boolean; readonly affine?: true }
  | { readonly kind: 'kernel'; readonly op: KernelOp }
  | { readonly kind: 'grip'; readonly grips: readonly GripMove[]; readonly copy: boolean }
  | { readonly kind: 'properties'; readonly changes: readonly PropertyChange[] }
  | { readonly kind: 'match'; readonly source: SelectedEntity }
  // A properties panel tab (#811 D2) and its planes' Border: each entity takes the changes of its own kind.
  | { readonly kind: 'style'; readonly changes: StyleChanges }
  // Node commands (§5.42): which vertices share a node; no vertex moves.
  | { readonly kind: 'node'; readonly op: NodeOp }
  // The corners' heights of the one entity, as the list in the Properties window has them (docs/mercator_leftovers_PRD.md D30).
  | { readonly kind: 'corners'; readonly heights: readonly CornerHeight[] }
  // Symbols (styles PRD D23, D27, D28): the worker writes the INSERT, or the marked POINT, or the replacements.
  | { readonly kind: 'symbol'; readonly op: SymbolOp }
  // Blocks, attributes and text styles (annotation PRD D17, M2, M6): the worker applies each as one command.
  | AnnotationChange
  // Sheets, views, images and PDF underlays (annotation PRD D9, D17, D26): the worker applies each op as one command.
  | SheetChange
  // Dimensions, leaders, labels and tables (annotation PRD D4 to D8): the worker applies each op as one command.
  | AnnotateChange
  // Survey points (surveying PRD D7): their labels where they cover each other the least.
  | { readonly kind: 'labels' }
  // Survey points (surveying PRD D5): other numbers, in an order; `along` a shape, which is then the entity.
  | { readonly kind: 'renumber'; readonly rule: RenumberRule; readonly order: RenumberOrder }
  // Dividing a parcel (surveying PRD D23): the one closed polyline becomes these rings, the first keeping its handle.
  | { readonly kind: 'divide'; readonly rings: readonly (readonly DividedCorner[])[] }
  // A PCB design's own changes (PCB PRD §5.5): the component's copy, a placed part, ANNOTATE, an excluded check.
  | PcbChange
  // A drawing's references to other documents (PCB PRD §5.8 J5, J7): attach, update, freeze, detach, tie.
  | LinkChange
  // The case of an enclosure (multi-board PRD D20): its numbers, all of them at once. Null: as Mercator would make it.
  | { readonly kind: 'case'; readonly settings: EnclosureCase | null }
  | OrganiseChange;

/** A height typed for a corner, by its number in the shape (`vertexSlots`); null takes it away. */
export interface CornerHeight {
  readonly index: number;
  readonly height: number | null;
}

/** A corner of a ring that a division leaves: `from` is the corner of the parcel at the same place, null for one the line made. */
export interface DividedCorner {
  readonly x: number;
  readonly y: number;
  /** The bulge of the side that starts here. */
  readonly bulge: number;
  readonly from: Vec2 | null;
}

/** The order points are numbered in: by the numbers they have, as they were drawn, or along a shape's corners (surveying PRD D5). */
export type RenumberOrder = 'number' | 'drawn' | { readonly along: Vec2; readonly clockwise: boolean };

/** What a prompt asks for: the request the page shows and answers, whichever `CommandIo` method made it. */
export type RequestKind = 'point' | 'distance' | 'angle' | 'count' | 'choice' | 'object' | 'select' | 'dialog' | 'text';

export interface CommandRequest {
  readonly kind: RequestKind;
  readonly prompt: string;
  /** What the prompt's `{0}`, `{1}` name: see {@link PointRequest.fills}. */
  readonly fills?: readonly string[];
  readonly from?: Vec2;
  readonly options?: readonly CommandOption[];
  readonly enter?: boolean;
  /** What Enter answers: a number, or a choice's option key. */
  readonly default?: number | string;
  /** A point prompt: see {@link PointRequest.entered}. */
  readonly entered?: string;
  readonly min?: number;
  readonly max?: number;
  readonly preview?: (cursor: Vec2) => readonly Draft[];
  readonly constrain?: (point: Vec2) => Vec2;
  readonly hold?: (cursor: Vec2) => HeldLine | null;
  readonly meets?: boolean;
  readonly stations?: { readonly reference: TangentCurve };
  readonly splits?: boolean;
  readonly raw?: boolean;
  readonly indicates?: true;
  readonly keys?: boolean;
  readonly unrouted?: ReadonlySet<number>;
  readonly turn?: boolean;
  readonly extend?: ExtendRequest;
  /** A point prompt that also takes an area: see {@link PointRequest.area}. */
  readonly area?: (cursor: Vec2) => number | null;
  readonly points?: boolean;
  /** A point prompt Ctrl answers: see {@link PointRequest.cycle}. */
  readonly cycle?: boolean;
  /** A point prompt that has a copper layer: see {@link PointRequest.copper}. */
  readonly copper?: number;
  /** A point prompt whose point has a height: see {@link PointRequest.corner}. */
  readonly corner?: CornerRequest;
  /** A select prompt: see {@link SelectRequest}. */
  readonly single?: boolean;
  /** A dialog prompt: the form's name, and what it is about. */
  readonly dialog?: string;
  readonly data?: unknown;
  /** A text prompt: see {@link TextRequest.inPlace}. */
  readonly inPlace?: InPlaceEdit;
  /** A text prompt: see {@link TextRequest.label}. */
  readonly label?: string;
  /** A choice: see {@link ChoiceRequest.review}. */
  readonly review?: boolean;
  readonly shown?: readonly ShownDrafts[];
}

/** A point (picked at the snap, or typed), an option chosen, or null for Enter. */
export type PointAnswer = Vec2 | { readonly option: string } | null;
/** A number (a distance, an angle in radians from +x, a count), an option chosen, or null for Enter. */
export type ValueAnswer = number | { readonly option: string } | null;
export type ObjectAnswer = PickedObject | { readonly option: string } | null;

/** The start of the option a copper layer chosen in the layer list answers, before its number from the top. */
export const COPPER_OPTION = 'copper:';

/** Whether an answer is the option `key`. */
export const isOption = (answer: unknown, key: string): boolean =>
  typeof answer === 'object' && answer !== null && !Array.isArray(answer) && (answer as { option?: string }).option === key;

/** Whether an answer is a point. */
export const isPoint = (answer: unknown): answer is Vec2 => Array.isArray(answer);

/** The end of the last thing drawn, and the direction it ran there: where ARC and LINE continue (§5.35). */
export interface DraftEnd {
  readonly point: Vec2;
  /** A unit vector. */
  readonly direction: Vec2;
  /** The height there; absent without one. */
  readonly height?: number;
}

/** What a command can do. Each request rejects with {@link CommandCancelled} on Escape. */
export interface CommandIo {
  point(request: PointRequest): Promise<PointAnswer>;
  /** A point as `point` takes it, or an area typed (dividing a parcel, surveying PRD D23); the page shows `request.area`'s value at the cursor. */
  area(request: AreaRequest): Promise<AreaAnswer>;
  /** A length from `from`: a pick's distance, or a number typed (a decimal comma too), or a point typed. */
  distance(request: ValueRequest): Promise<ValueAnswer>;
  /**
   * A length with no base point yet (OFFSET's distance, FILLET's radius): a number typed, or a point picked, which the
   * command measures from a second one.
   */
  length(request: LengthRequest): Promise<number | Vec2 | { readonly option: string } | null>;
  /** A direction from `from`, in radians from +x: a pick's, or a bearing typed in the readout's unit. */
  angle(request: ValueRequest): Promise<ValueAnswer>;
  count(request: CountRequest): Promise<ValueAnswer>;
  /** An option's key, or null on Enter without a default. */
  choice(request: ChoiceRequest): Promise<string | null>;
  /** What was typed, trimmed; empty on Enter. */
  text(request: TextRequest): Promise<string>;
  object(request: ObjectRequest): Promise<ObjectAnswer>;
  /**
   * The objects to change (§5.37, D30): the selection made before the command, at once; or else what is picked,
   * windowed and crossed at the prompt until Enter, empty when nothing was. The selection is let go either way.
   */
  select(request: SelectRequest): Promise<SelectedEntity[]>;
  /** What is selected now, which stays so. */
  selected?(): readonly SelectedEntity[];
  /** A form the page shows (§5.38): its answer, or null when it is dismissed. */
  dialog<T>(request: DialogRequest): Promise<T | null>;
  /** Selects by a query over the entities drawn as vectors (§5.38); how many it found. */
  quickSelect(request: QuickSelectRequest): Promise<number>;
  /**
   * Adds entities as one undoable command (D12, §5.33). `end` is where the next continuation starts; by default the
   * last draft's end, which a clockwise arc (drawn as its counter-clockwise draft) has to give itself.
   */
  draw(name: string, drafts: readonly Draft[], end?: DraftEnd): void;
  /** Whether Alt was held at the point the last prompt was answered with (§5.42); false for a typed one. */
  altHeld?(): boolean;
  /** How the last point was picked (PLANE's Ctrl and double-click), and the aperture then; null for a typed one. */
  picked(): PickedWith | null;
  /** The shape the last point was snapped to, held or clicked (S2); null for a typed one and for a spot on no shape. */
  snapped?(): PointSnap | null;
  /** The height of the last point, where the prompt made it a corner (`PointRequest.corner`): null for none, undefined when it is no corner. */
  height?(): number | null | undefined;
  /** Starts at a corner no prompt gave: the last drawn end, where LINE and ARC go on, with its height. */
  continueFrom?(end: DraftEnd): void;
  /** Whether linked linework is on (§5.42): Split's new ends then share a node (line tools PRD D8). */
  linkMode?(): boolean;
  /** The curves near a point, whole, as the sources a plane's boundary names (styles PRD D33): none without the page's. */
  sourcesNear(point: Vec2, reach: number): readonly PlaneSource[];
  /** Adds a plane, an associative hatch in the current fill style, as one undoable command (styles PRD D33, D35). */
  plane(name: string, draft: PlaneDraft): void;
  /** Changes entities as one undoable command (§5.37). */
  modify(name: string, entities: readonly SelectedEntity[], change: Modification): void;
  /** The entities' outlines, as their snaps draw them: what a transform's preview moves (M5b). */
  outlines(entities: readonly SelectedEntity[]): readonly Draft[];
  /** The curves of the drawing that meet an entity's box, as kernel segments: what TRIM cuts at and EXTEND reaches (M5c). */
  edgesNear(entity: SelectedEntity): readonly Segment[];
  /** Undoes the last command: a command's own Undo option (LINE's U). */
  undo(): void;
  /** The last drawn end, of this command or one before; null when nothing was drawn yet. */
  last(): DraftEnd | null;
  /** The symbol the app's picker chose, for Insert symbol (styles PRD D27); null when none is. */
  symbol(): SymbolChoice | null;
  /** The drawing's blocks that a user inserts (no anonymous, space or xref block), with their definitions (annotation PRD D17); none without a page. */
  blocks?(): readonly BlockInfo[];
  /** The block whose definition is being edited, where an INSERT would go inside it; null in the model or a layout. */
  blockOwner?(): string | null;
  /** The drawing's text styles, and the current one's name (annotation PRD D1, D2); none without a page. */
  textStyles?(): readonly TextStyleInfo[];
  currentTextStyle?(): string | null;
  /** The drawing's scale n of 1:n (styles PRD D29): what a size on paper is measured at; null without a page. */
  drawingScale?(): number | null;
  /** Drawing units in a metre (`unitsPerMetreOf` of the header's `$INSUNITS`, drawing-units.ts); 1 when the page gives none. */
  unitsPerMetre?(): number;
  /** What a sheet's fields fill themselves in with (annotation PRD D11); null without a page. */
  fieldContext?(): FieldContext | null;
  /** What the dimension, leader and table commands read of the drawing (annotation PRD D4 to D8); none without a page. */
  annotation?(): AnnotationHost | null;
  /** Where the active layout is drawn: model space (scale, unit) or a sheet (millimetres per unit). Sizes on paper are made through it (`sizingOf`); null without a page. */
  annotationSpace?(): AnnotationSpace | null;
  /** Whether the active layout is model space: in a PCB design, the board (S2). False on a sheet, and without a page. */
  inModel?(): boolean;
  /** The active schematic sheet's connection points that are off its grid, where a wire may leave the grid (`nearestJoint`). */
  offGridJoints?(): readonly Vec2[];
  /** Whether a point drawn here is a survey point, with a number (surveying PRD D1); in a style drawing or on a sheet it is not. */
  surveyPoints?(): boolean;
  /** A message on the command line, by its key ("No circle fits."). */
  say(message: string): void;
  /** Changes what the question that stands says and shows, while a command works; its answers stay the same. */
  update?(change: ChoiceUpdate): void;
  /** The page's way to run the autorouter, beside the page in workers; without one the command runs it itself. */
  readonly autoroute?: AutorouteStarter;
  /** The page's way to find the lines in a strip's points, beside the page; without one the command does it itself. */
  readonly findLines?: LineFinder;
  /** Hands the page an op it applies as one undoable step where it changes the drawing (D39, D37); it says so when it cannot. */
  apply?(op: CommandOp): void;
  /** The active user coordinate system (D37): what a command's defaults (TEXT's rotation, RECTANG's axes) follow. World without a page. */
  ucs?(): Ucs;
  /**
   * Holds every point to the line through the previous one along `direction` (a unit vector, both ways) until released
   * with null (DRAWPARALLEL, D41). The session ends it with the command.
   */
  lock?(direction: Vec2 | null): void;
}

export type CommandRun = (io: CommandIo) => Promise<void>;

/** What a click or a tap brings to a prompt besides its point (§5.53). */
export interface PickKeys {
  /** Shift held: at an object prompt, the other way (TRIM's extend). */
  readonly shift?: boolean;
  /** Alt held: the point snaps the other way round from the linework mode (§5.42). */
  readonly alt?: boolean;
  /**
   * Ctrl held: Verleng lijn keeps the original and draws a copy (styles PRD D44); PLANE's click inside an area finds its
   * islands too (D33).
   */
  readonly ctrl?: boolean;
  /**
   * The click was the second of a double-click (the canvas's dblclick, after its two clicks): at an object prompt, it is
   * the pick's `double`; PLANE follows the connected lines (D33).
   */
  readonly double?: boolean;
  /** How a select prompt takes the pick: Ctrl toggles, the touch Remove toggle takes out; it adds without. */
  readonly select?: Exclude<SelectionMode, 'replace'>;
  /** A finger's tap: at a select prompt, a tap on nothing places a rectangle's corner, and the next closes it. */
  readonly touch?: boolean;
  /**
   * A finger's tap with Lasso armed (docs/mercator_lasso_select_PRD.md, D4, D19): the close target's radius in drawing
   * units (24 CSS px). At a select prompt the tap places a polygon's vertex and never picks.
   */
  readonly lasso?: number;
  /**
   * The release of a drag (a grip dragged and let go, point-on-shape PRD D14): the point places at once, even on a plain
   * spot on a shape, where a click would hold it.
   */
  readonly drag?: boolean;
}

/** The keys of a point's pick, and the aperture it was picked with, in drawing units. */
export interface PickedWith extends PickKeys {
  readonly aperture: number;
}

/**
 * The page, to a session: where its entities go and its changes, that it changed (a new prompt, or the end), the last
 * drawn end, which outlives the session, and the page's selection (§5.37).
 */
export interface CommandHost {
  /**
   * `links`: the points the command snapped to a vertex, where linked mode shares a node (§5.42). `corners`: every corner it was
   * given with its height (docs/mercator_leftovers_PRD.md D28, D29); empty when none has one.
   */
  draw(name: string, drafts: readonly Draft[], links?: readonly SnappedPlace[], corners?: readonly PlacedCorner[]): void;
  modify(name: string, entities: readonly SelectedEntity[], change: Modification): void;
  /** The entities' outlines (M5b); none without it. */
  outlines?(entities: readonly SelectedEntity[]): readonly Draft[];
  /** The curves near an entity as kernel segments (M5c); none without it. */
  edgesNear?(entity: SelectedEntity): readonly Segment[];
  /** The curves of the drawing near a point, each entity whole, as sources a plane's boundary names (D33); none without it. */
  sourcesNear?(point: Vec2, reach: number): readonly PlaneSource[];
  /** A plane made by PLANE: the page makes its hatch in the current fill style, with the sources' entities named (D33). */
  plane?(name: string, draft: PlaneDraft): void;
  /** Quick select (§5.38): the page asks the worker, changes its selection, and says how many it found; 0 without it. */
  quickSelect?(request: QuickSelectRequest): Promise<number>;
  /**
   * What the selected shapes are, asked of the worker (annotation PRD D4): a boundary, a dimension, a survey point. A select
   * prompt gives its shapes once the answer is there, so a command that reads it right after never finds it missing (a
   * selection made just before the command, found by Stage 4's browser tests). Without it the shapes come at once.
   */
  describe?(entities: readonly SelectedEntity[]): Promise<void>;
  /** `ALL` at a select prompt (§5.45): the page selects every entity drawn as a vector, and says how many; none without it. */
  selectAll?(): number;
  undo(): void;
  /** A point typed on its panel was placed (point confirmation PRD D10): the page brings it into view when it lies off the screen. */
  placed?(point: Vec2): void;
  changed(): void;
  /** The question that stands says or shows something else ({@link CommandIo.update}); without it nothing of that is drawn. */
  updated?(): void;
  readonly autoroute?: AutorouteStarter;
  readonly findLines?: LineFinder;
  last: DraftEnd | null;
  /** The symbol chosen in the app's picker (styles PRD D27); none without one. */
  symbol?: SymbolChoice | null;
  /** The drawing's facts the annotation commands read (see `CommandIo`); none without them. */
  blocks?(): readonly BlockInfo[];
  blockOwner?(): string | null;
  textStyles?(): readonly TextStyleInfo[];
  currentTextStyle?(): string | null;
  drawingScale?(): number | null;
  unitsPerMetre?(): number;
  fieldContext?(): FieldContext | null;
  annotation?(): AnnotationHost | null;
  annotationSpace?(): AnnotationSpace | null;
  inModel?(): boolean;
  offGridJoints?(): readonly Vec2[];
  /** Whether points drawn now are survey points (`CommandIo.surveyPoints`); not without it. What is drawn there has heights. */
  surveyPoints?(): boolean;
  /** The different heights that the drawing's shapes have at a place, a survey point's first (D28); none without it. */
  heightsAt?(at: Vec2): readonly PlaceHeight[];
  readonly selection: SelectionSet;
  say?(message: string): void;
  /** The ops of `CommandIo.apply`: none without it. */
  apply?(op: CommandOp): void;
}

/** Where a draft ends, and the direction it runs there; null for a point, a circle, a ray or a construction line. */
export function draftEnd(draft: Draft): DraftEnd | null {
  switch (draft.kind) {
    case 'line': {
      const direction = normalize(sub(draft.to, draft.from));
      return direction[0] === 0 && direction[1] === 0 ? null : { point: draft.to, direction };
    }
    case 'arc':
      return { point: polar(draft.center, draft.end, draft.radius), direction: [-Math.sin(draft.end), Math.cos(draft.end)] };
    case 'polyline': {
      const n = draft.vertices.length;
      if (n < 2 || draft.closed) return null;
      const [ax, ay, bulge] = draft.vertices[n - 2];
      const [bx, by] = draft.vertices[n - 1];
      const chord = normalize([bx - ax, by - ay]);
      // An arc segment ends turned from its chord by half its sweep, which is 4·atan(bulge).
      const turn = 2 * Math.atan(bulge);
      const direction: Vec2 = [chord[0] * Math.cos(turn) - chord[1] * Math.sin(turn), chord[0] * Math.sin(turn) + chord[1] * Math.cos(turn)];
      return { point: [bx, by], direction };
    }
    default:
      return null;
  }
}

/** A point a click holds on a shape (point-on-shape PRD D1), until Enter places it. */
interface Held {
  /** The neighbours it measures from, fixed at the click (D17). */
  readonly station: Station;
  /** Where on the station's curve the point is, which a typed box moves. */
  s: number;
  point: Vec2;
  /** The box typed last. */
  typed: PanelField | null;
  /** The entity it lies on, for POINT's split (D15); null where the prompt does not split. */
  readonly entity: SelectedEntity | null;
  /** The shape it lies on (S2). */
  readonly snap: PointSnap | null;
}

/** A place where shapes lie at several heights, and what the user can choose (docs/mercator_leftovers_PRD.md D28). */
export interface HeightChoice {
  readonly point: Vec2;
  readonly heights: readonly PlaceHeight[];
  /** The click was on a vertex that linked mode shares. */
  readonly link: boolean;
}

/** The Z box beside the cursor: see {@link CommandSession.heightBox}. */
export interface HeightBox {
  readonly height: number | null;
  readonly typed: boolean;
  readonly several: boolean;
}

/** The end Extend holds (D19): its change Δ and where that puts it. */
interface ExtendHold {
  delta: number;
  point: Vec2;
  typed: PanelField | null;
}

/** A point a click holds on a free spot, until Enter places it (docs/mercator_point_confirmation_PRD.md D1). */
interface Asked {
  /** Where the click was, which the page's panel stays at (D9). */
  readonly click: Vec2;
  readonly turn: number;
  point: Vec2;
  /** The point's coordinates in the active system. Kept, so that a box that isn't typed in keeps its value through a turned system. */
  local: Vec2;
  /** Where X and Y last put the point: a typed length runs from the last point towards it (D12). */
  toward: Vec2;
  /** The boxes that hold what was typed. X and Y replace a typed length, and the other way round. */
  typed: ReadonlySet<PanelField>;
}

/** The shape a snap lies on, as a command reads it (S2). */
function pointSnapOf(snap: SnapResult | null, context: MeasureContext): PointSnap | null {
  if (snap === null) return null;
  const on = snap.on;
  const id = on?.id ?? snap.ids[0] ?? null;
  const p = on?.primitive;
  const curve: TangentCurve | null = p === undefined ? null : p.k === 'segment' ? { kind: 'line', a: p.a, b: p.b } : { kind: 'circle', center: p.c, radius: p.r };
  return { kind: snap.kind, point: snap.point, id, cell: id === null ? null : (context.snaps.cellOf(id, context.drawn, context.edits) ?? null), curve };
}

/** The kinds the divisions snap looks through: the hovered shape itself. */
const NEAREST_ONLY: ReadonlySet<SnapKind> = new Set<SnapKind>(['nearest']);

/**
 * A drafting command while it runs: its prompt, and the cursor at the object snap. `hover` and `pick` have the
 * measuring tool's shape (§5.24), so the page's pointer path and its snaps serve both.
 */
export class CommandSession {
  snapping = true;
  /** Linked linework (§5.42): the points snapped to a vertex go with the command's draws; Alt flips it per point. */
  linkMode = true;
  /** The points this command was answered with at a snapped endpoint, node or insertion point, for linked mode. */
  readonly linked: SnappedPlace[] = [];
  /** The corners this command was given, in order, with their heights (docs/mercator_leftovers_PRD.md D28, D29). */
  private readonly corners: PlacedCorner[] = [];
  /** The Z typed for the point that is asked for: null for "no height", undefined while none is typed. */
  private typedHeight: number | null | undefined = undefined;
  /** The place clicked where shapes lie at several heights, until one is chosen (D28). */
  private choosing: HeightChoice | null = null;
  /** The height the last prompt's point got; undefined when that prompt asked for no corner. */
  private lastHeight: number | null | undefined = undefined;
  /** Whether the last point was picked with Alt held: a grip's stretch detaches then (§5.42). Reset by each prompt. */
  private altAnswered = false;
  /** How the last point was picked, for a command that reads Ctrl or a double-click; null for a typed point. */
  private lastPick: PickedWith | null = null;
  /** The one-off object snap for the next point (§5.39), typed or chosen; cleared when a point is answered. */
  once: SnapKind | 'none' | null = null;
  cursor: MeasureCursor | null = null;
  /**
   * The active user coordinate system (D37), which the page sets. Typed coordinates and turns are read in it, and ortho,
   * polar, tracking and the grid snap run along its axes.
   */
  ucs: Ucs = WORLD_UCS;
  /** Reads a typed length into drawing units, in the user's length unit (units D22); the page sets it. A plain number by default. */
  lengthEntry: (text: string) => number | null = typedNumber;

  /** Reads a typed area into drawing units squared, in the user's unit squared (surveying PRD D23); the page sets it. A plain number by default. */
  areaEntry: (text: string) => number | null = typedNumber;

  private typedLength(text: string): number | null {
    return this.lengthEntry(text);
  }

  /** The area the cursor stands for at an area prompt (`PointRequest.area`), for the page to show; null elsewhere and off the drawing. */
  liveArea(): number | null {
    const cursor = this.cursor?.point;
    return cursor === undefined ? null : (this.request?.area?.(cursor) ?? null);
  }
  /** Draw parallel's direction (D41): every point is held to the line through the previous one along it. */
  private lockDirection: Vec2 | null = null;
  /** The point a click holds on a shape (D1), until Enter places it; null while the cursor only hovers. */
  private held: Held | null = null;
  /** The end Extend holds (D19), until Enter places it; null while the cursor only hovers. */
  private extending: ExtendHold | null = null;
  /** The point a click holds on a free spot (point confirmation PRD D1), until Enter places it. */
  private asked: Asked | null = null;
  private turns = 0;
  /** The shape the last point was snapped to (S2). Reset by each prompt. */
  private lastSnap: PointSnap | null = null;
  /** The station under the hovering cursor, for the panel's live values; null off a shape. */
  private hovering: { readonly station: Station; readonly point: Vec2 } | null = null;
  /** The neighbours of the shape the cursor stays on. */
  private readonly finder = new StationFinder();
  /** The n of a typed `/n` (D16), for the one-off snap `division`. */
  private divisions = 0;
  /** The prompt awaiting an answer; null between prompts and once ended. */
  request: CommandRequest | null = null;
  /** The curve an object prompt would pick at the cursor, to highlight. */
  highlight: Draft | null = null;
  done = false;
  /** Settles when the command ends; rejects only on an error of the command's own, not on Escape. */
  readonly ended: Promise<void>;
  /**
   * Whether the command was given anything: an answer, a held point, a selection begun or one it took from before. One that
   * was not can start again elsewhere with nothing lost (§5.56, D84).
   */
  get given(): boolean {
    return this.answered || this.held !== null || this.extending !== null || this.asked !== null || this.choosing !== null || (this.request?.kind === 'select' && this.host.selection.size > 0);
  }
  private answered = false;
  private answer: ((value: unknown) => void) | null = null;
  private cancel: ((error: CommandCancelled) => void) | null = null;

  constructor(
    readonly id: string,
    run: CommandRun,
    private readonly host: CommandHost,
  ) {
    const ask = <T>(request: CommandRequest) =>
      new Promise<T>((resolve, reject) => {
        if (this.done) {
          reject(new CommandCancelled());
          return;
        }
        this.request = request;
        this.held = null;
        this.extending = null;
        this.asked = null;
        this.choosing = null;
        this.typedHeight = undefined;
        this.lastHeight = undefined;
        this.lastSnap = null;
        this.hovering = null;
        this.altAnswered = false;
        this.lastPick = null;
        this.answer = resolve as (value: unknown) => void;
        this.cancel = reject;
        host.changed();
      });
    const io: CommandIo = {
      point: (request) => ask({ ...request, kind: 'point' }),
      area: (request) => ask({ ...request, kind: 'point' }),
      distance: (request) => ask({ ...request, kind: 'distance' }),
      length: (request) => ask({ ...request, kind: 'distance' }),
      angle: (request) => ask({ ...request, kind: 'angle' }),
      count: (request) => ask({ ...request, kind: 'count' }),
      choice: (request) => ask({ ...request, kind: 'choice' }),
      text: (request) => ask({ ...request, kind: 'text' }),
      object: (request) => ask({ ...request, kind: 'object' }),
      select: (request) => {
        const described = (entities: SelectedEntity[]): Promise<SelectedEntity[]> =>
          host.describe === undefined || entities.length === 0 ? Promise.resolve(entities) : host.describe(entities).then(() => entities);
        // A source or a fresh gathering ignores what was selected before, and lets go of it (§5.38).
        if (request.single === true || request.fresh === true) host.selection.clear();
        // Noun-verb: what was selected before the command.
        else if (host.selection.size > 0 && !this.done) {
          const entities = host.selection.entities();
          host.selection.clear();
          this.answered = true;
          return described(entities);
        }
        const picked = ask<SelectedEntity[]>({ ...request, kind: 'select', enter: true });
        return host.describe === undefined ? picked : picked.then(described);
      },
      selected: () => host.selection.entities(),
      dialog: <T>(request: DialogRequest) => ask<T | null>({ ...request, kind: 'dialog' }),
      quickSelect: (request) => host.quickSelect?.(request) ?? Promise.resolve(0),
      draw: (name, drafts, end) => {
        const corners = this.corners.some(([, , height]) => height !== null) ? [...this.corners] : [];
        host.draw(name, drafts, [...this.linked], corners);
        const drawn = end ?? (drafts.length === 0 ? null : draftEnd(drafts[drafts.length - 1]));
        if (drawn === null) return;
        const height = heightsAlong([drawn.point], corners)[0] ?? null;
        host.last = height === null ? drawn : { ...drawn, height };
      },
      altHeld: () => this.altAnswered,
      picked: () => this.lastPick,
      snapped: () => this.lastSnap,
      height: () => this.lastHeight,
      continueFrom: ({ point, height }) => {
        this.corners.push([point[0], point[1], height ?? null]);
      },
      linkMode: () => this.linkMode,
      sourcesNear: (point, reach) => host.sourcesNear?.(point, reach) ?? [],
      plane: (name, draft) => host.plane?.(name, draft),
      modify: (name, entities, change) => host.modify(name, entities, change),
      outlines: (entities) => host.outlines?.(entities) ?? [],
      edgesNear: (entity) => host.edgesNear?.(entity) ?? [],
      undo: () => host.undo(),
      last: () => host.last,
      symbol: () => host.symbol ?? null,
      blocks: () => host.blocks?.() ?? [],
      blockOwner: () => host.blockOwner?.() ?? null,
      textStyles: () => host.textStyles?.() ?? [],
      currentTextStyle: () => host.currentTextStyle?.() ?? null,
      drawingScale: () => host.drawingScale?.() ?? null,
      unitsPerMetre: () => host.unitsPerMetre?.() ?? 1,
      fieldContext: () => host.fieldContext?.() ?? null,
      annotation: () => host.annotation?.() ?? null,
      annotationSpace: () => host.annotationSpace?.() ?? null,
      inModel: () => host.inModel?.() === true,
      offGridJoints: () => host.offGridJoints?.() ?? [],
      surveyPoints: () => host.surveyPoints?.() === true,
      say: (message) => host.say?.(message),
      update: (change) => {
        if (this.done || this.request?.kind !== 'choice') return;
        this.request = { ...this.request, ...change };
        host.updated?.();
      },
      autoroute: host.autoroute,
      findLines: host.findLines,
      apply: (op) => host.apply?.(op),
      ucs: () => this.ucs,
      lock: (direction) => {
        this.lockDirection = direction;
      },
    };
    // Started in a microtask, so the caller holds the session before its first prompt.
    this.ended = Promise.resolve()
      .then(() => run(io))
      .then(
        () => this.finish(),
        (error: unknown) => {
          this.finish();
          if (!(error instanceof CommandCancelled)) throw error;
        },
      );
  }

  hover(world: Vec2 | null, context: MeasureContext): void {
    const request = this.request;
    this.highlight = null;
    // A held point stays put while the mouse moves on (D17): the crosshair is the page's.
    if ((this.held !== null || this.extending !== null || this.asked !== null || this.choosing !== null) && request?.kind === 'point') return;
    this.hovering = null;
    if (world === null || request === null) {
      this.cursor = null;
      return;
    }
    if (request.kind === 'object') {
      this.highlight = this.pickObject(world, context)?.draft ?? null;
      this.cursor = { point: world, snap: null, closes: false };
      return;
    }
    if (request.kind === 'select') {
      this.cursor = { point: world, snap: null, closes: false };
      return;
    }
    this.cursor = this.locate(world, context);
    const station = this.stationAt(request, this.cursor, context);
    this.hovering = station === null ? null : { station, point: this.cursor.point };
  }

  /**
   * A click: the point at the snap within the aperture, or where it is; for a distance or an angle, the point's from
   * the base. An object prompt takes the curve under the cursor, and a click on nothing waits. A select prompt picks as
   * the selection's `click` does, in `keys.select` (it adds without), and a tap on nothing places a rectangle's corner
   * (§5.53). A count or a choice is typed only.
   */
  pick(world: Vec2, context: MeasureContext, keys: PickKeys = {}): void {
    const request = this.request;
    if (request === null) return;
    // A click beside the list of heights closes it, and takes the click that opened it back.
    if (this.choosing !== null) {
      this.releaseHeld();
      return;
    }
    const alt = keys.alt === true;
    switch (request.kind) {
      case 'object': {
        const picked = this.pickObject(world, context, true);
        if (picked !== null) this.respond({ ...picked, shift: keys.shift === true, double: keys.double === true });
        return;
      }
      case 'select': {
        if (request.single === true) {
          // One entity, at once; a click on nothing waits (§5.38).
          const picked = context.snaps.pickEntity(world, context.radius, context.drawn, context.hidden, context.edits);
          if (picked !== null) this.respond([picked]);
          return;
        }
        if (keys.lasso !== undefined) this.host.selection.lassoTap(world, context, keys.lasso, keys.select ?? 'add');
        else this.host.selection.click(world, context, keys.select ?? 'add', keys.touch === true);
        this.host.changed();
        return;
      }
      case 'count':
      case 'choice':
      case 'dialog':
      case 'text':
        return;
      default: {
        const cursor = this.locate(world, context);
        this.altAnswered = alt;
        this.lastPick = { ...keys, aperture: context.radius };
        // Extend's end (D19): a click holds it on its carrier, and the panel's boxes move it.
        const extend = request.kind === 'point' ? request.extend : undefined;
        if (extend !== undefined && keys.drag !== true) {
          const delta = extend.deltaOf(cursor.point);
          const point = extend.at(delta);
          if (point === null) return;
          this.extending = { delta, point, typed: null };
          this.cursor = { ...cursor, point };
          this.host.changed();
          return;
        }
        this.lastSnap = pointSnapOf(cursor.snap, context);
        // A plain spot on a shape holds the point for the panel's boxes; every other snap, and no snap, places it (D5).
        if (this.holds(request, cursor, keys, context)) {
          const station = this.stationAt(request, cursor, context);
          if (station !== null) {
            this.hold(request, cursor, station, context);
            return;
          }
        }
        // Point confirmation (D1): a free spot holds the point for its coordinates. The point a double click gives once more is no other one.
        if (this.asksAt(request, cursor, keys, context)) {
          if (keys.double !== true) this.askCoordinates(cursor);
          return;
        }
        // Linked mode shares a node at a vertex snapped to; Alt does the other mode for this point (§5.42).
        this.respondPoint(request, cursor.point, cursor.snap !== null && VERTEX_SNAPS.has(cursor.snap.kind) && this.linkMode !== alt);
      }
    }
  }

  /**
   * A drag at a select prompt (§5.37): left to right a window, right to left a crossing; its entities go in, toggle or
   * go out by `mode` (§5.53). False at any other prompt.
   */
  drag(from: Vec2, to: Vec2, context: MeasureContext, mode: Exclude<SelectionMode, 'replace'> = 'add'): boolean {
    if (this.request?.kind !== 'select') return false;
    // A source is picked, not windowed (§5.38).
    if (this.request.single === true) return true;
    this.host.selection.drag(from, to, context, mode);
    this.host.changed();
    return true;
  }

  /**
   * A freehand loop at a select prompt (docs/mercator_lasso_select_PRD.md, D7, D20): as `drag`, by window or crossing,
   * its entities go in, toggle or go out by `mode`. A `single` prompt ignores it, as it ignores a window. False at any
   * other prompt.
   */
  lasso(loop: readonly Vec2[], crossing: boolean, context: MeasureContext, mode: Exclude<SelectionMode, 'replace'> = 'add'): boolean {
    if (this.request?.kind !== 'select') return false;
    if (this.request.single === true) return true;
    this.host.selection.lasso(loop, crossing, context, mode);
    this.host.changed();
    return true;
  }

  /**
   * The check at a select prompt (lasso PRD D19): closes the finger's polygon, its entities going in by `mode`. False at
   * any other prompt, at a `single` one, or with fewer than three vertices.
   */
  closeLasso(context: MeasureContext, mode: Exclude<SelectionMode, 'replace'> = 'add'): boolean {
    if (this.request?.kind !== 'select' || this.request.single === true) return false;
    const closed = this.host.selection.closeLasso(context, mode);
    this.host.changed();
    return closed;
  }

  /** Enter, or a right click: the prompt's default, or the end of a prompt that allows it. True when it did. */
  enter(): boolean {
    const request = this.request;
    if (request === null || this.choosing !== null) return false;
    // A held point is what Enter places (D17).
    if (this.held !== null || this.extending !== null || this.asked !== null) return this.placeHeld();
    if (request.kind === 'select') {
      const entities = request.single === true ? [] : this.host.selection.entities();
      this.host.selection.clear();
      this.respond(entities);
      return true;
    }
    // A form is answered by its own buttons, not by Enter on the command line (§5.38).
    if (request.kind === 'dialog') return false;
    if (request.kind === 'text') {
      this.respond('');
      return true;
    }
    if (request.default !== undefined) {
      this.respond(request.default);
      return true;
    }
    if (request.entered !== undefined) {
      this.respond({ option: request.entered });
      return true;
    }
    if (request.enter !== true) return false;
    this.respond(null);
    return true;
  }

  /**
   * A line typed: empty is Enter, then an option's alias or key, then what the prompt takes: a point
   * (`parsePointEntry`); a number, or a point, for a distance; a bearing (read by `angle`), or a point, for an angle; a
   * whole number within bounds for a count. False when it is none of these: the prompt stays.
   */
  type(text: string, angle: (text: string) => number | null): boolean {
    const request = this.request;
    if (request === null) return false;
    const t = text.trim();
    if (t === '') return this.enter();
    if (request.kind === 'text') {
      this.respond(t);
      return true;
    }
    const upper = t.toUpperCase();
    const option = request.options?.find((o) => o.alias.toUpperCase() === upper || o.key.toUpperCase() === upper);
    if (option !== undefined) {
      this.respond(request.kind === 'choice' ? option.key : { option: option.key });
      return true;
    }
    // ALL at a select prompt: everything drawn; the prompt stays, so a window or a click can still take some out.
    if (request.kind === 'select' && request.single !== true && upper === 'ALL' && this.host.selectAll !== undefined) {
      this.host.selectAll();
      this.host.changed();
      return true;
    }
    // A snap named (END, MID, ...) applies to the point that follows (§5.39), at a prompt for a point or a length.
    if (request.kind === 'point' || request.kind === 'distance' || request.kind === 'angle') {
      const override = snapOverride(t);
      if (override !== null) {
        this.setOnce(override);
        // `/n` (D16) is the divisions snap for n.
        if (override === 'division') this.divisions = divisionOverride(t) ?? 0;
        return true;
      }
    }
    // At an area prompt a lone number is an area, in the user's unit squared; a point with a decimal comma is typed `x;y`. One that
    // is no area (zero, negative) is no point either, so the prompt stays.
    if (request.kind === 'point' && request.area !== undefined && !t.includes(';') && !t.startsWith('@')) {
      const area = this.areaEntry(t);
      if (area !== null && area > 0) {
        this.respond({ area });
        return true;
      }
      if (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) return false;
    }
    switch (request.kind) {
      case 'choice':
      case 'object':
      case 'select':
      case 'dialog':
        return false;
      case 'count': {
        const n = /^\d+$/.test(t) ? Number(t) : NaN;
        if (!Number.isInteger(n) || n < (request.min ?? 1) || n > (request.max ?? Number.MAX_SAFE_INTEGER)) return false;
        this.respond(n);
        return true;
      }
      case 'distance': {
        const n = this.typedLength(t);
        if (n !== null) {
          this.respond(n);
          return true;
        }
        break;
      }
      case 'angle': {
        const a = angle(t);
        if (a !== null) {
          // A bearing b is read as π/2 − b from +x; a turn typed as b is b counter-clockwise, which is π/2 − that.
          // Every typed angle is read in the system (D37): a turn from its X axis, a bearing from its Y axis.
          this.respond((request.turn === true ? Math.PI / 2 - a : a) + this.ucs.angle);
          return true;
        }
        break;
      }
    }
    // A number typed at Extend's end is Δ, the signed change (D4): the end is answered at once, Enter being the line's own.
    const extend = request.kind === 'point' ? request.extend : undefined;
    if (extend !== undefined && !t.includes(',') && typedNumber(t) !== null) {
      const at = extend.at(typedNumber(t) as number);
      if (at === null) return false;
      this.respondPoint(request, at);
      return true;
    }
    // A length typed at a held end runs along the held line (D40), towards the cursor, or the other way when negative.
    const length = request.kind === 'point' && request.hold !== undefined && request.from !== undefined && !t.includes(',') ? this.typedLength(t) : null;
    if (length !== null && request.from !== undefined && request.hold !== undefined) {
      const held = request.hold(this.cursor?.point ?? request.from);
      if (held !== null) {
        const toward = this.cursor === null ? 1 : Math.sign((this.cursor.point[0] - request.from[0]) * held.direction[0] + (this.cursor.point[1] - request.from[1]) * held.direction[1]) || 1;
        this.respond([request.from[0] + toward * length * held.direction[0], request.from[1] + toward * length * held.direction[1]]);
        return true;
      }
    }
    // A lone number at a start on a shape is the perpendicular distance D to the reference (D40, D10).
    if (request.kind === 'point' && request.stations !== undefined && !t.includes(',') && this.typedLength(t) !== null && this.typePerpendicular(request, this.typedLength(t) as number)) return true;
    // `x,y,z` (docs/mercator_leftovers_PRD.md D29): the third number is the height itself, also after `@`.
    const entry = this.takesHeight ? this.splitHeight(t) : { place: t };
    const point = parsePointEntry(entry.place, { last: request.from ?? null, cursor: this.cursor?.point ?? null, angle, ucs: this.ucs, length: this.lengthEntry });
    if (point === null) return false;
    if (entry.height !== undefined) this.typedHeight = entry.height;
    this.respondPoint(request, point);
    return true;
  }

  /** The place and the height of `x,y,z` or `x;y;z`; the text as it is when it has no third number. An empty third one is "no height". */
  private splitHeight(text: string): { readonly place: string; readonly height?: number | null } {
    const separator = text.includes(';') ? ';' : ',';
    const parts = text.split(separator);
    if (parts.length !== 3 || text.includes('<')) return { place: text };
    const height = this.heightEntry(parts[2]);
    return height === undefined ? { place: text } : { place: parts.slice(0, 2).join(separator), height };
  }

  /** A height as it is typed: null when it is empty, undefined when it is no number. A decimal comma is taken too. */
  private heightEntry(text: string): number | null | undefined {
    const t = text.trim();
    return t === '' ? null : (this.lengthEntry(t.replace(',', '.')) ?? undefined);
  }

  /** Whether the point that is asked for has a height: a corner, where what is drawn is measured (not on a sheet, not in a style drawing). */
  get takesHeight(): boolean {
    return this.request?.kind === 'point' && this.request.corner !== undefined && this.host.surveyPoints?.() === true;
  }

  /**
   * The Z box beside the cursor (docs/mercator_leftovers_PRD.md D29): the height the next point gets, and whether it was typed.
   * `several` where shapes lie at more than one height under the cursor, which the click asks about. Null when the prompt has none.
   */
  heightBox(): HeightBox | null {
    if (!this.takesHeight || this.choosing !== null) return null;
    if (this.typedHeight !== undefined) return { height: this.typedHeight, typed: true, several: false };
    // A point held on a shape, or one the cursor snaps to: anywhere else there is no shape to ask.
    const at = this.held?.point ?? this.asked?.point ?? (this.cursor !== null && this.cursor.snap !== null ? this.cursor.point : null);
    const there = at === null ? [] : this.heightsThere(at);
    if (there.length > 1) return { height: null, typed: false, several: true };
    return { height: there.length === 1 ? there[0].height : this.heightElsewhere(at), typed: false, several: false };
  }

  /** The Z box typed: an empty text is "no height". False when the text is no number; the box then keeps what it had. */
  typeHeight(text: string): boolean {
    if (!this.takesHeight) return false;
    const height = this.heightEntry(text);
    if (height === undefined) return false;
    this.typedHeight = height;
    return true;
  }

  /** Enter in the Z box with nothing else typed: a corner that stays where it is gets the height. False elsewhere: the click places the point. */
  placeHeight(): boolean {
    const request = this.request;
    if (request?.corner?.alone !== true || request.from === undefined || this.typedHeight === undefined || !this.takesHeight) return false;
    this.placeCorner(request, request.from, false);
    return true;
  }

  /** The heights to choose from after a click where shapes lie above each other (D28), and the place; null when nothing is asked. */
  heightChoice(): HeightChoice | null {
    return this.choosing;
  }

  /** One of the heights chosen: the click's point is placed at it. */
  chooseHeight(index: number): boolean {
    const choice = this.choosing;
    const chosen = choice?.heights[index];
    if (choice === null || chosen === undefined) return false;
    this.choosing = null;
    this.finishCorner(choice.point, chosen.height, choice.link);
    return true;
  }

  private heightsThere(at: Vec2): readonly PlaceHeight[] {
    return this.request?.corner?.takes === false ? [] : (this.host.heightsAt?.(at) ?? []);
  }

  /** The height where no shape has one: the prompt's own, that of this command's corner there (back at its start), or the corner's before it. */
  private heightElsewhere(at: Vec2 | null): number | null {
    const own = this.request?.corner?.height;
    if (own !== undefined) return own;
    const here = at === null ? undefined : this.corners.find((placed) => distance([placed[0], placed[1]], at) <= GEOMETRY_TOLERANCE);
    return (here ?? this.corners[this.corners.length - 1])?.[2] ?? null;
  }

  private placeCorner(request: CommandRequest, point: Vec2, link: boolean): void {
    if (this.typedHeight !== undefined) {
      this.finishCorner(point, this.typedHeight, link);
      return;
    }
    const heights = this.heightsThere(point);
    if (heights.length > 1) {
      this.choosing = { point, heights, link };
      this.cursor = { point, snap: this.cursor?.snap ?? null, closes: false };
      this.host.changed();
      return;
    }
    this.finishCorner(point, heights.length === 1 ? heights[0].height : this.heightElsewhere(point), link);
  }

  private finishCorner(point: Vec2, height: number | null, link: boolean): void {
    if (link) this.linked.push(height === null ? point : [point[0], point[1], height]);
    this.corners.push([point[0], point[1], height]);
    this.respond(point);
    this.lastHeight = height;
  }

  /**
   * Whether the prompt takes a point that is named by its number (`#123`, surveying PRD D6): where a point can be typed, and
   * where objects are chosen.
   */
  get takesPoint(): boolean {
    const request = this.request;
    return request !== null && (request.kind === 'point' || request.kind === 'distance' || request.kind === 'angle' || (request.kind === 'select' && request.single !== true));
  }

  /**
   * A survey point named by its number: where it is answers the prompt, at its own height (`null` for none), and "Select objects"
   * takes the point itself. A corner is linked to it, as one snapped to it is.
   */
  givePoint(at: Vec2, entity: SelectedEntity, height: number | null = null): boolean {
    const request = this.request;
    if (request === null || !this.takesPoint) return false;
    if (request.kind === 'select') {
      this.host.selection.apply([entity], 'add');
      this.host.changed();
    } else if (this.takesHeight) {
      if (this.typedHeight === undefined && height !== null) this.typedHeight = height;
      this.respondPoint(request, at, this.linkMode);
    } else this.respondPoint(request, at);
    return true;
  }

  /**
   * Ctrl at a prompt that cycles (Insert symbol's insertion point, styles PRD D27): answers the option `cycle`, which
   * the command takes as "the next one". False at any other prompt, where Ctrl does what it did.
   */
  cycle(): boolean {
    if (this.request?.cycle !== true) return false;
    this.respond({ option: 'cycle' });
    return true;
  }

  /** A copper layer chosen in the layer list, from the top: ROUTE goes on there (D40). False at a prompt that has no copper layer. */
  chooseCopper(copper: number): boolean {
    if (this.request?.copper === undefined) return false;
    this.respond({ option: `${COPPER_OPTION}${copper}` });
    return true;
  }

  /** A key pressed at a prompt whose options take one (`PointRequest.keys`). True when it answered. */
  key(key: string): boolean {
    const request = this.request;
    if (request === null || (request.keys !== true && request.review !== true)) return false;
    const option = request.options?.find(({ alias }) => alias.length === 1 && alias === key.toUpperCase());
    if (option === undefined) return false;
    this.respond(request.kind === 'choice' ? option.key : { option: option.key });
    return true;
  }

  /** Backspace: a prompt with an Undo option takes it (PLANE removes its last pick, as Pythagoras does). True when it did. */
  backspace(): boolean {
    const request = this.request;
    if (request?.kind !== 'point' || request.options?.some((o) => o.key === 'undo') !== true) return false;
    this.respond({ option: 'undo' });
    return true;
  }

  /** The form's answer (§5.38), or null when it is dismissed; false when no form is asked. */
  submit(value: unknown): boolean {
    if (this.request?.kind !== 'dialog') return false;
    this.respond(value);
    return true;
  }

  /** Escape: the command ends; at a select prompt, what it had picked is let go. */
  escape(): void {
    const cancel = this.cancel;
    if (this.request?.kind === 'select') this.host.selection.clear();
    this.answer = null;
    this.cancel = null;
    this.request = null;
    this.held = null;
    this.extending = null;
    this.asked = null;
    this.choosing = null;
    this.hovering = null;
    cancel?.(new CommandCancelled());
  }

  /** What the command would draw with its point at the cursor. */
  preview(): readonly Draft[] {
    const preview = this.request?.preview;
    const cursor = this.cursor;
    return preview === undefined || cursor === null ? [] : preview(cursor.point);
  }

  private respond(value: unknown): void {
    const answer = this.answer;
    if (answer === null) return;
    // Undo takes the last corner back, and its height with it.
    if (isOption(value, 'undo')) this.corners.pop();
    this.answered = true;
    this.answer = null;
    this.cancel = null;
    this.request = null;
    this.highlight = null;
    this.held = null;
    this.extending = null;
    this.asked = null;
    this.hovering = null;
    // A one-off snap serves the one point (§5.39); an option or an Enter answer is no point, but ends it too.
    this.once = null;
    this.divisions = 0;
    answer(value);
  }

  /**
   * The panel at the cursor (point-on-shape PRD D2, D11, D18): while the cursor is snapped on a shape with two
   * neighbouring points, or once a click holds a point (D1); null otherwise. The page reads it after each hover and pick.
   */
  panel(): PointPanel | null {
    const request = this.request;
    if (request?.kind !== 'point' || request.raw === true) return null;
    if (request.extend !== undefined) return this.extendPanel(request.extend);
    if (this.asked !== null) return this.coordinatePanel(request, this.asked);
    const held = this.held;
    if (held !== null) return this.panelOf(request, held.station, held.s, held.point, true, held.typed);
    const hovering = this.hovering;
    if (hovering === null) return null;
    return this.panelOf(request, hovering.station, hovering.station.sOfPoint(hovering.point), hovering.point, false, null);
  }

  /**
   * A box typed while a point is held (D17): the point moves to where the box says, and the other boxes follow. Nothing
   * is placed. False when nothing is held, the box is disabled, or the text gives no point (the page marks the box).
   */
  typePanel(field: PanelField, text: string): boolean {
    const held = this.held;
    const request = this.request;
    if (request?.kind === 'point' && request.extend !== undefined) return this.typeExtend(request.extend, field, text);
    if (this.asked !== null && request !== null) return this.typeCoordinate(request, this.asked, field, text);
    if (held === null || request === null) return false;
    const value = this.typedLength(text.trim());
    if (value === null) return false;
    const s = this.placeOf(request, held.station, held.s, held.point, field, value);
    const point = s === null ? null : held.station.pointAt(s);
    if (s === null || point === null) return false;
    held.s = s;
    held.point = point;
    held.typed = field;
    this.cursor = { point, snap: null, closes: false };
    this.host.changed();
    return true;
  }

  /**
   * Enter, or the panel's OK (D17): places the held point as the prompt's answer. `split` (Ctrl+Enter, or Split on touch,
   * at a prompt whose panel `splits`, D15) also splits the shape there. False when nothing is held.
   */
  placeHeld(options: { readonly split?: boolean } = {}): boolean {
    if (this.choosing !== null) return false;
    const held = this.held;
    const request = this.request;
    if (request !== null && this.extending !== null) {
      this.respondPoint(request, this.extending.point);
      return true;
    }
    if (request !== null && this.asked !== null) {
      const { point } = this.asked;
      this.respondPoint(request, point);
      this.host.placed?.(point);
      return true;
    }
    if (held === null || request === null) return false;
    // Both pieces keep their properties: the kernel's break at one point (BREAK's `@0,0`) does that.
    if (options.split === true && request.splits === true && held.entity !== null) {
      this.host.modify('break', [held.entity], { kind: 'kernel', op: { op: 'break', first: held.point, second: held.point } });
    }
    this.lastSnap = held.snap;
    this.respondPoint(request, held.point);
    return true;
  }

  /**
   * Escape while a point is held (D17), or while a height is asked for it: lets it go; the prompt stays and the cursor hovers
   * again. False when nothing is held: the page's Escape then ends the command, as before.
   */
  releaseHeld(): boolean {
    if (this.choosing !== null) {
      this.choosing = null;
      this.host.changed();
      return true;
    }
    if (this.extending !== null) {
      this.extending = null;
      this.host.changed();
      return true;
    }
    if (this.held === null && this.asked === null) return false;
    this.held = null;
    this.asked = null;
    this.host.changed();
    return true;
  }

  /**
   * Whether a click at this cursor holds the point (D1, D5): a point request, not `raw`, not a drag's release (D14), not held
   * to a line, with "Confirm a point on a shape" on (D6), and the cursor at the plain `nearest` snap of a shape. Every
   * other snap places at once.
   */
  private holds(request: CommandRequest, cursor: MeasureCursor, keys: PickKeys, context: MeasureContext): boolean {
    return (
      request.kind === 'point' &&
      request.raw !== true &&
      request.hold === undefined &&
      request.constrain === undefined &&
      this.lockDirection === null &&
      keys.drag !== true &&
      context.input?.settings.confirm !== false &&
      cursor.snap?.kind === 'nearest' &&
      cursor.snap.on !== undefined
    );
  }

  private hold(request: CommandRequest, cursor: MeasureCursor, station: Station, context: MeasureContext): void {
    const on = cursor.snap?.on;
    const entity = request.splits === true && on !== undefined ? { handle: on.id, cell: context.snaps.cellOf(on.id, context.drawn, context.edits) ?? null } : null;
    this.asked = null;
    this.held = { station, s: station.sOfPoint(cursor.point), point: cursor.point, typed: null, entity, snap: pointSnapOf(cursor.snap ?? null, context) };
    this.cursor = cursor;
    this.hovering = null;
    this.host.changed();
  }

  /**
   * Whether a click at this cursor asks for the point's coordinates (docs/mercator_point_confirmation_PRD.md D4, D5): point confirmation is
   * on, no object snap took the click, and the prompt takes the point where it is. A prompt that puts it on a line or a grid of its own
   * would move what is typed, and at an area prompt a number is an area.
   */
  private asksAt(request: CommandRequest, cursor: MeasureCursor, keys: PickKeys, context: MeasureContext): boolean {
    return (
      context.input?.settings.coords === true &&
      cursor.snap === null &&
      request.kind === 'point' &&
      request.raw !== true &&
      request.indicates !== true &&
      request.hold === undefined &&
      request.constrain === undefined &&
      request.area === undefined &&
      this.lockDirection === null &&
      keys.drag !== true
    );
  }

  private askCoordinates(cursor: MeasureCursor): void {
    const { point } = cursor;
    this.held = null;
    this.turns += 1;
    this.asked = { click: point, turn: this.turns, point, local: toUcs(this.ucs, point), toward: point, typed: new Set() };
    this.cursor = cursor;
    this.hovering = null;
    this.host.changed();
  }

  /** The panel of a point held on a free spot: X and Y in the active system, and its length from the last point (D2, D6, D12). */
  private coordinatePanel(request: CommandRequest, asked: Asked): PointPanel {
    const { point, local, typed } = asked;
    const fields: PanelFieldState[] = [
      { field: 'x', value: local[0], enabled: true, typed: typed.has('x') },
      { field: 'y', value: local[1], enabled: true, typed: typed.has('y') },
    ];
    // From the last point to itself there is no direction for a length.
    if (request.from !== undefined) fields.push({ field: 'length', value: distance(request.from, point), enabled: distance(request.from, asked.toward) > GEOMETRY_TOLERANCE, typed: typed.has('length') });
    return { held: true, point, near: point, far: point, fields, first: 'x', legs: [[], []], splits: false, free: true, anchor: asked.click, turn: asked.turn };
  }

  /** A box typed while a free spot is held: a coordinate puts the point there, a length along its direction from the last point (D12). */
  private typeCoordinate(request: CommandRequest, asked: Asked, field: PanelField, text: string): boolean {
    const value = this.typedLength(text.trim());
    if (value === null) return false;
    if (field === 'x' || field === 'y') {
      asked.local = field === 'x' ? [value, asked.local[1]] : [asked.local[0], value];
      asked.point = fromUcs(this.ucs, asked.local);
      asked.toward = asked.point;
      asked.typed = new Set([...asked.typed, field].filter((one) => one !== 'length'));
    } else if (field === 'length' && request.from !== undefined && value > GEOMETRY_TOLERANCE) {
      const reach = distance(request.from, asked.toward);
      if (reach <= GEOMETRY_TOLERANCE) return false;
      const [x, y] = request.from;
      asked.point = [x + ((asked.toward[0] - x) * value) / reach, y + ((asked.toward[1] - y) * value) / reach];
      asked.local = toUcs(this.ucs, asked.point);
      asked.typed = new Set<PanelField>(['length']);
    } else return false;
    this.cursor = { point: asked.point, snap: null, closes: false };
    this.host.changed();
    return true;
  }

  /** The station of the shape a snap lies on (S2), at a point prompt; none for a centre, which is off the curve. */
  private stationAt(request: CommandRequest, cursor: MeasureCursor, context: MeasureContext): Station | null {
    if (request.kind !== 'point' || request.raw === true) return null;
    const snap = cursor.snap;
    if (snap?.on === undefined || snap.kind === 'center') return null;
    return this.finder.stationFor(snap.on, cursor.point, context);
  }

  /** `/n` (D16): the nearest division point of the hovered shape, within the aperture; null when there is none. */
  private divisionSnap(world: Vec2, context: MeasureContext): SnapResult | null {
    const n = this.divisions;
    if (n < MIN_DIVISIONS) return null;
    const hit = context.snaps.snap(world, context.radius, { kinds: NEAREST_ONLY }, context.drawn, context.snapHidden, context.edits);
    if (hit?.on === undefined) return null;
    const station = this.finder.stationFor(hit.on, hit.point, context);
    if (station === null) return null;
    let best: Vec2 | null = null;
    let bestDistance = context.radius;
    for (const point of station.divisions(n)) {
      const d = distance(point, world);
      if (d <= bestDistance) {
        best = point;
        bestDistance = d;
      }
    }
    return best === null ? null : { kind: 'division', point: best, ids: hit.ids, distance: bestDistance, on: hit.on };
  }

  /** A lone number typed at PERP's or PAR's start (D40): the perpendicular distance, the point placed at once. */
  private typePerpendicular(request: CommandRequest, value: number): boolean {
    const held = this.held;
    const station = held?.station ?? this.hovering?.station;
    const point = held?.point ?? this.hovering?.point;
    if (station === undefined || point === undefined) return false;
    const s = this.placeOf(request, station, held?.s ?? station.sOfPoint(point), point, 'perpendicular', value);
    const placed = s === null ? null : station.pointAt(s);
    if (placed === null) return false;
    this.respondPoint(request, placed);
    return true;
  }

  /** Where a box typed puts the point on the station's curve, as its place `s`; null where the box gives no point. */
  private placeOf(request: CommandRequest, station: Station, s: number, point: Vec2, field: PanelField, value: number): number | null {
    if (!Number.isFinite(value)) return null;
    switch (field) {
      case 'near':
        return station.sOfNear(value);
      case 'far':
        return station.sOfFar(value);
      case 'perpendicular':
        return request.stations === undefined ? null : solvePerpendicular(station, request.stations.reference, value, point, s);
      case 'length':
        return request.stations !== undefined || request.from === undefined ? null : solveLength(station, request.from, value, point, s);
      case 'delta':
      case 'total':
      case 'x':
      case 'y':
        return null;
    }
  }

  /** Extend's panel (D19): the held end, or the end at the cursor, with its Δ and L. Null when the cursor gives no end. */
  private extendPanel(extend: ExtendRequest): PointPanel | null {
    const held = this.extending;
    let delta: number;
    let point: Vec2;
    if (held !== null) ({ delta, point } = held);
    else {
      const cursor = this.cursor?.point;
      if (cursor === undefined) return null;
      delta = extend.deltaOf(cursor);
      const at = extend.at(delta);
      if (at === null) return null;
      point = at;
    }
    const fields: PanelFieldState[] = [
      { field: 'delta', value: delta, enabled: true, typed: held?.typed === 'delta' },
      { field: 'total', value: extend.length + delta, enabled: true, typed: held?.typed === 'total' },
    ];
    return { held: held !== null, point, near: extend.end, far: extend.fixed, fields, first: 'delta', legs: [[extend.end, point], [point, extend.fixed]], splits: false };
  }

  /** A box of Extend's panel typed (D19): the end moves, and the other box follows. False when the text gives no end. */
  private typeExtend(extend: ExtendRequest, field: PanelField, text: string): boolean {
    if (field !== 'delta' && field !== 'total') return false;
    const value = typedNumber(text.trim());
    if (value === null) return false;
    const delta = field === 'delta' ? value : value - extend.length;
    const point = extend.at(delta);
    if (point === null) return false;
    this.extending = { delta, point, typed: field };
    this.cursor = { point, snap: null, closes: false };
    this.host.changed();
    return true;
  }

  private panelOf(request: CommandRequest, station: Station, s: number, point: Vec2, held: boolean, typed: PanelField | null): PointPanel {
    const fields: PanelFieldState[] = [];
    let first: PanelField = 'near';
    const reference = request.stations?.reference;
    if (reference !== undefined) {
      const enabled = canSetPerpendicular(station.track, reference);
      fields.push({ field: 'perpendicular', value: perpendicularDistance(reference, point), enabled, typed: typed === 'perpendicular' });
      if (enabled) first = 'perpendicular';
    }
    fields.push({ field: 'near', value: station.nearValue(s), enabled: true, typed: typed === 'near' });
    fields.push({ field: 'far', value: station.farValue(s), enabled: true, typed: typed === 'far' });
    if (reference === undefined && request.from !== undefined) fields.push({ field: 'length', value: distance(request.from, point), enabled: true, typed: typed === 'length' });
    return { held, point, near: station.near, far: station.far, fields, first, legs: station.legs(s), splits: request.splits === true };
  }

  /** A request's line: its `constrain`, or the line `hold` gives for the point. */
  private constrainOf(request: CommandRequest): ((point: Vec2) => Vec2) | undefined {
    const hold = request.hold;
    if (hold === undefined) return request.constrain;
    return (point) => {
      const line = hold(point);
      return line === null ? point : projectOnLine(point, line.point, [line.point[0] + line.direction[0], line.point[1] + line.direction[1]]);
    };
  }

  /**
   * A point given: itself (held to the request's line), or its distance or direction from the base. `link`: it was snapped to a
   * vertex, which linked mode shares (§5.42).
   */
  private respondPoint(request: CommandRequest, given: Vec2, link = false): void {
    const point = this.constrainOf(request)?.(given) ?? given;
    const from = request.from;
    if (this.takesHeight) {
      this.placeCorner(request, point, link);
      return;
    }
    if (link) this.linked.push(given);
    if (request.kind === 'distance' && from !== undefined) this.respond(distance(from, point));
    else if (request.kind === 'angle' && from !== undefined) this.respond(angleOf(sub(point, from)));
    else this.respond(point);
  }

  private finish(): void {
    this.done = true;
    this.request = null;
    this.answer = null;
    this.cancel = null;
    this.cursor = null;
    this.highlight = null;
    this.host.changed();
  }

  private locate(world: Vec2, context: MeasureContext): MeasureCursor {
    const from = this.request?.from;
    const once = this.once;
    // A one-off snap (§5.39) runs even with OSNAP off, and is the only one that runs; `none` suppresses them once.
    const found = this.request?.raw === true ? false : once === null ? this.snapping : once !== 'none';
    // The on-shape position (`nearest`) is offered at a point prompt while "Confirm a point on a shape" is on, even where the
    // running snaps leave it out (point-on-shape PRD D21): it is the fallback every exact snap outranks.
    const running = context.input?.kinds ?? null;
    const confirms = this.request?.kind === 'point' && this.request.raw !== true && context.input?.settings.confirm !== false;
    const kinds = running !== null && confirms && !running.has('nearest') ? new Set<SnapKind>([...running, 'nearest']) : running;
    const index = once === 'extension' || once === 'parallel' || once === 'none' || once === 'division' ? null : once !== null ? new Set<SnapKind>([once]) : kinds;
    const options: SnapOptions = {
      ...(from === undefined ? {} : { from }),
      ...(index === null ? {} : { kinds: index }),
      // D22: while the switch is on, a curve gives its distances; the centre snaps near the centre alone. A typed CEN keeps
      // AutoCAD's centre from the curve for its point.
      ...(confirms && once === null ? { centerFromCurve: false } : {}),
    };
    // `/n` (D16): only the hovered shape's division points.
    const snap = !found
      ? null
      : once === 'division'
        ? this.divisionSnap(world, context)
        : once === 'extension' || once === 'parallel'
          ? null
          : context.snaps.snap(world, context.radius, options, context.drawn, context.snapHidden, context.edits);
    let point = snap?.point ?? world;
    let resolved: ResolvedCursor | null = null;
    if (context.input !== undefined) {
      const { settings } = context.input;
      resolved = resolveCursor({
        cursor: world,
        ...(from === undefined ? {} : { from }),
        snap,
        settings: {
          ...settings,
          // EXT and PAR are object snaps: off with OSNAP, unless typed for this point.
          extension: once === 'extension' || (once === null && this.snapping && settings.extension),
          parallel: once === 'parallel' || (once === null && this.snapping && settings.parallel),
          otrack: once === null && settings.otrack,
          // The session knows the system and the lock (D37, D41); the page's settings carry World and none.
          ucs: this.ucs,
          lock: this.lockDirection ?? settings.lock,
        },
        acquired: context.input.acquired,
        pixels: context.input.pixels,
      });
      point = resolved.point;
    }
    const guide = resolved?.guide ?? null;
    const request = this.request;
    const constrain = request === null ? undefined : this.constrainOf(request);
    if (constrain === undefined) return { point, snap, closes: false, guide };
    // Held to its line, the point keeps its snap only where the snap lies on the line.
    const held = constrain(point);
    const keeps = distance(held, point) <= GEOMETRY_TOLERANCE ? snap : null;
    if (request?.meets === true && request.hold !== undefined) {
      // A snap elsewhere on the line (an end, say) is the user's choice; one at the meeting is the meeting.
      const meeting = this.meeting(request.hold(point), held, request.from, context);
      if (meeting !== null && (keeps === null || distance(meeting.point, keeps.point) <= GEOMETRY_TOLERANCE)) return { point: meeting.point, snap: meeting, closes: false, guide };
    }
    return { point: held, snap: keeps, closes: false, guide };
  }

  /**
   * Where a held line meets the curve nearest to where the cursor holds it (D40): an intersection snap the page marks, or
   * null when no curve is near, the line misses it, or it meets it only at its own start.
   */
  private meeting(line: HeldLine | null, held: Vec2, start: Vec2 | undefined, context: MeasureContext): SnapResult | null {
    if (line === null) return null;
    const picked = context.snaps.pickObject(held, context.radius, context.drawn, context.hidden, context.edits);
    if (picked === null) return null;
    const hit = meetsCurve(line.point, line.direction, picked.primitive, held);
    if (hit === null || distance(hit, held) > 2 * context.radius) return null;
    if (start !== undefined && distance(hit, start) <= GEOMETRY_TOLERANCE) return null;
    return { kind: 'intersection', point: hit, ids: [picked.id], distance: distance(hit, held) };
  }

  /**
   * A one-off object snap for the next point (§5.39): typed (`END`) or chosen from Shift + right click. It lasts until
   * a point is answered; `none` turns the running snaps off for that point.
   */
  setOnce(kind: SnapKind | 'none' | null): void {
    this.once = kind;
    if (kind !== 'division') this.divisions = 0;
    this.host.changed();
  }

  /** The curve under the cursor; with `full` (a click) the entity's whole chain too (S2). */
  private pickObject(world: Vec2, context: MeasureContext, full = false): PickedObject | null {
    const picked = context.snaps.pickObject(world, context.radius, context.drawn, context.hidden, context.edits);
    if (picked === null) return this.request?.points === true ? this.pickPointEntity(world, context) : null;
    const p = picked.primitive;
    const cell = context.snaps.cellOf(picked.id, context.drawn, context.edits) ?? null;
    const shape = full ? chainOf(context.snaps.primitivesByEntity(new Set([picked.id]), context.drawn, context.edits, context.snapHidden).get(picked.id) ?? []) : undefined;
    const extra = shape === undefined ? {} : { shape };
    if (p.k === 'segment') {
      return { id: picked.id, curve: { kind: 'line', a: p.a, b: p.b }, point: picked.point, draft: { kind: 'line', from: p.a, to: p.b }, cell, shift: false, ...extra };
    }
    return {
      id: picked.id,
      curve: { kind: 'circle', center: p.c, radius: p.r },
      point: picked.point,
      draft: p.full ? { kind: 'circle', center: p.c, radius: p.r } : { kind: 'arc', center: p.c, radius: p.r, start: p.start, end: p.end },
      cell,
      shift: false,
      ...extra,
    };
  }

  /** A POINT entity under the cursor, for a prompt that takes one (Connect's first object, D2). */
  private pickPointEntity(world: Vec2, context: MeasureContext): PickedObject | null {
    const hit = context.snaps.snap(world, context.radius, { kinds: new Set<SnapKind>(['node']) }, context.drawn, context.snapHidden, context.edits);
    if (hit === null) return null;
    const id = hit.ids[0];
    return {
      id,
      curve: { kind: 'circle', center: hit.point, radius: 0 },
      point: hit.point,
      draft: { kind: 'point', at: hit.point },
      cell: context.snaps.cellOf(id, context.drawn, context.edits) ?? null,
      shift: false,
      onPoint: true,
    };
  }
}

/** A number typed at a distance prompt: a decimal point or a decimal comma, since a lone number is no point here. */
function typedNumber(text: string): number | null {
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(text)) return null;
  return Number(text.replace(',', '.'));
}

/** Steps a full turn takes in a preview's arcs. */
const STEPS_PER_TURN = 64;

// The points of an arc from `start`, counter-clockwise by `sweep` (clockwise when negative), the ends included.
function arcPoints(center: Vec2, radius: number, start: number, sweep: number): Vec2[] {
  const steps = Math.max(1, Math.ceil((STEPS_PER_TURN * Math.abs(sweep)) / (2 * Math.PI)));
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps;
    points.push([center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)]);
  }
  return points;
}

/**
 * The preview's outlines (§5.34): each draft as polylines in drawing units, arcs and ellipses in 64 steps a turn. A ray and a
 * construction line reach `reach` from their point, past the view when the page gives its size.
 */
export function previewOutlines(drafts: readonly Draft[], reach: number): Vec2[][] {
  const outlines: Vec2[][] = [];
  for (const draft of drafts) {
    switch (draft.kind) {
      case 'point':
        outlines.push([draft.at]);
        break;
      case 'line':
        outlines.push([draft.from, draft.to]);
        break;
      case 'circle':
        outlines.push(arcPoints(draft.center, draft.radius, 0, 2 * Math.PI));
        break;
      case 'arc': {
        let sweep = draft.end - draft.start;
        while (sweep <= 0) sweep += 2 * Math.PI;
        outlines.push(arcPoints(draft.center, draft.radius, draft.start, sweep));
        break;
      }
      case 'polyline': {
        const vertices = draft.vertices;
        const points: Vec2[] = [];
        const segments = draft.closed ? vertices.length : vertices.length - 1;
        for (let i = 0; i < segments; i++) {
          const [ax, ay, bulge] = vertices[i];
          const [bx, by] = vertices[(i + 1) % vertices.length];
          if (i === 0) points.push([ax, ay]);
          if (bulge === 0) {
            points.push([bx, by]);
            continue;
          }
          // The arc through both ends: its sweep is 4·atan(bulge), its centre off the chord's middle.
          const sweep = 4 * Math.atan(bulge);
          const chord = Math.hypot(bx - ax, by - ay);
          const radius = chord / (2 * Math.sin(Math.abs(sweep) / 2));
          const towards = (chord / 2) / Math.tan(sweep / 2);
          const cx = (ax + bx) / 2 - (towards * (by - ay)) / chord;
          const cy = (ay + by) / 2 + (towards * (bx - ax)) / chord;
          const start = Math.atan2(ay - cy, ax - cx);
          points.push(...arcPoints([cx, cy], radius, start, sweep).slice(1));
        }
        if (points.length === 0 && vertices.length > 0) points.push([vertices[0][0], vertices[0][1]]);
        outlines.push(points);
        break;
      }
      case 'ray': {
        const [ux, uy] = unit(draft.direction);
        outlines.push([draft.from, [draft.from[0] + ux * reach, draft.from[1] + uy * reach]]);
        break;
      }
      case 'xline': {
        const [ux, uy] = unit(draft.direction);
        const [x, y] = draft.through;
        outlines.push([
          [x - ux * reach, y - uy * reach],
          [x + ux * reach, y + uy * reach],
        ]);
        break;
      }
      case 'ellipse':
        outlines.push(ellipseOutline(draft.center, draft.major, draft.ratio, draft.start, draft.end));
        break;
      case 'spline':
        outlines.push(splinePreview(draft.fit, draft.closed));
        break;
      case 'face':
        outlines.push([...draft.corners, ...draft.corners.slice(0, 1)].map(([x, y]): Vec2 => [x, y]));
        break;
    }
  }
  return outlines;
}

/** A spline's outline; a preview never fails, so fit points no spline goes through (a repeated one) give their polyline. */
function splinePreview(fit: readonly (readonly [number, number])[], closed: boolean): Vec2[] {
  try {
    return splineOutline(fit, closed);
  } catch {
    return fit.map((p): Vec2 => [p[0], p[1]]);
  }
}

function unit(direction: readonly [number, number]): Vec2 {
  const length = Math.hypot(direction[0], direction[1]);
  return length > 0 ? [direction[0] / length, direction[1] / length] : [1, 0];
}
