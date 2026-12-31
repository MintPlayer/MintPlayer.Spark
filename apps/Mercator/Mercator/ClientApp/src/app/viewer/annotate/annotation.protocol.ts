import type { Board3D, BottomParts, CableSheet, ConnectorKind, FabFile, FabHouse, Item3D, Panel, PanelAsk, PanelCuts, PanelDifference, PanelPlace, PartPreview, SplitBalance } from '@mintplayer/mercator-pcb';
import type { CadRecords } from '@mintplayer/mercator-cad';
import type { Tile } from '@mintplayer/mercator-render';
import type {
  AttributeSpec,
  AttributeTable,
  BlockInfo,
  BoardStack,
  ComponentPin,
  ContactUse,
  ModelChoice,
  ModelFacts,
  ModelTextFacts,
  SimulationSource,
  PackedSnaps,
  PageSetup,
  PartGates,
  PlaceChoice,
  PcbMakerCopy,
  PcbRulesSettings,
  PcbSizes,
  PinOffGrid,
  SelectedEntity,
  TemplateText,
  TextStyleSpec,
  TitleBlockCandidate,
  RouteBoard,
  BoardPart,
  TrayChoice,
  ArrangeFacts,
  LinkAnchorChoice,
  TiedPlace,
  PcbQuery,
  UnitsChoice,
  StackupLayerSettings,
  VariantSettings,
  Body3DSettings,
  StripPoints,
} from '@mintplayer/mercator-snap';

/** A model file a part of the board names (§5.10 T7): the footprint drawing's key, the file's id and its format; `key` joins them. */
export interface PcbModelFile {
  readonly key: string;
  readonly drawing: string;
  readonly file: string;
  readonly format: string;
}

/**
 * §5.10 T7: the board in 3D (null: the drawing is no design), the model files it names, and the mask's and silkscreen's colours the
 * design sets, which the 3D window offers to change.
 */
export interface Board3DFacts {
  readonly board: Board3D | null;
  readonly models: readonly PcbModelFile[];
  readonly maskColor: string;
  readonly silkColor: string;
}

/** What P6's page asks the worker (§5.9): a command's query, or what a form opens with. */
export type PcbAdvancedAsk =
  | PcbQuery
  | { readonly q: 'stackup' }
  | { readonly q: 'variants' }
  | { readonly q: 'lengths' }
  /** The sheet a sheet symbol stands for, by its layout's owner: a double click opens it (§5.9 A9). */
  | { readonly q: 'child'; readonly handle: string; readonly cell: number | null }
  /** The Parts window (command UI PRD D44): the design's components, and the parts placed on the board first, waiting for their gates (D26). */
  | { readonly q: 'parts' }
  /** PLACE with one of the design's own components (D44): its outlines, no library read; null when the design has it no more. */
  | { readonly q: 'componentChoice'; readonly component: number }
  /** PLACE (D26): a waiting part's gates, with their symbols' outlines; null when the part waits no more. */
  | { readonly q: 'waitingGates'; readonly part: number }
  /** "Send to board" (multi-board PRD D8): what goes along with the selected gates or footprints, or with `parts`. */
  | { readonly q: 'block'; readonly handles: readonly string[]; readonly parts?: readonly number[] }
  /** "Suggest a split" (multi-board PRD D18): the parts of the design over these boards. */
  | PcbSplitAsk
  /** Multi-board PRD D34: the boards of the implementation in view on a panel. */
  | PcbPanelAsk
  /** Multi-board PRD D43: what taking over the layout of the board `from` would do to the one it is asked of. */
  /** D43: `from` null asks for the board that has the most parts of the one in view. */
  | { readonly q: 'layout'; readonly from: number | null }
  /** What the shape's menu opens on, so that it offers what can be done with it (multi-board PRD D8, D44). */
  | { readonly q: 'pick'; readonly handle: string }
  /** Multi-board PRD D42: the footprints the selected parts may have. */
  | { readonly q: 'footprints'; readonly handles: readonly string[] }
  /** Simulation PRD D16: the simulation model of the selected parts, and those they could get. */
  | { readonly q: 'simulation'; readonly handles: readonly string[] }
  /** D20: what a SPICE text has for a component (`PcbComponent.id`); `entry` is the model in it, empty for the first. */
  | { readonly q: 'simulationText'; readonly component: number; readonly text: string; readonly entry: string }
  /** The whole circuit, for a run (simulation PRD §8.3). */
  | { readonly q: 'circuit' };

/** What Properties says of a part's simulation model (D35). */
export type PcbPartModel = ModelFacts;

/** The simulation model of the selected parts of one component, and what it could be (simulation PRD D16, D20). */
export interface PcbSimulationFacts {
  readonly of: readonly PcbNamedPart[];
  readonly component: number;
  /** How many parts of the component there are on the sheets. */
  readonly alike: number;
  /** One of the parts has a model of its own, and not its component's. */
  readonly own: boolean;
  /** The text beside the part. */
  readonly value: string;
  /** Somebody chose the model; it is no proposal. */
  readonly chosen: boolean;
  readonly current: SimulationSource;
  readonly proposed: { readonly pins: SimulationSource['pins']; readonly facts: ModelFacts };
  readonly pins: readonly ComponentPin[];
  /** Its symbols, one for each gate. */
  readonly symbols: readonly { readonly gate: string; readonly preview: PartPreview }[];
  readonly choices: readonly ModelChoice[];
}

