import {
  AttributeDefinition,
  buildClipboardPayload,
  composeSimilarity,
  mirrorAcross,
  PartEncoder,
  PcbComponent,
  PcbFootprintChoice,
  PcbGate,
  PcbPad,
  PcbPadShape,
  PcbParameter,
  PcbPart,
  PcbPin,
  PcbPinPads,
  PcbShape,
  rotationAbout,
  TextEntity,
  transformDraft,
  translation,
  type BlockRecord,
  type CadDocument,
  type ClipboardPayload,
  type ClipboardShape,
  type Draft,
  type Entity,
  type PcbDesign,
  type RecordObject,
  type Similarity,
} from '@mintplayer/mercator-cad';
import { storedSimulation, type SimulationSource } from './pcb-simulation';
import type { PolylineVertex, Vec2 } from '@mintplayer/mercator-core';
import { attributeSpec, defineAttribute, type StyleLookup } from './attributes';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun } from './command-session';
import { entityPolyline } from './entity-polyline';
import type { BoardMove, BoardPlacement } from './pcb-arrange';
import type { NewBoard } from './pcb-board-plans';
import type { ConnectionChange } from './pcb-connection-changes';
import { storedBody3d, type Body3DSettings } from './pcb-body3d';
import type { LinkSource } from './document-link-ops';
import type { LinkShape, OutlineRole } from './link-shapes';
import { fillPlaceholders, parameterLookup, partValue, placeholderNames } from './pcb-placeholders';
import { onGrid, pinEnd, PIN_GRID, PCB_PLACEHOLDERS } from './pcb-commands';
import type { Panel } from '@mintplayer/mercator-pcb';
import type { BoardMaker, MakerChoice } from './pcb-maker-levels';
import type { PcbSizes } from './pcb-rules';
import type { SplitAnswer } from './pcb-split';
import type { BoardSetup } from './pcb-stack';

// Placing parts on a schematic sheet (docs/mercator_pcb_PRD.md §5.5 C3, D5, D19). PLACE asks for one of the user's components; the
// page reads it with its symbols and footprints and the worker copies it into the design once: a `PcbComponent` in the design's
// `components` with its library id and revision, and a block per symbol and per footprint, which the paste's head creation makes from
// one-block payloads (`partBlockPayload`). Each click then places a gate: an INSERT of its symbol's block with a `PcbPart`.

/** What PLACE asks its part of: the Parts window (command UI PRD D44). */
export const PCB_PLACE_DIALOG = 'pcbPlace';

/** The attribute tags of a placed part's designator and value (D19): the placeholders of the part drawings. */
export const DESIGNATOR_TAG = 'DESIGNATOR';
export const VALUE_TAG = 'VALUE';

/** The parameter a component's value is (what `{Value}` shows); its name when it has none. */
export const VALUE_PARAMETER = 'Value';

const TAGS: Readonly<Record<string, string>> = { [PCB_PLACEHOLDERS[0]]: DESIGNATOR_TAG, [PCB_PLACEHOLDERS[1]]: VALUE_TAG };

/** The tag prefix of any other placeholder, `{MPN or DEVICE}` as `FIELD:MPN|DEVICE` (D13): a field of the component, empty when it has no value. */
export const FIELD_TAG_PREFIX = 'FIELD:';

/** The attribute tag a placeholder text becomes: DESIGNATOR, VALUE, a FIELD tag for any other `{names}`, else null. */
export function placeholderTag(text: string): string | null {
  const known = TAGS[text];
  if (known !== undefined) return known;
  const names = /^\{([^{}]+)\}$/.exec(text.trim());
  const list = names === null ? [] : placeholderNames(names[1]);
  return list.length === 0 ? null : `${FIELD_TAG_PREFIX}${list.join('|')}`;
}

/** The placeholder text an attribute tag stands for (the way back of `placeholderTag`), or null. */
export function tagPlaceholder(tag: string): string | null {
  const known = Object.entries(TAGS).find(([, t]) => t === tag.toUpperCase())?.[0];
  if (known !== undefined) return known;
  return tag.startsWith(FIELD_TAG_PREFIX) ? `{${tag.slice(FIELD_TAG_PREFIX.length).split('|').join(' or ')}}` : null;
}

/** The values a block's FIELD attributes take on a part of `component` (D13); a field the component lacks is empty. */
export function partFieldValues(block: BlockRecord, component: PcbComponent): Record<string, string> {
  const fields = parameterLookup(component.parameters);
  const lookup = (name: string): string => fields(name) || (name.toLowerCase() === 'device' ? component.name : '');
  const values: Record<string, string> = {};
  for (const entity of block.entities) {
    if (entity instanceof AttributeDefinition && entity.tagName.startsWith(FIELD_TAG_PREFIX)) {
      values[entity.tagName] = fillPlaceholders(`{${entity.tagName.slice(FIELD_TAG_PREFIX.length).split('|').join(' or ')}}`, lookup);
    }
  }
  return values;
}

/**
 * The other way (§5.5 C9, "Save to library"): an entity of a design's block as its part drawing holds it, a DESIGNATOR or VALUE ATTDEF
 * as the `{Designator}` or `{Value}` TEXT it was made from; anything else as it is (null). The text keeps the definition's place, size,
 * turn, alignment, style, layer and colour.
 */
export function attributeToPlaceholder(entity: Entity): TextEntity | null {
  if (!(entity instanceof AttributeDefinition)) return null;
  const placeholder = tagPlaceholder(entity.tagName);
  if (placeholder === null) return null;
  const text = new TextEntity();
  text.value = placeholder;
  text.insertPoint = entity.insertPoint;
  text.alignmentPoint = entity.alignmentPoint;
  text.height = entity.height;
  text.rotation = entity.rotation;
  text.widthFactor = entity.widthFactor;
  text.obliqueAngle = entity.obliqueAngle;
  text.horizontalAlignment = entity.horizontalAlignment;
  text.verticalAlignment = entity.verticalAlignment;
  text.style = entity.style;
  text.layer = entity.layer;
  text.color = entity.color;
  return text;
}

