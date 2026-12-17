import type { Tile } from '@mintplayer/mercator-render';
import type {
  AttributeSpec,
  AttributeTable,
  BlockInfo,
  BoardStack,
  PackedSnaps,
  PageSetup,
  PcbRulesSettings,
  PinOffGrid,
  SelectedEntity,
  TemplateText,
  TextStyleSpec,
  TitleBlockCandidate,
  RouteBoard,
  TrayChoice,
} from '@mintplayer/mercator-snap';
import type { ReplacedFont } from '@mintplayer/mercator-text';

// What the page and the worker say to each other about blocks, attributes, text styles and fonts (annotation PRD M2, M3, M6).
// The changes themselves travel as `modify` requests (`kind: 'block' | 'attribute' | 'textStyle'`); this is the rest: the questions
// the dialogs ask, and what the worker tells without being asked.

/** What the commands and dialogs know of the drawing, kept current by the worker after every change. */
export interface AnnotationFacts {
  /** The blocks a user inserts, with their attribute definitions. `uses` is null: a drawing is partly in memory, the worker counts when asked. */
  readonly blocks: readonly BlockInfo[];
  readonly textStyles: readonly TextStyleSpec[];
  readonly currentTextStyle: string | null;
}

export type AnnotationQuery =
  /** The one ATTDEF as the dialog's form holds it. */
  | { readonly kind: 'definition'; readonly handle: string }
  /** The values of one insert's attributes. */
  | { readonly kind: 'insertValues'; readonly handle: string }
  /** EATTEXT: the values of every insert of a block, in every cell. */
  | { readonly kind: 'attributeTable'; readonly block: string }
  /** The texts of the selected shapes, with a proposed attribute name each. */
  | { readonly kind: 'sheetTexts'; readonly entities: readonly SelectedEntity[] }
  /** The texts a sheet's template can empty (sheets PRD D24): the sheet is named by its layout block's handle. */
  | { readonly kind: 'templateTexts'; readonly owner: string }
  /** The page setup of every sheet, by name: the setup form starts from the paper the chosen sheet has (annotation PRD D10). */
  | { readonly kind: 'pageSetups' }
  /** A symbol's pins and which of them have their free end off the 50 mil grid (PCB PRD §5.4 L6): the owner's model space. */
  | { readonly kind: 'pcbPins'; readonly owner: string }
  /** ERC (PCB PRD §5.5 C7): the design's markers, over every sheet. */
  | { readonly kind: 'pcbErc' }
  /** C9: the design's components, and its blocks' names. */
  | { readonly kind: 'pcbComponents' }
  /** C9: a sheet's wire ends that touch nothing, drawn red. */
  | { readonly kind: 'pcbDangling'; readonly owner: string }
  /** C9, "Save to library": a component's blocks as part drawings. */
  | { readonly kind: 'pcbExport'; readonly libraryId: string }
  /** §5.6 B2: the board's state: frozen or not, the changes that wait, and the unplaced tray. */
  | { readonly kind: 'pcbBoard' }
  /** §5.6 B2: a tray part for PLACEBOARD, with its footprint's outline; null when it is placed already. */
  | { readonly kind: 'pcbTray'; readonly part: number | null }
  /** §5.6 B1: the board's stack, for BOARDSETUP; null when the drawing is no design. */
  | { readonly kind: 'pcbStack' }
  /** §5.6 B4, B6: the ratsnest and the pours' fills, for the board's overlay. */
  | { readonly kind: 'pcbBoardView' }
  /** §5.6 B5: the board as ROUTE and DRAG take it. */
  | { readonly kind: 'pcbRouteBoard' }
  /** §5.6 B3: what the selection in `owner` names on every side. */
  | { readonly kind: 'pcbProbe'; readonly owner: string; readonly handles: readonly string[] }
  /** §5.6 B6, B7: the rules, the nets and the copper layers, for RULES and ZONE. */
  | { readonly kind: 'pcbRules' };

/** A design's copy of a library component (PCB PRD §5.5 C9). */
export interface PcbComponentFacts {
  readonly id: number;
  readonly libraryId: string;
  /** The library component's ModifiedAt when the design copied it. */
  readonly libraryModified: string;
  readonly name: string;
  readonly changedLocally: boolean;
}

/** A part waiting in the unplaced tray (§5.6 B2): its designator, its component's name and its footprint. */
export interface PcbTrayPart {
  readonly part: number;
  readonly designator: string;
  readonly component: string;
  readonly footprint: string;
}

/** The board's state for the page (§5.6 B2, D4): whether the sync is frozen, how many changes wait, and the tray. */
export interface PcbBoardState {
  readonly frozen: boolean;
  readonly pending: number;
  readonly unplaced: readonly PcbTrayPart[];
  /** §5.6 B9 (D10): the board's grid in mm, the unit it was chosen in, and the unit the design shows its lengths in. */
  readonly grid: number;
  readonly gridUnit: string;
  readonly displayUnit: string;
}