/** A shape of a design: a part's gate or footprint, a wire, or a board connection symbol, and whether that one parts the circuit. */
export interface PcbPickFacts {
  readonly pick: 'part' | 'connector' | 'wire' | 'symbol' | 'instrument';
  readonly open: boolean;
}

/** The selected parts of one component, and the footprints it has (multi-board PRD D42). */
export interface PcbFootprintFacts {
  readonly of: readonly PcbNamedPart[];
  readonly footprints: readonly string[];
  /** The component in the user's library; empty when it has none, as an imported design's. */
  readonly libraryId: string;
  /** The one they have in this implementation; empty when they differ. */
  readonly chosen: string;
}

/** A part by its id, as the page names it. */
export interface PcbNamedPart {
  readonly part: number;
  readonly designator: string;
}

/** What "Send to board" takes along (multi-board PRD D8, D44): the whole block of what is selected, and how less could go. */
export interface PcbBlockFacts {
  /** `PcbImplementation.id` of the boards they may go to. */
  readonly implementation: number;
  readonly selected: readonly PcbNamedPart[];
  readonly block: readonly PcbNamedPart[];
  /** Ways to part the block, each with the parts that go and the nets that then lead to the other board; the fewest nets first. */
  readonly divisions: readonly { readonly parts: readonly PcbNamedPart[]; readonly nets: readonly string[] }[];
  /** The board they are on now, or go to (-1: none); null when nobody chose, or they are not together. */
  readonly board: number | null;
}

/** What "Suggest a split" is asked (multi-board PRD D18, D19). Boards by their place in the list. */
export interface PcbSplitAsk {
  readonly q: 'split';
  /** Their sizes in mm; 0 for one whose size follows from its parts. A closed one takes only the parts that are fixed to it. */
  readonly boards: readonly { readonly width: number; readonly height: number; readonly closed: boolean }[];
  readonly balance: SplitBalance;
  readonly fixed: readonly { readonly part: number; readonly board: number }[];
  /** The nets that don't lead to another board, by name; null for those the design has marked. */
  readonly kept: readonly string[] | null;
}

/** A connection the proposal needs, as it would be made. */
export interface PcbSplitLink {
  readonly kind: PcbConnectionRow['kind'];
  readonly family: string;
  readonly rows: number;
  readonly pins: number;
  /** The pins that carry something. */
  readonly used: number;
  readonly boards: readonly number[];
  readonly signals: readonly string[];
  readonly supplies: readonly string[];
}

/** What Mercator proposes. */
export interface PcbSplitFacts {
  /** The parts on each board, its size, and how much of the room there is taken, connectors too: 1 is full. */
  readonly boards: readonly { readonly parts: readonly PcbNamedPart[]; readonly width: number; readonly height: number; readonly full: number }[];
  /** The parts that go to a board together, where they are more than one. */
  readonly units: readonly (readonly number[])[];
  readonly links: readonly PcbSplitLink[];
  /** The nets that found no pin, because every connector is at its largest. */
  readonly waiting: readonly string[];
  /** The nets that stay on one board: those the user marked, and those Mercator does itself. */
  readonly kept: readonly string[];
  readonly together: readonly string[];
  readonly sheets: readonly { readonly name: string; readonly parts: readonly number[] }[];
}

/** What the panel's form asks (multi-board PRD D34), each time it changes. */
export interface PcbPanelAsk extends PanelAsk {
  readonly q: 'panel';
  readonly boards: readonly { readonly board: number; readonly count: number }[];
  /** Where the boards lie now; null lays them all anew. */
  readonly places: readonly PanelPlace[] | null;
}

/** A panel as its files would be made now. */
export interface PcbPanelFacts {
  readonly width: number;
  readonly height: number;
  readonly places: readonly PanelPlace[];
  /** The boards that found no room, each as often as it is missing. */
  readonly left: readonly number[];
  /** Their edges and cut-outs as they are drawn, for the picture. */
  readonly shapes: readonly { readonly board: number; readonly outlines: readonly (readonly number[])[] }[];
  readonly cuts: PanelCuts;
  /** How many designs a fab counts. */
  readonly designs: number;
  /** The boards that can't be made with the others, and in what they differ. */
  readonly differs: readonly { readonly board: number; readonly differs: readonly PanelDifference[] }[];
}

/** What taking the layout of another implementation's board over would do (multi-board PRD D43), by the parts' designators. */
export interface PcbLayoutFacts {
  readonly from: number;
  readonly moves: readonly string[];
  /** How many stand as they do there already. */
  readonly same: number;
  /** The parts only this board has: they stay where they are. */
  readonly stays: readonly string[];
}