/**
 * A block's placeholder texts, `{Designator}` and `{Value}`, become attribute definitions of the same look (D19), so each placed part
 * moves, turns or hides its own texts. Returns how many changed. In place: each keeps the text's handle, owner and layer.
 */
export function placeholdersToAttributes(block: BlockRecord, styles: StyleLookup): number {
  let changed = 0;
  block.entities.forEach((entity, place) => {
    if (!(entity instanceof TextEntity)) return;
    const tag = placeholderTag(entity.value);
    if (tag === null) return;
    const aligned = entity.horizontalAlignment !== 0 || entity.verticalAlignment !== 0;
    const definition: AttributeDefinition = defineAttribute(
      attributeSpec({
        tag,
        prompt: tag,
        value: tag === DESIGNATOR_TAG ? '?' : '',
        style: entity.style?.name ?? null,
        height: entity.height,
        rotation: entity.rotation,
        widthFactor: entity.widthFactor,
        oblique: entity.obliqueAngle,
        at: [entity.insertPoint.x, entity.insertPoint.y],
        alignAt: aligned ? [entity.alignmentPoint.x, entity.alignmentPoint.y] : null,
        horizontal: entity.horizontalAlignment,
        vertical: entity.verticalAlignment,
      }),
      styles,
    );
    definition.handle = entity.handle;
    definition.owner = entity.owner;
    definition.layer = entity.layer;
    definition.color = entity.color;
    block.entities[place] = definition;
    changed++;
  });
  return changed;
}

/**
 * A part drawing as a payload of one block (§5.5 C3): its model space's entities, the placeholders made attribute definitions, as the
 * definition of a block named `blockName` with its base at the origin, and the layers, styles and application ids they use. The worker
 * makes the block from it as a paste makes the blocks its shapes insert (styles PRD D45); the payload has no shapes of its own. Changes
 * `document` (the placeholders): give it one read for the purpose.
 */
export function partBlockPayload(document: CadDocument, blockName: string, key: string): ClipboardPayload {
  const model = document.modelSpace();
  if (model === null) throw new Error('A part drawing has a model space.');
  placeholdersToAttributes(model, (name) => document.textStyles.get(name));
  const encoder = new PartEncoder();
  const shapes: ClipboardShape[] = model.entities.map((entity, place) => encoder.entity(entity, place));
  const heads = new Map<string, RecordObject>();
  const head = encoder.head(document);
  for (const [handle, record] of head.records) heads.set(handle, record);
  // The block the payload's one stand-in insert names, by a handle the part drawing does not use.
  const blockKey = (document.header.handleSeed + 1).toString(16).toUpperCase();
  const insertKey = (document.header.handleSeed + 2).toString(16).toUpperCase();
  heads.set(blockKey, { $t: 'BlockRecord', name: blockName });
  const standIn: ClipboardShape = [[insertKey, { $t: 'Insert', block: { $h: blockKey } }]];
  const payload = buildClipboardPayload(`pcb-${key}`, { drawingKey: key, crs: '' }, null, [standIn], heads, (handle) =>
    handle === blockKey ? { base: [0, 0], entities: shapes } : undefined,
  );
  return { ...payload, shapes: [], count: 0 };
}

/** What the page reads of a component of the user's library for PLACE (§5.5 C3). */
export interface ComponentSource {
  /** The component's id in the user's library: the design copies it once (D5). */
  readonly libraryId: string;
  /** When the library component was last changed (ISO 8601): the copy keeps it, and a later one is a newer version (C9). */
  readonly modified: string;
  readonly name: string;
  readonly prefix: string;
  readonly description: string;
  readonly datasheet: string;
  readonly source: string;
  readonly licence: string;
  readonly parameters: readonly { readonly name: string; readonly value: string }[];
  /** Each gate's name and the block of its symbol (the symbol drawing's name). */
  readonly gates: readonly { readonly name: string; readonly block: string }[];
  /** Each footprint's block (the footprint drawing's name), its pin-to-pad map, and its 3D body (§5.10 T6; null or absent: none). */
  readonly footprints: readonly {
    readonly block: string;
    readonly pinPads: readonly { readonly gate: string; readonly pin: string; readonly pads: readonly string[] }[];
    readonly body?: Body3DSettings | null;
  }[];
  /** The simulation model the user gave the library's component; null or absent: none, so the design proposes one. */
  readonly simulation?: SimulationSource | null;
  /** The blocks the gates and footprints name, each a payload of one block (`partBlockPayload`). */
  readonly blocks: readonly ClipboardPayload[];
}

/** One footprint of a library component, for a component that the design has already (multi-board PRD D42), with its block. */
export type LibraryFootprint = ComponentSource['footprints'][number] & { readonly payload: ClipboardPayload };

/** The design's copy of a library component, if it has one (D5). */
export const componentOf = (design: PcbDesign, libraryId: string): PcbComponent | undefined => design.components.find((component) => component.libraryId === libraryId);

/** Copies a component into the design (D5): a new id from the design's counter, its gates, footprints and parameters. In place. */
export function addComponentCopy(design: PcbDesign, source: ComponentSource): PcbComponent {
  const component = new PcbComponent();
  component.id = design.nextId++;
  fillComponent(design, component, source);
  design.components.push(component);
  return component;
}

/**
 * The design's copy of a component made the library's version again (§5.5 C9, D5): its data and its blocks' names from `source`, its id
 * kept, and no longer changed locally. The old blocks stay until a purge; the placed gates are pointed at the new ones by the caller.
 * A simulation model that the user chose in the design stays, unless the library has one; a proposed one goes, for the caller to propose again.
 * A footprint of `chosen`, which an implementation has its parts on, stays when the library's version has it not: it was taken from another
 * one (multi-board PRD D42).
 */