/** The board's overlay (§5.6 B4, B6): the ratsnest's links (x0, y0, x1, y1 runs) and each pour's fill as loops, by copper layer. */
export interface PcbBoardView {
  readonly copperCount: number;
  readonly ratsnest: readonly number[];
  readonly fills: readonly { readonly copper: number; readonly net: number; readonly loops: readonly (readonly number[])[] }[];
}

/** Marks a probe draws in one space: runs (x0, y0, x1, y1) and dots (x, y, radius). */
export interface PcbProbeMarks {
  readonly segments: readonly number[];
  readonly dots: readonly number[];
}

/** A cross-probe (§5.6 B3): the parts and nets a selection names, drawn on the board and on each sheet (by its layout block). */
export interface PcbProbe {
  readonly board: PcbProbeMarks;
  readonly sheets: readonly (PcbProbeMarks & { readonly owner: string })[];
  readonly parts: readonly number[];
  readonly nets: readonly string[];
}

/** What RULES and ZONE show (§5.6 B6, B7): the rules as they are, the nets and the copper layers from the top. */
export interface PcbRulesFacts {
  readonly settings: PcbRulesSettings;
  readonly nets: readonly { readonly id: number; readonly name: string }[];
  readonly copper: readonly { readonly copper: number; readonly name: string }[];
  /** The current copper layer (the layer list's current one), which a new zone takes; the top when another layer is current. */
  readonly layer: number;
}

/** A block of a design's component written out as a part drawing (DXF), for "Save to library". */
export interface PcbPartExport {
  readonly block: string;
  readonly kind: 'PcbSymbol' | 'PcbFootprint';
  /** The gate a symbol is of; empty for a footprint. */
  readonly gate: string;
  /** A footprint's place among the component's footprints (the library's packages that have one, in order); a symbol's gate's place. */
  readonly index: number;
  readonly dxf: Uint8Array | string;
}

/** One ERC marker (PCB PRD §5.5 C7): its rule, where it is, the shapes it is about, and the reason it is excluded, if it is. */
export interface PcbMarker {
  readonly code: string;
  readonly severity: 'error' | 'warning';
  /** The sheet's name; empty for a marker on no sheet (a part with no pins). */
  readonly sheet: string;
  /** The sheet's layout block, by handle. */
  readonly owner: string | null;
  readonly x: number;
  readonly y: number;
  readonly args: readonly string[];
  readonly handles: readonly string[];
  /** What the design's exclusions name it by. */
  readonly key: string;
  readonly excluded: string | null;
}

/** One attribute of an insert, for the values form. */
export interface InsertValue {
  readonly tag: string;
  readonly prompt: string;
  readonly value: string;
}

export type AnnotationAnswer =
  | { readonly kind: 'definition'; readonly spec: AttributeSpec | null }
  | { readonly kind: 'insertValues'; readonly block: string | null; readonly values: readonly InsertValue[] }
  | { readonly kind: 'attributeTable'; readonly table: AttributeTable | null }
  | { readonly kind: 'sheetTexts'; readonly candidates: readonly TitleBlockCandidate[] }
  | { readonly kind: 'templateTexts'; readonly sheet: string | null; readonly texts: readonly TemplateText[] }
  | { readonly kind: 'pageSetups'; readonly setups: Readonly<Record<string, PageSetup>> }
  | { readonly kind: 'pcbPins'; readonly total: number; readonly off: readonly PinOffGrid[] }
  | { readonly kind: 'pcbErc'; readonly markers: readonly PcbMarker[] }
  | { readonly kind: 'pcbComponents'; readonly components: readonly PcbComponentFacts[]; readonly blocks: readonly string[] }
  | { readonly kind: 'pcbDangling'; readonly owner: string; readonly ends: readonly (readonly [number, number])[] }
  | { readonly kind: 'pcbExport'; readonly parts: readonly PcbPartExport[] }
  | { readonly kind: 'pcbBoard'; readonly state: PcbBoardState }
  | { readonly kind: 'pcbTray'; readonly choice: TrayChoice | null }
  | { readonly kind: 'pcbStack'; readonly stack: BoardStack | null }
  | { readonly kind: 'pcbBoardView'; readonly view: PcbBoardView }
  | { readonly kind: 'pcbRouteBoard'; readonly board: RouteBoard | null }
  | { readonly kind: 'pcbProbe'; readonly probe: PcbProbe }
  | { readonly kind: 'pcbRules'; readonly facts: PcbRulesFacts | null };

export type AnnotationRequest = { readonly type: 'annotation'; readonly seq: number; readonly query: AnnotationQuery };

/** A cell or an edit layer drawn again, because a font arrived (D2). */
export interface RelaidCell {
  readonly cell: number;
  readonly tiles: Tile[];
  readonly snaps: PackedSnaps;
}

export type AnnotationResponse =
  | { readonly type: 'annotationFacts'; readonly facts: AnnotationFacts }
  | { readonly type: 'annotationAnswer'; readonly seq: number; readonly answer: AnnotationAnswer }
  | { readonly type: 'fonts'; readonly replaced: readonly ReplacedFont[] }
  | { readonly type: 'relaid'; readonly cells: readonly RelaidCell[]; readonly layers: readonly { readonly owner: string; readonly tiles: Tile[] }[] };