/** A component of the design (D44), and how many parts are of it. */
export interface PcbDesignComponent {
  readonly component: number;
  readonly name: string;
  readonly description: string;
  readonly prefix: string;
  readonly value: string;
  readonly uses: number;
}

/** What the Parts window lists of the open design. */
export interface PcbDesignParts {
  readonly components: readonly PcbDesignComponent[];
  readonly waiting: readonly PcbWaitingPart[];
}

/** A part placed on the board first, waiting for its gates (D26), as the Parts window lists it. */
export interface PcbWaitingPart {
  readonly part: number;
  readonly designator: string;
  /** Its component's name. */
  readonly name: string;
}

/** An attached image's file and where it lies: the unit square ((0, 0) its lower left) onto the world (SILKIMAGE, §5.9 A8). */
export interface PcbImageFacts {
  readonly fileId: string;
  readonly matrix: readonly [number, number, number, number, number, number];
}

/** STACKUP's form opens with these (§5.9 A4): the design's own layers (or the preset's), whether they are its own, the board's facts. */
export interface PcbStackupFacts {
  readonly own: boolean;
  readonly copperCount: number;
  readonly thickness: number;
  readonly layers: readonly StackupLayerSettings[];
  /** The preset's layers for the board's copper count and thickness: what "Preset" puts back. */
  readonly preset: readonly StackupLayerSettings[];
  /** The net classes' targets: each class's width and its impedance targets (Ω, 0 none). */
  readonly classes: readonly { readonly name: string; readonly width: number; readonly impedance: number; readonly diffImpedance: number }[];
}

/** VARIANTS' form opens with these (§5.9 A10): the variants, the active one, and the parts with their own value. */
export interface PcbVariantsFacts {
  readonly variants: readonly VariantSettings[];
  readonly active: string;
  readonly parts: readonly { readonly part: number; readonly designator: string; readonly value: string }[];
}

/** One line of the Lengths window (§5.9 A8): a net or a pair, its length, its group's target and tolerance, how far off. */
export interface PcbLengthRow {
  readonly kind: 'net' | 'pair';
  readonly name: string;
  readonly group: string;
  readonly length: number;
  /** A pair's skew (its positive's length less its negative's); 0 for a net. */
  readonly skew: number;
  readonly target: number | null;
  readonly tolerance: number | null;
  /** The length less the target, or the skew past its allowance; null when nothing is asked of it. */
  readonly off: number | null;
}

/** The answers to {@link PcbAdvancedAsk}, by its `q`. */
export type PcbAdvancedAnswer =
  | UnitsChoice
  | PartGates
  | PcbImageFacts
  | PcbStackupFacts
  | PcbVariantsFacts
  | readonly PcbLengthRow[]
  | PcbDesignParts
  | PcbBlockFacts
  | PcbSplitFacts
  | PcbPanelFacts
  | PcbLayoutFacts
  | PcbPickFacts
  | PcbFootprintFacts
  | PcbSimulationFacts
  | ModelTextFacts
  | SimulationInput
  | PlaceChoice
  | { readonly owner: string }
  | null;