export function refreshComponent(design: PcbDesign, component: PcbComponent, source: ComponentSource, chosen: ReadonlySet<string> = new Set()): void {
  const had = component.footprints;
  fillComponent(design, component, source);
  component.footprints.push(...had.filter(({ block }) => chosen.has(block) && !hasFootprint(component, block)));
  component.changedLocally = false;
}

const hasFootprint = (component: PcbComponent, block: string): boolean => component.footprints.some((choice) => choice.block === block);

/** Adds a footprint from the library to the design's copy of a component (multi-board PRD D42), in place, unless it has it. */
export function addFootprint(component: PcbComponent, footprint: LibraryFootprint): void {
  if (!hasFootprint(component, footprint.block)) component.footprints.push(footprintChoice(footprint));
}

function fillComponent(design: PcbDesign, component: PcbComponent, source: ComponentSource): void {
  component.name = source.name;
  component.prefix = source.prefix;
  component.libraryId = source.libraryId;
  component.libraryModified = source.modified;
  component.description = source.description;
  component.datasheet = source.datasheet;
  component.source = source.source;
  component.licence = source.licence;
  component.parameters = source.parameters.map((p) => Object.assign(new PcbParameter(), { name: p.name, value: p.value }));
  component.gates = source.gates.map((g) => Object.assign(new PcbGate(), { name: g.name, symbolBlock: g.block }));
  component.footprints = source.footprints.map(footprintChoice);
  if (source.simulation) component.simulation = storedSimulation(design, source.simulation);
  else if (component.simulation?.chosen !== true) component.simulation = null;
}

function footprintChoice({ block, pinPads, body }: ComponentSource['footprints'][number]): PcbFootprintChoice {
  return Object.assign(new PcbFootprintChoice(), {
    block,
    pinPads: pinPads.map(({ gate, pin, pads }) => Object.assign(new PcbPinPads(), { gate, pin, pads: [...pads] })),
    // §5.10 T6: the footprint drawing's body, copied at placement and again by an update from the library.
    body: storedBody3d(body),
  });
}

/** A component's value: its Value parameter with its placeholders filled (D13), else its MPN, else its name. */
export const componentValue = (component: PcbComponent): string => partValue([], component);

/** What a placed gate's DESIGNATOR attribute shows: the designator, and the gate's name when the component has more than one (U1A). */
export const designatorText = (designator: string, gate: string, component: PcbComponent): string => (component.gates.length > 1 ? `${designator}${gate}` : designator);

/** The first number of a prefix that no part of the design has: R3 beside R1 and R2. */
export function nextDesignator(prefix: string, used: ReadonlySet<string | undefined>): string {
  let number = 1;
  while (used.has(`${prefix}${number}`)) number++;
  return `${prefix}${number}`;
}

/**
 * A placed gate's part data (D19): the part's id (a new one from the design's counter for its first gate; the gates of one part share
 * it), the prefix with `?` until it is numbered (PLACE does, command UI PRD D51), the gate and the first footprint.
 */
export function newPart(design: PcbDesign, component: PcbComponent, gate: string, partId?: number): PcbShape {
  const part = new PcbPart();
  part.id = partId ?? design.nextId++;
  part.component = component.id;
  part.designator = `${component.prefix}?`;
  part.gate = gate;
  part.footprint = component.footprints[0]?.block ?? '';
  const shape = new PcbShape();
  shape.part = part;
  return shape;
}

/** Where a placed symbol lies: mirrored across its vertical axis first, then turned, then moved to its point. */
export function placement(at: Vec2, rotation: number, mirrored: boolean): Similarity {
  const turned = rotationAbout([0, 0], rotation);
  const flipped = mirrored ? composeSimilarity(turned, mirrorAcross([0, 0], [0, 1])) : turned;
  return composeSimilarity(translation(at[0], at[1]), flipped);
}

/**
 * The outline of a symbol drawing (PLACE's preview): its curves as drafts and each pin as the line to its free end. The texts are left out:
 * the preview follows the cursor, and a symbol's shape is in its lines.
 */
export function symbolOutline(document: CadDocument): Draft[] {
  return symbolOutlineOf(document.modelSpace()?.entities ?? []);
}

/** The outline of a symbol's entities: a symbol drawing's model space, or the design's copy of it as a block (ADDUNIT, §5.9 A9). */
export function symbolOutlineOf(entities: readonly Entity[]): Draft[] {
  const drafts: Draft[] = [];
  for (const entity of entities) {
    if (entity instanceof PcbPin) {
      const from: Vec2 = [entity.location.x, entity.location.y];
      drafts.push({ kind: 'line', from, to: pinEnd(from, entity.rotation, entity.length) });
      continue;
    }
    const polyline = entityPolyline(entity);
    if (polyline !== null) drafts.push({ kind: 'polyline', vertices: polyline.vertices.map(([x, y, bulge]) => [x, y, bulge] as const), closed: polyline.closed });
  }
  return drafts;
}

/**
 * A footprint block's outline for PLACEBOARD's preview (§5.6 B2): each pad as its shape (round, or its rectangle turned by its
 * rotation, which stands for the other shapes) and the block's own graphics.
 */
export function footprintOutline(entities: readonly Entity[]): Draft[] {
  const drafts: Draft[] = [];
  for (const entity of entities) {
    if (entity instanceof PcbPad) {
      drafts.push(padOutline(entity));
      continue;
    }
    const polyline = entityPolyline(entity);
    if (polyline !== null) drafts.push({ kind: 'polyline', vertices: polyline.vertices.map(([x, y, bulge]) => [x, y, bulge] as const), closed: polyline.closed });
  }
  return drafts;
}

