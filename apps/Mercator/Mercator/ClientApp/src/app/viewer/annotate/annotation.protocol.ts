import type { Tile } from '@mintplayer/mercator-render';
import type { AttributeSpec, AttributeTable, BlockInfo, PackedSnaps, PageSetup, PinOffGrid, SelectedEntity, TemplateText, TextStyleSpec, TitleBlockCandidate } from '@mintplayer/mercator-snap';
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
  | { readonly kind: 'pcbExport'; readonly libraryId: string };

/** A design's copy of a library component (PCB PRD §5.5 C9). */
export interface PcbComponentFacts {
  readonly id: number;
  readonly libraryId: string;
  /** The library component's ModifiedAt when the design copied it. */
  readonly libraryModified: string;
  readonly name: string;
  readonly changedLocally: boolean;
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
  | { readonly kind: 'pcbExport'; readonly parts: readonly PcbPartExport[] };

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