import type { ReplacedFont } from '@mintplayer/mercator-text';
import type { SimulationInput } from '../simulation/simulation-input';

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
  /** The points of the strip of a point cloud that the drawing is of (docs/mercator_3d_views_PRD.md D45). */
  | { readonly kind: 'stripPoints' }
  /** A symbol's pins and which of them have their free end off the 50 mil grid (PCB PRD §5.4 L6): the owner's model space. */
  | { readonly kind: 'pcbPins'; readonly owner: string }
  /**
   * ERC and DRC (PCB PRD §5.5 C7, §5.6): the design's markers, over every sheet, and the DRC of the boards named (multi-board PRD §8.7: a change on a
   * board checks that board); of every board without `boards`.
   */
  | { readonly kind: 'pcbErc'; readonly boards?: readonly number[] }
  /** C9: the design's components, and its blocks' names. */
  | { readonly kind: 'pcbComponents' }
  /** C9: a sheet's wire ends that touch nothing, drawn red, and its connection points off the grid, where a wire may join (followups PRD D32). */
  | { readonly kind: 'pcbDangling'; readonly owner: string }
  /** C9, "Save to library": a component's blocks as part drawings. */
  | { readonly kind: 'pcbExport'; readonly libraryId: string }
  /** §5.6 B2: the board's state: frozen or not, the changes that wait, and the unplaced tray. */
  | { readonly kind: 'pcbBoard' }
  /** §5.6 B2: a tray part for PLACEBOARD, with its footprint's outline; null when it is placed already. */
  | { readonly kind: 'pcbTray'; readonly part: number | null; readonly placed?: readonly number[] }
  /** Command UI PRD D45: what Place all arranges, the parts among `selected` or those that wait, and the board round them. */
  | { readonly kind: 'pcbArrange'; readonly selected: readonly string[] }
  /** §5.6 B1: the board's stack, for BOARDSETUP; null when the drawing is no design. */
  | { readonly kind: 'pcbStack' }
  /** §5.6 B4, B6: the ratsnest and the pours' fills, for the board's overlay. */
  | { readonly kind: 'pcbBoardView'; readonly layer?: string }
  /** §5.6 B5: the board as ROUTE and DRAG take it; with the ratsnest's connections for AUTOROUTE (§5.9 A8). */
  // `layer`: the page's current layer (command UI PRD D32), by name.
  | { readonly kind: 'pcbRouteBoard'; readonly ratsnest?: boolean; readonly layer?: string }
  /** §5.9: what P6's commands and forms read of the design. */
  | { readonly kind: 'pcbAdvanced'; readonly ask: PcbAdvancedAsk }
  /** §5.6 B3: what the selection in `owner` names on every side. */
  // `net`: that net alone, for the pad the pointer is on (command UI PRD D39).
  // `parts`: those parts, whatever is selected (multi-board PRD D8).
  // `at`: the net of what is there in `owner`, a wire, a pin, a track or a via, within `reach` (multi-board PRD D45).
  | {
      readonly kind: 'pcbProbe';
      readonly owner: string;
      readonly handles: readonly string[];
      readonly net?: number;
      readonly parts?: readonly number[];
      readonly at?: { readonly x: number; readonly y: number; readonly reach: number };
    }
  /** §5.6 B6, B7: the rules, the nets and the copper layers, for RULES and ZONE. */
  | { readonly kind: 'pcbRules'; readonly layer?: string }
  /** §5.7 F4: what FAB's form starts from: the fab last chosen, the turns per footprint, the footprints and the board's layers. */
  | { readonly kind: 'pcbFabFacts' }
  /** §5.7 F4: the fab files of the board, for the fab and the files asked for. */
  | { readonly kind: 'pcbFab'; readonly request: PcbFabRequest }
  /** Multi-board PRD D32: the parts of every board of the implementation in one list, its file named after `name`. */
  | { readonly kind: 'pcbTotalBom'; readonly name: string; readonly fab: FabHouse }
  /** Multi-board PRD D35: a cable's drawing as a PDF, from what the page says is on it. */
  | { readonly kind: 'pcbCable'; readonly sheet: CableSheet }
  /** §5.7 F5: the design's parts, for the BOM editor. */
  | { readonly kind: 'pcbBom' }
  /** §5.7 F6: the board as a drawing (DXF, DWG or PDF), with the layers named; null for every layer. */
  | { readonly kind: 'pcbBoardExport'; readonly format: PcbBoardFormat; readonly layers: readonly string[] | null }
  /** §5.11 I1: the design as a KiCad project, its files named after `name`. */
  | { readonly kind: 'pcbKicad'; readonly name: string }
  /** §5.10 T6: BODY3D's form: the footprint drawing's 3D body. */
  | { readonly kind: 'pcbBody3d' }
  /** §5.10 T7: the board in 3D, and the model files its parts name. */
  | { readonly kind: 'pcbBoard3d' }
  /** Multi-board PRD D45: the copper of these nets on the board in view, for its 3D window. */
  | { readonly kind: 'pcbLitCopper'; readonly nets: readonly string[] }
  /** §5.8 J5–J7 (D22): the links the drawing holds, each with the conflicts the drawing knows of. */
  | { readonly kind: 'links' }
  /** §5.8 J7 (TIE): the named points of the reference `entity` is (a board's connectors), where the reference draws them now. */
  | { readonly kind: 'linkAnchors'; readonly entity: SelectedEntity }
  /** Command UI PRD D57, D58: what the board `design` needs of its enclosure, another drawing, whose records the page read. */
  | { readonly kind: 'enclosure'; readonly design: string; readonly enclosure: string; readonly records: CadRecords }
  // Multi-board PRD §8.4: the drawing as it is now, with what isn't saved yet, for the worker that shows it in 3D.
  | { readonly kind: 'wholeDrawing' };

/** An enclosure as one of the boards that stand in it shows and follows it (command UI PRD D57, D58). */
export interface EnclosureFacts {
  /** The board (`PcbBoard.id`). */
  readonly board: number;
  /** Its lines, as the renderer draws them behind the copper. */
  readonly tiles: readonly Tile[];
  /** Its lines as runs of x0, y0, x1, y1 on the board, each arc as chords: for 3D. */
  readonly runs: readonly number[];
  /** The connectors its shapes are tied to, where each belongs now, and the part on the board; null when the board has none by that name. */
  readonly ties: readonly { readonly place: TiedPlace; readonly part: { readonly handle: string; readonly at: readonly [number, number] } | null }[];
}

/** What a link of the drawing copies (§5.8, D22): another document shown as a reference, or the board's edge from a drawing. */
export type LinkKind = 'reference' | 'boardOutline';