function padOutline(pad: PcbPad): Draft {
  const [x, y] = [pad.location.x, pad.location.y];
  if (pad.shape === PcbPadShape.Round) {
    const r = pad.sizeX / 2;
    return { kind: 'polyline', vertices: [[x - r, y, 1], [x + r, y, 1]], closed: true };
  }
  const [c, s] = [Math.cos(pad.rotation), Math.sin(pad.rotation)];
  const corner = (u: number, v: number) => [x + u * c - v * s, y + u * s + v * c, 0] as const;
  const [hx, hy] = [pad.sizeX / 2, pad.sizeY / 2];
  return { kind: 'polyline', vertices: [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)], closed: true };
}

/** What the Parts window answers PLACE: the component as the design copies it, and its gates' outlines for the preview. */
export interface PlaceChoice {
  readonly libraryId: string;
  /** The component as the design copies it; absent for one the design has already, which `component` names. */
  readonly source?: ComponentSource;
  /** The design's own copy (command UI PRD D44, "In this design"), by its id there: an imported design's component has no library id. */
  readonly component?: number;
  readonly gates: readonly { readonly name: string; readonly outline: readonly Draft[] }[];
  /** The outline of the component's first footprint, PLACE's preview on the board (D26); absent for a component without one. */
  readonly footprintOutline?: readonly Draft[];
  /** The board's grid in mm, where the part goes on the board. */
  readonly grid?: number;
  /** One part and no more: it was dragged onto the drawing (D44). */
  readonly once?: boolean;
}

/** What PLACE is answered: a component, or a part waiting on the board for its gates (D26). */
export type PlaceAnswer = PlaceChoice | { readonly waiting: number };

/** A place on the sheet for one gate: the worker makes the INSERT with its `PcbPart`. */
/** Simulation PRD D16: another model for these parts, or with `all` for every part of their component; null takes what Mercator proposes. */
export interface PcbSimulationOp {
  readonly op: 'simulation';
  readonly parts: readonly number[];
  readonly all: boolean;
  readonly model: SimulationSource | null;
}

/** Simulation PRD D4, D8: another name or other settings for the instruments the change names. */
export interface PcbInstrumentOp {
  readonly op: 'instrument';
  readonly designator?: string;
  readonly settings?: readonly { readonly name: string; readonly value: string }[];
}

/** Simulation PRD D13, D5, D34: settings of one placed part's own model, such as a switch's key or the supply on a connector's pin. An empty value takes one away. */
export interface PcbPartSettingsOp {
  readonly op: 'partSettings';
  readonly part: number;
  readonly settings: readonly { readonly name: string; readonly value: string }[];
}

export interface PcbPlaceOp {
  readonly op: 'place';
  readonly libraryId: string;
  /** The design's own copy, by its id there, instead of the library id (command UI PRD D44). */
  readonly component?: number;
  readonly gate: string;
  /** The first gate of a part: a new part. The gates after it are of the part placed last. */
  readonly first: boolean;
  readonly at: Vec2;
  readonly rotation: number;
  readonly mirrored: boolean;
  /** ADDUNIT (§5.9 A9): the part the gate is of, already on a sheet. */
  readonly part?: number;
}

/** A keep-out's flags and the copper layers it covers (KEEPOUT, §5.9 A8): `copper` a mask by index from the top, -1 every layer. */
export interface KeepOutSettings {
  readonly noTracks: boolean;
  readonly noVias: boolean;
  readonly noPours: boolean;
  readonly noParts: boolean;
  readonly copper: number;
}

/** One layer of the stack-up as STACKUP edits it (§5.9 A4): `kind` as `PcbStackKind` numbers it; lengths in mm. */
export interface StackupLayerSettings {
  readonly kind: number;
  readonly name: string;
  readonly material: string;
  readonly thickness: number;
  readonly permittivity: number;
  readonly lossTangent: number;
}

/** A variant as VARIANTS edits it (§5.9 A10): per part it names, whether it is fitted and the parameters it has instead. */
export interface VariantSettings {
  readonly name: string;
  readonly parts: readonly { readonly part: number; readonly fitted: boolean; readonly parameters: readonly { readonly name: string; readonly value: string }[] }[];
}

/** A polygon traced from an image, with its holes (SILKIMAGE, §5.9 A8). */
export interface TracedOutline {
  readonly outer: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
}

/** What a layout takes over from another implementation's (multi-board PRD D43), beside the places of the parts on both. */
export interface TakenLayout {
  /** The tracks, vias and pours. */
  readonly copper: boolean;
  /** The board's edge and its holes. */
  readonly outline: boolean;
  readonly rules: boolean;
}

/** A change to the boards of a design or the ways it is built (multi-board PRD D2, D7, D42, D43). Boards and implementations by their ids. */
export type BoardsChange =
  | { readonly do: 'new'; readonly board: NewBoard; readonly implementation?: number }
  | { readonly do: 'rename'; readonly board: number; readonly name: string }
  | { readonly do: 'delete'; readonly board: number }
  | { readonly do: 'color'; readonly board: number; readonly color: string }
  /** D33: how many of a board are made. */
  | { readonly do: 'count'; readonly board: number; readonly count: number }
  /** D34: the boards of the shown board's implementation that are ordered as one; without places there is no panel. */
  | { readonly do: 'panel'; readonly panel: Panel }
  /** Everything on a sheet that has no choice of its own goes to a board of the shown board's implementation; null takes the choice away. */
  | { readonly do: 'sheet'; readonly sheet: string; readonly board: number | null }
  | { readonly do: 'newImplementation'; readonly name: string; readonly board: NewBoard; readonly copyOf?: number }
  | { readonly do: 'renameImplementation'; readonly implementation: number; readonly name: string }
  | { readonly do: 'deleteImplementation'; readonly implementation: number }
  /** D42: parts get another footprint of their component in the shown board's implementation; `library` is one the component has not yet. */
  | { readonly do: 'footprint'; readonly parts: readonly number[]; readonly footprint: string; readonly library?: LibraryFootprint }
  /** D18: a new implementation from a proposal of "Suggest a split", with the board connection symbols it needs. */
  | ({ readonly do: 'split' } & SplitAnswer)
  /** The shown board takes the layout of `from`, a board of another implementation. */
  | ({ readonly do: 'takeLayout'; readonly from: number } & TakenLayout);

/** The PCB design's own changes (§5.5): the component's copy, a placed gate, ANNOTATE. */
export type PcbOp =
  | { readonly op: 'component'; readonly source: ComponentSource }
  | PcbPlaceOp
  | PcbInstrumentOp
  | PcbPartSettingsOp
  /** Simulation PRD D22: which of the design's grounds counts as 0 volt, by its net's name. */
  | { readonly op: 'simulationGround'; readonly net: string }
  | { readonly op: 'annotate'; readonly all: boolean }
  | { readonly op: 'exclude'; readonly key: string; readonly reason: string | null; readonly ofBoard: boolean }
  /** C9: the copies made the library's version again, their placed gates on the new blocks: one undoable step for them all. */
  | { readonly op: 'update'; readonly sources: readonly ComponentSource[] }
  /** C9: the copy was written back to the library, which was changed then. */
  | { readonly op: 'saved'; readonly libraryId: string; readonly modified: string }
  /** §5.6 B2 (D4): the sync stops (`frozen`), or starts again and applies what waited, as one step. */
  | { readonly op: 'freeze'; readonly frozen: boolean }
  /** §5.6 B2: a part from the unplaced tray, its footprint placed on the board at `at`. */
  | { readonly op: 'placeBoard'; readonly part: number; readonly at: Vec2; readonly rotation: number; readonly bottom: boolean }
  /** Command UI PRD D45: Place all. The parts that wait, each where the arrangement puts it, or the selected ones moved there; one step. */
  | { readonly op: 'arrange'; readonly place: readonly BoardPlacement[]; readonly move: readonly BoardMove[] }
  /** D26: PLACE on the board, a new part of the component, its first footprint at `at`; the sheets get its gates later. */
  | { readonly op: 'placeFirst'; readonly libraryId: string; readonly component?: number; readonly at: Vec2; readonly rotation: number; readonly bottom: boolean }
  /** §5.6 B1 (D9): the copper preset, the thickness, the weights and the finish (BOARDSETUP). */
  | { readonly op: 'stack'; readonly setup: BoardSetup }
  /** §5.6 B1: the board's edge, a closed polyline on the outline layer (OUTLINE); a corner's bulge makes an arc of the side after it. */
  | { readonly op: 'outline'; readonly vertices: readonly PolylineVertex[] }
  /** Command UI PRD D38: the picked lines, arcs and shapes put on the outline layer, where they make the board's edge (D36). */
  | { readonly op: 'outlineShapes' }
  /** §5.6 B5: a route's new tracks and vias, and the tracks it shoved (by handle), as one step (ROUTE, DRAG). */
  | { readonly op: 'route'; readonly net: number; readonly tracks: readonly RouteTrack[]; readonly vias: readonly RouteViaPlace[]; readonly moved: readonly RouteMoved[]; readonly joins?: readonly number[] }
  /** §5.6 B6 (D12): a pour, its outline on a copper layer with its net and rules (ZONE). */
  | { readonly op: 'zone'; readonly vertices: readonly Vec2[]; readonly zone: ZoneSettings }
  /** §5.6 B4 (D9): footprints sent to the other side of the board, mirrored, their layers swapped by role (FLIP). */
  | { readonly op: 'flip'; readonly handles: readonly string[] }
  /**
   * Command UI PRD D43: parts moved on the board, by handle, with their tracks, as one step (MOVEPART). A mirrored `matrix` sends them to the
   * other side. `tracks` have new points; those of `lost` found no way and are taken off.
   */
  | { readonly op: 'moveParts'; readonly parts: readonly string[]; readonly matrix: Similarity; readonly tracks: readonly RouteMoved[]; readonly lost: readonly string[] }
  /**
   * Followups PRD D7 (#884): tracks and vias taken off the board, as one step (RIPUP): all of them, those of the nets the picked items
   * are on, or the picked ones. Zones and parts stay.
   */
  | { readonly op: 'ripup'; readonly scope: 'all' | 'nets' | 'picked' }
  /** §5.6 B8: a mounting hole, a pad of the board's own without copper or net (HOLE). */
  | { readonly op: 'hole'; readonly at: Vec2; readonly drill: number }
  /** §5.6 B7 (D13): the net classes, which nets are in them, and the board's rules (the rules dialog). */
  | { readonly op: 'rules'; readonly rules: PcbRulesSettings }
  /**
   * docs/mercator_pcb_capabilities_PRD.md C-D2: who makes the boards, as one step: what the user chose, when they did, and the boards that get another
   * maker or newer numbers by it. Nothing that is drawn changes.
   */
  | { readonly op: 'maker'; readonly choice?: MakerChoice; readonly boards: readonly BoardMaker[] }
  /** Q-D21e: what the board's copper is drawn with from now on (TRACKSIZE, VIASIZE). */
  | { readonly op: 'sizes'; readonly sizes: Partial<PcbSizes> }
  /** Q-D18: a repair of the Checks window, for the shapes its check names. */
  | { readonly op: 'repair'; readonly repair: PcbRepair; readonly handles: readonly string[] }
  // §5.6 B9 (D10): the board's grid (mm) with the unit it was chosen in, and the unit a design's lengths show in.
  | { readonly op: 'units'; readonly grid: number; readonly gridUnit: string; readonly displayUnit: string }
  | PcbSimulationOp
  // §5.7 F5 (D19): the BOM editor's parameters, each set on every copy of its part (its gates and its footprint); an empty value drops it.
  | { readonly op: 'parameters'; readonly changes: readonly PartParameterChange[] }
  /** Multi-board PRD F1: the outline that lies beside the board's edge becomes a board of its own, `name`, with everything in it; one step. */
  | { readonly op: 'splitOutline'; readonly name: string }
  // §5.7 F4: the fab the files are made for, for each of `boards` (`PcbBoard.id`), and the turn per footprint that fab's pick-and-place file gets.
  | { readonly op: 'fab'; readonly fab: string; readonly boards: readonly number[]; readonly rotationOffsets: readonly { readonly footprint: string; readonly degrees: number }[]; readonly bottomParts: '' | 'above' | 'below' }
  // §5.8 J6 (D22): the board's edge, cut-outs and holes copied from a drawing's shapes, and the link that keeps them so, as one step.
  | { readonly op: 'outlineLink'; readonly source: LinkSource; readonly shapes: readonly LinkedShapePick[] }
  // §5.8 J6: the linked shapes as their drawing has them now (`shape` null: gone from it), at the drawing's `modified` time.
  | { readonly op: 'outlineUpdate'; readonly sourceId: string; readonly modified: string; readonly shapes: readonly LinkedShapeNow[] }
  // §5.8 J5 (D22): the link takes no update from its drawing while frozen; the board's own Freeze (the sync's) is another.
  | { readonly op: 'outlineFreeze'; readonly sourceId: string; readonly frozen: boolean }
  // §5.8 J7: the link let go; its copies stay on the board as the board's own shapes.
  | { readonly op: 'outlineDetach'; readonly sourceId: string }
  // §5.9 A9: a sheet symbol for the sheet `sheet` on this sheet, its box from `at` (its lower left) `width` by `height`.
  | { readonly op: 'sheetSymbol'; readonly sheet: string; readonly at: Vec2; readonly width: number; readonly height: number }
  // §5.9 A9: two pins of a part swapped (again: swapped back), on every copy of the part; `handle` is one of its gates or its footprint.
  | { readonly op: 'pinSwap'; readonly handle: string; readonly a: string; readonly b: string }
  // §5.9 A9: two placed gates of a component's same symbol trade their parts and gates.
  | { readonly op: 'gateSwap'; readonly a: string; readonly b: string }
  // §5.9 A8: a keep-out area, a closed polyline on the keep-out layer.
  | { readonly op: 'keepOut'; readonly vertices: readonly Vec2[]; readonly keepOut: KeepOutSettings }
  // §5.9 A8: the board's teardrops made again (`add`), or all taken away.
  | { readonly op: 'teardrops'; readonly add: boolean }
  // §5.9 A8: a differential pair of two nets by name (`negative` empty: its partner by name), or every pair the names give (`all`).
  | { readonly op: 'diffPair'; readonly positive: string; readonly negative: string; readonly all: boolean }
  // §5.9 A8: a length group of nets (by name) with its target (0: the longest) and tolerance, in mm; no nets takes the group away.
  | { readonly op: 'lengthGroup'; readonly name: string; readonly nets: readonly string[]; readonly target: number; readonly tolerance: number }
  // §5.9 A4: the stack-up; null takes the preset's again.
  | { readonly op: 'stackup'; readonly layers: readonly StackupLayerSettings[] | null }
  // §5.9 A10: the variants and the active one (empty: none).
  | { readonly op: 'variants'; readonly variants: readonly VariantSettings[]; readonly active: string }
  // §5.9 A8: an image's dark areas on the silkscreen, as solid hatches, on the top or the bottom.
  | { readonly op: 'silkImage'; readonly polygons: readonly TracedOutline[]; readonly bottom: boolean }
  // §5.10 T6: a footprint drawing's 3D body; null for none. The only op of a footprint drawing: every other is a design's.
  | { readonly op: 'body3d'; readonly body: Body3DSettings | null }
  /** Multi-board PRD D44: a board connection symbol in the selected wires. */
  | { readonly op: 'boardSymbol' }
  /** D44: what still joins the sides of a symbol, by its handle, cut with symbols too. */
  | { readonly op: 'completeSymbol'; readonly handle: string }
  /**
   * D8: parts sent to a board of their implementation (`PcbBoard.id`, or -1 for none), or to a new one: the blocks they are in, or with `cut` these and
   * no others, the nets they share with the rest led through a symbol. From another implementation's board nothing is sent.
   */
  | { readonly op: 'send'; readonly parts: readonly number[]; readonly board: number | NewBoard; readonly cut: boolean }
  /** D2, D42, D43: the boards and the ways the design is built. */
  | { readonly op: 'boards'; readonly change: BoardsChange }
  /** D44: whether nets, by name, are a supply, and whether they are kept on one board. */
  | { readonly op: 'netMarks'; readonly nets: readonly string[]; readonly supply?: boolean; readonly keep?: boolean; readonly current?: number }
  /** Multi-board PRD D17: the connections between the boards of the shown board's implementation. */
  | { readonly op: 'connection'; readonly change: ConnectionChange }
  // §5.10 T7: the board's solder mask and silkscreen colours, by name or #rrggbb (the 3D view's).
  | { readonly op: 'boardColors'; readonly mask: string; readonly silk: string };