/** What the drawing itself knows is wrong with a link (§5.8 J7); updates that wait are the page's to know, from the source's time. */
export type LinkConflict =
  /** The design has the board a reference shows no longer (multi-board PRD D21): the copy stays as it was. */
  | { readonly kind: 'boardGone' }
  /** A shape of the linked drawing is gone from it: its copy stays as it was. */
  | { readonly kind: 'shapeGone'; readonly role: string; readonly copy: string }
  /** A connector of a board reference a shape is tied to moved `moved` drawing units since the tie, or is gone (`moved` null). */
  | { readonly kind: 'tieOff'; readonly anchor: string; readonly shape: string; readonly moved: number | null }
  /** A tied shape was moved, and its connector has not followed yet: its design does when it is open next (command UI PRD D57). */
  | { readonly kind: 'tieWaits'; readonly anchor: string; readonly shape: string; readonly moved: number };

/** A link the drawing holds (§5.8), as the Links window lists it. */
export interface LinkFacts {
  readonly kind: LinkKind;
  /** The board whose edge it is (`PcbBoard.id`), or the one a reference of a design shows (0: its first); null for a reference of a drawing. */
  readonly board: number | null;
  /** That board's name; empty when it has none of its own. */
  readonly boardName: string;
  readonly sourceId: string;
  readonly sourceName: string;
  /** When the source was last changed as the copy has it (ISO 8601). */
  readonly modified: string;
  readonly frozen: boolean;
  /** A reference's block, by handle (hex); null for the board's edge. */
  readonly block: string | null;
  /** The board's edge: the linked shapes' handles in the drawing (hex), so an update can say which are gone; none for a reference. */
  readonly handles: readonly string[];
  readonly conflicts: readonly LinkConflict[];
}

/** A link as a save states it to the server (§5.8 J2, D32: the server reads no content, so the editor says what links it holds). */
export interface StatedLink {
  readonly sourceId: string;
  readonly kind: LinkKind;
  readonly sourceModified: string;
  readonly frozen: boolean;
  readonly conflicts: number;
  /** The board it is about (multi-board PRD D27): the source's that a reference shows, or the drawing's own that has its edge from the source. */
  readonly board?: number;
}

/** A board of a design as a save states it (docs/mercator_multi_board_PRD.md D27), for the project page. Its size is in millimetres, 0 without an outline. */
export interface StatedBoard {
  readonly id: number;
  readonly name: string;
  readonly implementation: number;
  readonly implementationName: string;
  readonly width: number;
  readonly height: number;
  /** How many parts stand on it, and how many of its own still wait for a place. */
  readonly parts: number;
  readonly unplaced: number;
  /** Whether it takes no changes of the schematic, and how many wait for it then. */
  readonly frozen: boolean;
  readonly waiting: number;
}

/** What joins boards of a design: a cable, or they are plugged into each other. `signals`: how many of its pins carry one. */
export interface StatedConnection {
  readonly id: number;
  readonly name: string;
  readonly cable: boolean;
  readonly pins: number;
  readonly signals: number;
  readonly boards: readonly number[];
}

export interface StatedDesign {
  readonly boards: readonly StatedBoard[];
  readonly connections: readonly StatedConnection[];
}

/** What a drawing holds, as a save states it: the links and a design's boards. Null leaves what the server has. */
export interface StatedContent {
  readonly links: readonly StatedLink[] | null;
  readonly design: StatedDesign | null;
}

/** The formats BOARDEXPORT writes (§5.7 F6). */
export type PcbBoardFormat = 'dxf' | 'dwg' | 'pdf';

/** What FAB asks the worker for (§5.7 F4): the fab, the files beside the Gerbers and drills, and the turns per footprint. */
export interface PcbFabRequest {
  readonly fab: FabHouse;
  readonly name: string;
  readonly date: string;
  readonly version: string;
  readonly job: boolean;
  readonly bom: boolean;
  readonly cpl: boolean;
  /** More files, each off by default (§5.7): IPC-D-356A, Gerber X3 component layers, IPC-2581 revision C. */
  readonly ipcD356: boolean;
  readonly gerberX3: boolean;
  readonly ipc2581: boolean;
  readonly rotationOffsets: Readonly<Record<string, number>>;
  /** How the pick-and-place file turns a part on the bottom (docs/mercator_pcb_quality_PRD.md Q-D25); '' when nobody knows what the maker takes. */
  readonly bottomParts: '' | BottomParts;
  /** The panel of the board's implementation in place of the board (multi-board PRD D34). */
  readonly panel?: boolean;
}

/** What FAB's form shows (§5.7 F4). */
export interface PcbFabFacts {
  readonly fab: string;
  /** The turns somebody gave, each for the fab it was given for. */
  readonly rotationOffsets: readonly { readonly fab: string; readonly footprint: string; readonly degrees: number }[];
  /** The footprints the board's parts use, in order, for the turns' table. */
  readonly footprints: readonly string[];
  /** Per footprint, the turn each fab's own parts need, where that is known (docs/mercator_pcb_quality_PRD.md Q-D34). */
  readonly turns: Readonly<Record<string, Readonly<Partial<Record<FabHouse, number>>>>>;
  readonly parts: number;
  /** How many of them are on the bottom, and how the file turned them last, or how the maker takes them; '' when nobody checked it. */
  readonly below: number;
  readonly bottomParts: '' | BottomParts;
  /** How many holes for leads are not plated, on a board whose maker can plate them. */
  readonly unplated: number;
  /** The board has an outline: without one there is no board to make. */
  readonly outlined: boolean;
  /** The board's layers as a drawing names them (KiCad's names), for BOARDEXPORT. */
  readonly layers: readonly string[];
}

/** A part of the design as the BOM editor lists it (§5.7 F5). */
export interface PcbBomPart {
  readonly part: number;
  readonly designator: string;
  readonly component: string;
  readonly footprint: string;
  /** On the board (a footprint is placed). */
  readonly placed: boolean;
  /** The part's own parameters; the component's are the defaults. */
  readonly parameters: Readonly<Record<string, string>>;
  readonly defaults: Readonly<Record<string, string>>;
}

/** A design's copy of a library component (PCB PRD §5.5 C9). */
export interface PcbComponentFacts {
  readonly id: number;
  readonly libraryId: string;
  /** The library component's ModifiedAt when the design copied it. */
  readonly libraryModified: string;
  readonly name: string;
  readonly changedLocally: boolean;
  /** The names of its own blocks, its gates' symbols and its footprints: an update from the library redefines them (followups PRD D3). */
  readonly blocks: readonly string[];
}

/** A part waiting in the unplaced tray (§5.6 B2): its designator, its component's name and its footprint. */
export interface PcbTrayPart {
  readonly part: number;
  readonly designator: string;
  readonly component: string;
  readonly footprint: string;
  /** It was sent to this board; otherwise nobody sent it to any, and every board offers it (multi-board PRD D3). */
  readonly sent: boolean;
  /** A connector of a connection between boards (multi-board PRD D9): it is on this board and goes to no other. */
  readonly connector: boolean;
}

/** One of a design's boards (multi-board PRD D2), as the page lists it. */
export interface PcbBoardRow {
  readonly id: number;
  /** Empty: the page numbers it. */
  readonly name: string;
  /** The layout it stands in; empty for model space. */
  readonly layout: string;
  /** Its space's block record, by handle. */
  readonly owner: string;
  /** What its parts are marked with on the sheets, as #rrggbb; empty takes one of the page's. */
  readonly color: string;
  /** Its copper layers from the top, by name. */
  readonly layers: readonly string[];
  /** It has one, on its bottom. */
  readonly copperBottom: boolean;
  /** How many of it are made (multi-board PRD D33). */
  readonly count: number;
  /** Who makes it (docs/mercator_pcb_quality_PRD.md Q-D21d), with the numbers the board keeps; its id is empty for nobody yet. */
  readonly maker: PcbMakerCopy;
  /** Whose choice that is (`PcbBoard.makerFrom`, docs/mercator_pcb_capabilities_PRD.md C-D4), and the day its files were made, since when it stays. */
  readonly makerFrom: string;
  readonly pinned: string;
  /** How many holes of components its footprints leave without plating, though its maker could; 0 when they can't. */
  readonly unplated: number;
  /** What its copper is drawn with, for a net whose class has no sizes. */
  readonly sizes: PcbSizes;
  readonly frozen: boolean;
  /** How many changes of the schematic wait while it is frozen. */
  readonly pending: number;
  /** The footprints on it, and the parts sent to it that have no place yet. */
  readonly parts: number;
  readonly waiting: number;
}

/** One way to build the design (D42): its boards, and the sheets whose parts share one. */
export interface PcbImplementationRow {
  readonly id: number;
  readonly name: string;
  readonly boards: readonly number[];
  readonly sheets: readonly { readonly sheet: string; readonly board: number }[];
  /** Its boards that are ordered as one (D34); null for none. */
  readonly panel: Panel | null;
  /** Who makes its boards (docs/mercator_pcb_capabilities_PRD.md C-D1), by id and name; empty when it follows the account. */
  readonly maker: string;
  readonly makerName: string;
}

/** A gate on a sheet with the board its part is on in the implementation in view (multi-board PRD D7). */
export interface PcbPartPlace {
  readonly part: number;
  readonly designator: string;
  /** `PcbBoard.id`, -1 for no board, null when nobody chose yet. */
  readonly board: number | null;
  /** The sheet's block record, by handle, and what the gate covers on it: least x and y, greatest x and y. */
  readonly owner: string;
  readonly box: readonly [number, number, number, number];
}

/** The design's boards for the page, and the state of one (§5.6 B2, D4): whether its sync is frozen, how many changes wait, and its tray. */
export interface PcbBoardState {
  /** The board the rest is about; null when the drawing is no design. */
  readonly board: number | null;
  readonly boards: readonly PcbBoardRow[];
  readonly implementations: readonly PcbImplementationRow[];
  readonly frozen: boolean;
  readonly pending: number;
  readonly unplaced: readonly PcbTrayPart[];
  /** Where each gate's part is, when the implementation has more than one board. */
  readonly places: readonly PcbPartPlace[];
  /** The connections between the boards of the board's implementation (multi-board PRD D17). */
  readonly wiring: PcbConnectionsState;
  /** §5.6 B9 (D10): the board's grid in mm, the unit it was chosen in, and the unit the design shows its lengths in. */
  readonly grid: number;
  readonly gridUnit: string;
  readonly displayUnit: string;
}