/** A shape OUTLINE's Drawing option picked (§5.8 J6), and what it becomes on the board. */
export interface LinkedShapePick {
  readonly shape: LinkShape;
  readonly role: OutlineRole;
}

/** A linked shape as its drawing has it at an update (§5.8 J6): null when the drawing no longer has it. */
export interface LinkedShapeNow {
  readonly handle: string;
  readonly shape: LinkShape | null;
}

/** A parameter of a placed part set by the BOM editor (§5.7 F5): the part's id, the parameter's name and its new value. */
export interface PartParameterChange {
  readonly part: number;
  readonly name: string;
  readonly value: string;
}

/** A new track of a route: a polyline on one copper layer (by its index from the top). */
export interface RouteTrack {
  readonly copper: number;
  readonly width: number;
  readonly points: readonly number[];
  /** A pair's other side (§5.9 A8): its own net; the route's net when absent. */
  readonly net?: number;
}

/** A new via of a route. */
export interface RouteViaPlace {
  readonly at: Vec2;
  readonly diameter: number;
  readonly drill: number;
  readonly from: number;
  readonly to: number;
  /** A laser-drilled micro via (§5.9 A1). */
  readonly micro?: boolean;
  /** A pair's other side (§5.9 A8): its own net; the route's net when absent. */
  readonly net?: number;
}