/** A connector of a connection. `differs`: the board is frozen, and its connector is not as the connection is now. */
export interface PcbPlugRow {
  readonly part: number;
  readonly board: number;
  readonly designator: string;
  /** Its footprint's name. */
  readonly connector: string;
  readonly state: 'placed' | 'missing' | 'differs';
}

/** A contact of a connection: its net (0 = spare), and for each connector its pad and what its board does with it. */
export interface PcbContactRow {
  readonly number: number;
  readonly net: number;
  readonly name: string;
  readonly supply: boolean;
  /** Whether the net has more pins here than it needs: this one can be spare. */
  readonly extra: boolean;
  /** The boards that need the net here. */
  readonly users: readonly number[];
  readonly pads: readonly string[];
  readonly uses: readonly ContactUse[];
}

/** A connection between boards (multi-board PRD D9). */
export interface PcbConnectionRow {
  readonly id: number;
  readonly name: string;
  readonly kind: ConnectorKind;
  readonly family: string;
  readonly rows: number;
  readonly pins: number;
  /** What a pin carries, in ampere, and whether the user said so. */
  readonly current: number;
  readonly ownCurrent: boolean;
  /** A cable's length in mm; 0 = not known. */
  readonly length: number;
  /** A flat cable with its contacts on opposite sides at its ends. */
  readonly oppositeSides: boolean;
  /** The stack it is in; null for a cable. */
  readonly stack: number | null;
  readonly own: boolean;
  readonly plugs: readonly PcbPlugRow[];
  readonly contacts: readonly PcbContactRow[];
}

/** Boards that are plugged into each other, from the bottom up (D41). */
export interface PcbStackRow {
  readonly id: number;
  readonly boards: readonly { readonly board: number; readonly flipped: boolean }[];
}

/** A net, and whether it is a supply: `marked` by the user, or by a power port. */
export interface PcbNetRow {
  readonly id: number;
  readonly name: string;
  readonly supply: boolean;
  readonly marked: boolean;
  readonly current: number;
}

/** What the Connections window shows (D17). */
export interface PcbConnectionsState {
  readonly connections: readonly PcbConnectionRow[];
  readonly stacks: readonly PcbStackRow[];
  /** The nets that found no free contact (D11). */
  readonly waiting: readonly string[];
  /** The supplies that no connection takes from one board to another. */
  readonly apart: readonly { readonly name: string; readonly boards: readonly [number, number] }[];
  readonly nets: readonly PcbNetRow[];
}

/** The board's overlay (§5.6 B4, B6): the ratsnest's links (x0, y0, x1, y1 runs) and each pour's fill as loops, by copper layer. */
export interface PcbBoardView {
  /** The board it is of, and its space's block record by handle; null and empty when the drawing is no design. */
  readonly board: number | null;
  readonly owner: string;
  readonly copperCount: number;
  /** Whether the board has an outline, and how many footprints stand on it (docs/mercator_command_ui_PRD.md D7). */
  readonly outlined: boolean;
  /** Where a shape on the outline layer ends without meeting another, x, y (command UI PRD D37). */
  readonly openEnds: readonly (readonly [number, number])[];
  /** An outline lies beside the edge, as a second board would (multi-board PRD F1). */
  readonly beside: boolean;
  /** The footprints, with the box a press on them is taken in (D43). */
  readonly parts: readonly BoardPart[];
  readonly ratsnest: readonly number[];
  /** The net of each of the ratsnest's lines. */
  readonly ratsnestNets: readonly number[];
  /** The pads, for what the pointer is on (command UI PRD D39): the part and the pad's number as `name`, and its net's name. */
  readonly pads: readonly {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly round: boolean;
    readonly polygon: readonly number[];
    readonly net: number;
    readonly netName: string;
    readonly name: string;
  }[];
  readonly fills: readonly { readonly copper: number; readonly net: number; readonly loops: readonly (readonly number[])[] }[];
  /**
   * The fills drawn, as tiles the renderer lays under the board's vectors (followups PRD D20, #894): the other sides' first, then the
   * current layer's, so the active side lies on top and every track over them.
   */
  readonly fillTiles: { readonly below: readonly Tile[]; readonly active: readonly Tile[] };
  /** §5.9 A10: the crosses over the parts the active variant leaves off, as runs, by owner (the board's or a sheet's block). */
  readonly unfitted: readonly { readonly owner: string; readonly segments: readonly number[] }[];
}

/** Marks a probe draws in one space: runs (x0, y0, x1, y1) and dots (x, y, radius). */
export interface PcbProbeMarks {
  readonly segments: readonly number[];
  readonly dots: readonly number[];
}