/** A track a route shoved, by its handle, with its new points. */
export interface RouteMoved {
  readonly handle: string;
  readonly points: readonly number[];
}

/** What ZONE asks: the zone's net (by id) and copper layer, and its rules (0 takes the net class's, as `PcbZone` says). */
export interface ZoneSettings {
  readonly net: number;
  readonly copper: number;
  readonly priority: number;
  readonly clearance: number;
  readonly minWidth: number;
  /** 1 solid, 2 thermal, 3 none (`PcbZoneConnection`). */
  readonly connection: number;
  readonly removeIslands: boolean;
}

/** The answer of the window "Net classes": the board's sizes, the net classes, and each net's class, all as the user wants them (C-D9, C-D12). */
export interface PcbRulesSettings {
  /** What a net without a class is drawn with. */
  readonly sizes: PcbSizes;
  readonly classes: readonly ({ readonly id: number; readonly name: string } & PcbSizes)[];
  /** Net id to class id; 0 for none. */
  readonly netClass: Readonly<Record<number, number>>;
}

/**
 * A track to the side where its pad is soldered, a via before that pad, the holes of a footprint plated, those of every part on the board, and the vias
 * given a size that can be made.
 */
export type PcbRepair = 'otherSide' | 'addVia' | 'plateHoles' | 'plateAll' | 'viaSizes';

/** The modification that carries them. */
export interface PcbChange {
  readonly kind: 'pcb';
  readonly op: PcbOp;
  /** The board it is about (`PcbBoard.id`, multi-board PRD D2), as the page shows it; the one the command runs on, or the first, without it. */
  readonly board?: number;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const ROTATE = option('rotate', 'R');
const MIRROR = option('mirror', 'M');
const FLIP = option('flip', 'F');

/** A part's gates to place, one click each, of a part that has its id already: ADDUNIT's (§5.9 A9), or a part waiting on the board (D26). */
export interface PartGates {
  readonly libraryId: string;
  /** The component's id in the design: an imported one has no library id. */
  readonly component?: number;
  readonly part: number;
  readonly gates: readonly { readonly name: string; readonly outline: readonly Draft[] }[];
}

/** The design's own copy a place is of, where the choice names it. */
const ownCopy = ({ component }: { readonly component?: number }): { readonly component?: number } => (component === undefined ? {} : { component });

/** The gates of a part that has its id, one click each in order (R turns, M mirrors, Enter ends): each a `place` of that part. */
export async function placeGatesOf(io: CommandIo, choice: PartGates, command: string, prompt: string): Promise<void> {
  let rotation = 0;
  let mirrored = false;
  for (const gate of choice.gates) {
    for (;;) {
      const answer = await io.point({
        prompt,
        options: [ROTATE, MIRROR],
        keys: true,
        enter: true,
        constrain: (point) => onGrid(point, PIN_GRID),
        preview: (cursor) => gate.outline.map((draft) => transformDraft(draft, placement(onGrid(cursor, PIN_GRID), rotation, mirrored))),
      });
      if (isOption(answer, 'rotate')) {
        rotation = (rotation + Math.PI / 2) % (2 * Math.PI);
        continue;
      }
      if (isOption(answer, 'mirror')) {
        mirrored = !mirrored;
        continue;
      }
      if (!isPoint(answer)) return;
      const op: PcbPlaceOp = { op: 'place', libraryId: choice.libraryId, ...ownCopy(choice), gate: gate.name, first: false, at: onGrid(answer, PIN_GRID), rotation, mirrored, part: choice.part };
      io.modify(command, [], { kind: 'pcb', op });
      break;
    }
  }
}

/**
 * PLACE (§5.5 C3): a component from the Parts window, then a click per gate, on the 50 mil grid; the gates come one after another and start
 * again with a new part. R turns it 90° and M mirrors it while it follows the cursor. Enter ends. On the board (model space, S2) it places the
 * component's footprint instead, a part the schematic gets later (D26); on a sheet the window offers those parts too, their gates to place.
 */
export const placeCommand: CommandRun = async (io) => {
  const answer = await io.dialog<PlaceAnswer>({ prompt: 'pcbPlaceChoose', dialog: PCB_PLACE_DIALOG });
  if (answer === null) return;
  if ('waiting' in answer) {
    const gates = await io.dialog<PartGates>({ prompt: 'pcbPlaceChoose', dialog: PCB_WAITING_DIALOG, data: { part: answer.waiting } });
    if (gates === null || gates.gates.length === 0) {
      io.say('pcbPlaceWaitingGone');
      return;
    }
    await placeGatesOf(io, gates, 'pcbPlace', 'pcbPlaceAt');
    return;
  }
  const choice = answer;
  if (io.inModel?.() === true) {
    await placeFootprint(io, choice);
    return;
  }
  if (choice.gates.length === 0) return;
  // D5: the design's copy of the component and its blocks, once (the worker leaves a component it has); its edits run in order, so
  // the places below find them.
  if (choice.source !== undefined) io.modify('pcbComponent', [], { kind: 'pcb', op: { op: 'component', source: choice.source } });
  let rotation = 0;
  let mirrored = false;
  let gate = 0;
  for (;;) {
    const current = choice.gates[gate];
    const answer = await io.point({
      prompt: 'pcbPlaceAt',
      options: [ROTATE, MIRROR],
      keys: true,
      enter: true,
      constrain: (point) => onGrid(point, PIN_GRID),
      preview: (cursor) => {
        const m = placement(onGrid(cursor, PIN_GRID), rotation, mirrored);
        return current.outline.map((draft) => transformDraft(draft, m));
      },
    });
    if (isOption(answer, 'rotate')) {
      rotation = (rotation + Math.PI / 2) % (2 * Math.PI);
      continue;
    }
    if (isOption(answer, 'mirror')) {
      mirrored = !mirrored;
      continue;
    }
    if (!isPoint(answer)) return;
    const op: PcbPlaceOp = { op: 'place', libraryId: choice.libraryId, ...ownCopy(choice), gate: current.name, first: gate === 0, at: onGrid(answer, PIN_GRID), rotation, mirrored };
    io.modify('pcbPlace', [], { kind: 'pcb', op });
    gate = (gate + 1) % choice.gates.length;
    if (gate === 0 && choice.once === true) return;
  }
};

/** The dialog that answers a waiting part's gates (D26): the page asks the worker, without a form. */
export const PCB_WAITING_DIALOG = 'pcbWaiting';

/**
 * PLACE on the board (D26): the component's first footprint, a new part, one click each (R turns, F sends it to the bottom, Enter ends).
 * The part waits on the board for its gates: the sync keeps it, and PLACE on a sheet offers it.
 */
async function placeFootprint(io: CommandIo, choice: PlaceChoice): Promise<void> {
  const outline = choice.footprintOutline;
  if (outline === undefined) {
    io.say('pcbPlaceNoFootprint');
    return;
  }
  if (choice.source !== undefined) io.modify('pcbComponent', [], { kind: 'pcb', op: { op: 'component', source: choice.source } });
  const grid = choice.grid ?? PIN_GRID;
  let rotation = 0;
  let bottom = false;
  for (;;) {
    const answer = await io.point({
      prompt: 'pcbPlaceFootprintAt',
      options: [ROTATE, FLIP],
      keys: true,
      enter: true,
      constrain: (point) => onGrid(point, grid),
      preview: (cursor) => outline.map((draft) => transformDraft(draft, placement(onGrid(cursor, grid), rotation, bottom))),
    });
    if (isOption(answer, 'rotate')) {
      rotation = (rotation + Math.PI / 2) % (2 * Math.PI);
      continue;
    }
    if (isOption(answer, 'flip')) {
      bottom = !bottom;
      continue;
    }
    if (!isPoint(answer)) return;
    io.modify('pcbPlace', [], { kind: 'pcb', op: { op: 'placeFirst', libraryId: choice.libraryId, ...ownCopy(choice), at: onGrid(answer, grid), rotation, bottom } });
    if (choice.once === true) return;
  }
}

/** The dialog that answers PLACEBOARD: the unplaced tray (§5.6 B2). */
export const PCB_TRAY_DIALOG = 'pcbTray';

/** What PLACEBOARD tells the tray: the parts this run placed already, which the worker may not have done yet. */
export interface TrayRequest {
  readonly placed: readonly number[];
}

/** What the tray answers PLACEBOARD: the part, its designator, and its footprint's outline for the preview. */
export interface TrayChoice {
  readonly part: number;
  readonly designator: string;
  readonly outline: readonly Draft[];
  /** Its component's name, and how many other parts wait in the tray: the prompt names them (followups PRD D21). */
  readonly component: string;
  readonly waiting: number;
  /** The board's grid in mm, which the part's origin goes on. */
  readonly grid: number;
  /** It goes on the bottom until F says otherwise: a surface part on a board whose only copper is there. */
  readonly bottom?: boolean;
  /** This one only, as a part dragged to the board is: the next that waits is not asked for. */
  readonly once?: boolean;
}

/**
 * PLACEBOARD (§5.6 B2): a part from the unplaced tray, its footprint on the board at a point on the grid; R turns it, F sends it to
 * the bottom (mirrored, D9). Then the next part that waits, until none does or Enter ends (command UI PRD D45). The prompt names the
 * part and its component, and how many more wait (followups PRD D21): "Place C1 (Demo capacitor 0805) on the board, 3 more waiting".
 */
export const placeBoardCommand: CommandRun = async (io) => {
  const placed: number[] = [];
  for (;;) {
    const data: TrayRequest = { placed: [...placed] };
    const choice = await io.dialog<TrayChoice>({ prompt: 'pcbPlaceBoardChoose', dialog: PCB_TRAY_DIALOG, data });
    if (choice === null || !(await placeWaiting(io, choice)) || choice.once === true) return;
    placed.push(choice.part);
  }
};

/** One part of the tray put on the board; false when the user ended instead. */
async function placeWaiting(io: CommandIo, choice: TrayChoice): Promise<boolean> {
  let rotation = 0;
  let bottom = choice.bottom === true;
  for (;;) {
    const answer = await io.point({
      prompt: choice.waiting === 0 ? 'pcbPlaceBoardAtLast' : choice.waiting === 1 ? 'pcbPlaceBoardAtOne' : 'pcbPlaceBoardAt',
      fills: [choice.designator, choice.component, String(choice.waiting)],
      options: [ROTATE, FLIP],
      keys: true,
      enter: true,
      constrain: (point) => onGrid(point, choice.grid),
      preview: (cursor) => {
        const m = placement(onGrid(cursor, choice.grid), rotation, bottom);
        return choice.outline.map((draft) => transformDraft(draft, m));
      },
    });
    if (isOption(answer, 'rotate')) {
      rotation = (rotation + Math.PI / 2) % (2 * Math.PI);
      continue;
    }
    if (isOption(answer, 'flip')) {
      bottom = !bottom;
      continue;
    }
    if (!isPoint(answer)) return false;
    io.modify('pcbPlaceBoard', [], { kind: 'pcb', op: { op: 'placeBoard', part: choice.part, at: onGrid(answer, choice.grid), rotation, bottom } });
    return true;
  }
}