/** A cross-probe (§5.6 B3): the parts and nets a selection names, drawn on each board and each sheet (by its layout block). */
export interface PcbProbe {
  readonly boards: readonly (PcbProbeMarks & { readonly owner: string })[];
  readonly sheets: readonly (PcbProbeMarks & { readonly owner: string })[];
  readonly parts: readonly number[];
  readonly nets: readonly string[];
  /** What the net joins, when the probe is about one; else null. */
  readonly about: PcbNetAbout | null;
}

/** What a net joins (multi-board PRD D45): each pin as U1.4, with its board; null for one that is on none. */
export interface PcbNetAbout {
  readonly net: string;
  readonly ends: readonly { readonly name: string; readonly board: number | null; readonly connector: boolean }[];
}

/** What RULES and ZONE show (§5.6 B6, B7): the rules as they are, the nets and the copper layers from the top. */
export interface PcbRulesFacts {
  readonly settings: PcbRulesSettings;
  /** The makers of the design's boards, each once: what they can't make of a size counts over it. */
  readonly makers: readonly PcbMakerCopy[];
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
  /** The board it is on (`PcbBoard.id`); null for one of the schematic, and of a footprint's drawing. */
  readonly board: number | null;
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

/** A board's DRC markers; null for a board that wasn't checked this time, whose markers stand. */
export interface PcbBoardChecked {
  readonly board: number;
  readonly markers: readonly PcbMarker[] | null;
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
  | { readonly kind: 'stripPoints'; readonly points: StripPoints | null }
  | { readonly kind: 'pcbPins'; readonly total: number; readonly off: readonly PinOffGrid[] }
  /** The design's own markers (ERC, symbols, boards, connections), and each board's DRC apart, every board of the design in its order. */
  | { readonly kind: 'pcbErc'; readonly markers: readonly PcbMarker[]; readonly drc: readonly PcbBoardChecked[] }
  | { readonly kind: 'pcbComponents'; readonly components: readonly PcbComponentFacts[]; readonly blocks: readonly string[] }
  | { readonly kind: 'pcbDangling'; readonly owner: string; readonly ends: readonly (readonly [number, number])[]; readonly offGrid: readonly (readonly [number, number])[] }
  | { readonly kind: 'pcbExport'; readonly parts: readonly PcbPartExport[]; readonly simulation: SimulationSource | null }
  | { readonly kind: 'pcbBoard'; readonly state: PcbBoardState }
  | { readonly kind: 'pcbTray'; readonly choice: TrayChoice | null }
  | { readonly kind: 'pcbArrange'; readonly facts: ArrangeFacts | null }
  | { readonly kind: 'pcbStack'; readonly stack: BoardStack | null }
  | { readonly kind: 'pcbBoardView'; readonly view: PcbBoardView }
  | { readonly kind: 'pcbRouteBoard'; readonly board: RouteBoard | null }
  | { readonly kind: 'pcbAdvanced'; readonly answer: PcbAdvancedAnswer }
  | { readonly kind: 'pcbProbe'; readonly probe: PcbProbe }
  | { readonly kind: 'pcbRules'; readonly facts: PcbRulesFacts | null }
  | { readonly kind: 'pcbFabFacts'; readonly facts: PcbFabFacts | null }
  | { readonly kind: 'pcbFab'; readonly files: readonly FabFile[] }
  | { readonly kind: 'pcbTotalBom'; readonly file: FabFile | null }
  | { readonly kind: 'pcbCable'; readonly parts: readonly (Blob | Uint8Array)[] }
  | { readonly kind: 'pcbBom'; readonly parts: readonly PcbBomPart[] }
  | { readonly kind: 'pcbBoardExport'; readonly parts: readonly (Blob | Uint8Array)[] | null }
  /** The project's files, by their paths in the zip; none: the drawing is no design. */
  | { readonly kind: 'pcbKicad'; readonly files: readonly FabFile[] }
  /** `footprint`: the drawing is a footprint, which has a body; `body` null: none. */
  | { readonly kind: 'pcbBody3d'; readonly footprint: boolean; readonly body: Body3DSettings | null }
  /** `board` null: the drawing is no design. */
  | ({ readonly kind: 'pcbBoard3d' } & Board3DFacts)
  | { readonly kind: 'pcbLitCopper'; readonly items: readonly Item3D[] }
  | { readonly kind: 'links'; readonly links: readonly LinkFacts[] }
  | { readonly kind: 'linkAnchors'; readonly anchors: readonly LinkAnchorChoice[] }
  | { readonly kind: 'enclosure'; readonly facts: readonly EnclosureFacts[] | null }
  | { readonly kind: 'wholeDrawing'; readonly records: CadRecords };

/** `board`: the board a PCB question is about (`PcbBoard.id`, multi-board PRD D2), the one the page shows; the design's first without it. */
export type AnnotationRequest = { readonly type: 'annotation'; readonly seq: number; readonly query: AnnotationQuery; readonly board?: number };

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
