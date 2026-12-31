import type { PresetNode } from '@mintplayer/preset-diff';

/*
 * The tool sets (docs/mercator_tool_customization_PRD.md D4, D8, D23; docs/mercator_command_ui_PRD.md D12, D61): which windows
 * there are, their groups, their flyouts and their buttons, as data. What a user changes is kept as a diff over one of them, so an
 * id below that shipped is never renamed or given to something else; `tool-presets.spec.ts` compares them with a checked-in list.
 */

/** What the user is working on, as far as the tools and the windows differ: a drawing, a sheet of a design, its board, a symbol or a footprint. */
export type Situation = 'drawing' | 'sheet' | 'board' | 'part';
const DESIGN: readonly Situation[] = ['sheet', 'board'];
/** Also in a symbol or a footprint, which is a few lines and pads: its own tools, drawing and editing stand open (D62). */
const ALL_BUT_DRAWING: readonly Situation[] = [...DESIGN, 'part'];
const EVERYWHERE: readonly Situation[] = ['drawing', 'sheet', 'board', 'part'];

/** What a window, a group, a flyout or a button is. A window and a group have a title or a name, a button has a command. */
export interface ToolData {
  /** The translation key of a window or a group that ships with a set. */
  readonly title?: string;
  /** What the user calls it, over the title. */
  readonly name?: string;
  /** A window's icon in the top bar. One of the user's own takes its first button's (D21). */
  readonly icon?: string;
  /** The viewer command a button runs. */
  readonly command?: string;
  /** Several buttons behind one: a click runs the first, a right click lists them (command UI PRD D9). */
  readonly flyout?: true;
  /** Where a group starts folded under its name (D62). Without it a group starts open. */
  readonly folded?: readonly Situation[];
  /** A group that shows no name and never folds: the tools that are always at hand. */
  readonly plain?: true;
  /** A window or a group that shipped and holds nothing of the set now (D61): it shows only with something of the user's in it. */
  readonly spare?: true;
}

/** A window (its id is its pane's name), a group in it (`draw/circles`), a flyout (`fly:circle`) or a button (`cmd:line`). */
export type ToolNode = PresetNode<ToolData>;
/** The windows, in the Windows menu's order. */
export type ToolTree = readonly ToolNode[];

/** The sets a user can choose. "All tools" is what who never chose has. */
export type ToolSetId = 'all' | 'autocad' | 'pythagoras';

/** A button of a set: the command's id, prefixed, since `measure` is a window and a command. */
export const buttonId = (command: string): string => `cmd:${command}`;
/** A flyout of a set. */
export const flyoutId = (name: string): string => `fly:${name}`;

const button = (command: string): ToolNode => ({ id: buttonId(command), data: { command } });
/** Variants of one command behind one button; the first is the one a click runs. */
const flyout = (name: string, ...commands: readonly string[]): ToolNode => ({ id: flyoutId(name), data: { flyout: true }, children: commands.map(button) });
const group = (id: string, title: string, buttons: readonly (string | ToolNode)[], rest: ToolData = {}): ToolNode => ({
  id,
  data: { title, ...rest },
  children: buttons.map((item) => (typeof item === 'string' ? button(item) : item)),
});
const window = (pane: string, title: string, icon: string, groups: readonly ToolNode[]): ToolNode => ({ id: pane, data: { title, icon }, children: groups });

/** A group, or a window with the groups it had, that holds nothing of the set any more. */
const spareGroup = (id: string, title: string): ToolNode => ({ id, data: { title, spare: true }, children: [] });
const spareWindow = (pane: string, title: string, icon: string, ...groups: readonly ToolNode[]): ToolNode => ({ id: pane, data: { title, icon, spare: true }, children: groups });

/** The window every tool stands in; AutoCAD's set has those that change things in one of their own. */
export const TOOLS_PANE = 'draw';
export const MODIFY_PANE = 'modify';

// ---- The groups, by verb (command UI PRD §6) --------------------------------------------------------------------------

/** Always at hand, in six buttons: one line of the column. Add and Remove are a finger's, for Shift and Ctrl. */
const NAVIGATE = group(
  'navigate/main',
  'app.toolGroupNavigate',
  [
    flyout('select', 'select', 'lasso', 'quickSelect'),
    'pan',
    flyout('zoom', 'zoomExtents', 'zoomWindow', 'zoomIn', 'zoomOut'),
    flyout('measure', 'measureDistance', 'measureArea', 'measureAngle', 'measurePoint'),
    'layers',
    'properties',
    'selectAdd',
    'selectRemove',
  ],
  { plain: true },
);

/** The tools of a symbol and of a footprint drawing (PCB PRD §5.4 L6); no other drawing shows them (`toolShown`). */
const PART = group('draw/pcb', 'app.toolGroupPcb', ['pcbPin', 'pcbPad', 'pcbPlaceholder', 'pcbPin1', 'pcbPinsOnGrid', 'pcbBody3d']);

/** A design's parts and wires on a sheet, and its parts on the board: each tab shows its own (D8). */
const PLACE = group('draw/pcbSchematic', 'app.toolGroupPcbPlace', [
  'pcbPlace',
  'pcbPower',
  flyout('wire', 'pcbWire', 'pcbBus'),
  flyout('netLabel', 'pcbLabel', 'pcbGlobalLabel', 'pcbHierLabel'),
  'pcbNoConnect',
  'pcbJunction',
  'pcbSheetSymbol',
  'pcbAddUnit',
  flyout('boardSymbol', 'pcbBoardSymbol', 'pcbCompleteSymbol'),
  flyout('placeBoard', 'pcbPlaceBoard', 'pcbPlaceAll'),
  'pcbMove',
  'pcbFlip',
  flyout('sendToBoard', 'pcbSend', 'pcbFootprint'),
  'pcbSimulation',
]);
/** The instruments of the simulation (docs/mercator_simulation_PRD.md D7). Folded: a sheet is drawn before it is simulated, and a board has none. */
const SIMULATE = group(
  'draw/pcbSimulation',
  'app.toolGroupPcbSimulation',
  ['pcbSimulate', 'pcbOpenInstrument', 'pcbSupply', 'pcbMultimeter', 'pcbProbe', 'pcbOscilloscope', 'pcbGenerator', 'pcbSource', 'pcbBode', 'pcbWattmeter', 'pcbLogicAnalyser', 'pcbClock', 'pcbWordGenerator'],
  { folded: DESIGN },
);
const BOARD = group('draw/pcbBoard', 'app.toolGroupPcbBoard', [
  'pcbOutline',
  'pcbHole',
  'pcbKeepOut',
  'pcbSilkImage',
  flyout('boardSetup', 'pcbBoardSetup', 'pcbStackup', 'pcbRules'),
  flyout('boards', 'pcbNewBoard', 'pcbNewImplementation', 'pcbSplit', 'pcbTakeLayout', 'pcbConnections', 'pcbPanel'),
]);
const COPPER = group('draw/pcbCopper', 'app.toolGroupPcbCopper', [
  flyout('route', 'pcbRoute', 'pcbTrackSize', 'pcbDiffPair', 'pcbDrag', 'pcbRipup'),
  flyout('via', 'pcbVia', 'pcbViaSize'),
  'pcbAutoroute',
  'pcbZone',
  'pcbTeardrops',
  flyout('lengths', 'pcbTune', 'pcbLengthGroup', 'pcbLengths'),
]);
const CHECK = group('draw/pcbCheck', 'app.toolGroupPcbCheck', ['pcbAnnotate', 'pcbErc', 'pcbDrc', flyout('swap', 'pcbPinSwap', 'pcbGateSwap'), 'pcbFreeze']);
const OUTPUTS = group(
  'draw/pcbOutputs',
  'app.toolGroupPcbOutputs',
  [
    'pcbBoard3d',
    'pcbBelow',
    'pcbBom',
    'pcbFab',
    flyout('boardExport', 'pcbBoardExport', 'pcbKicadExport'),
    'pcbVariants',
    flyout('library', 'pcbUpdate', 'pcbSaveLibrary'),
  ],
  { folded: ['sheet'] },
);

const DRAW = group(
  'draw/lines',
  'app.draw',
  [
    'line',
    'polyline',
    flyout('construction', 'xline', 'ray'),
    flyout('parallel', 'parallel', 'perpendicular', 'drawParallel', 'bisector'),
    flyout('circle', 'circle', 'circle2p', 'circle3p', 'circleTtr', 'circleTtt'),
    flyout('arc', 'arc', 'arcSce', 'arcSer', 'arcContinue'),
    flyout('ellipse', 'ellipse', 'ellipseCenter', 'ellipseArc'),
    'spline',
    'rectangle',
    'polygon',
    'plane',
    // What has a height (3D views PRD D25).
    flyout('space', 'extrude', 'face3d'),
    'point',
    'insertSymbol',
    flyout('text', 'text', 'mtext'),
    // The style drawing's, which no other drawing shows.
    'hotspot',
    'snapPoint',
  ],
  { folded: DESIGN },
);

const EDIT = group('modify/transform', 'app.toolGroupEdit', [
  'move',
  'copy',
  'rotate',
  'mirror',
  'scale',
  'stretch',
  flyout('array', 'array', 'arrayrect', 'arraypolar', 'arraypath'),
  'align',
  // Closed shapes as one (D38).
  flyout('combine', 'union', 'subtract', 'intersect'),
  'matchProperties',
  'explode',
  'erase',
]);
const EDGES = group(
  'modify/edges',
  'app.toolGroupEdges',
  [
    'offset',
    flyout('trim', 'trim', 'trimSelected', 'connectTrim'),
    flyout('extend', 'extend', 'extendSelected', 'lengthen', 'lengthenLine'),
    flyout('break', 'break', 'split', 'removeSlice'),
    'join',
    flyout('corner', 'fillet', 'chamfer'),
    flyout('divide', 'divide', 'measure'),
    'reverse',
    'overkill',
  ],
  { folded: ALL_BUT_DRAWING },
);

const DIMENSIONS = group(
  'annotate/dimensions',
  'app.toolGroupDimensions',
  [
    flyout('dimension', 'dimLinear', 'dimAligned', 'dimRadius', 'dimDiameter', 'dimAngular', 'dimArc', 'dimOrdinate', 'quickDim'),
    flyout('chained', 'dimContinue', 'dimBaseline'),
    flyout('leader', 'multileader', 'leader', 'leaderText', 'multileaderEdit'),
    flyout('dimEdit', 'dimText', 'dimTextEdit', 'dimFlip', 'dimOverride', 'dimDissociate', 'dimReassociate', 'typedNumbers'),
    flyout('styles', 'dimStyle', 'dimApplyStyle', 'leaderStyle', 'textStyle', 'textStyleCurrent'),
    flyout('tables', 'boundaryLabels', 'labelsRefresh', 'coordinateTable', 'coordinatesCsv', 'legend', 'northArrow', 'scaleBar', 'tablesRefresh'),
  ],
  { folded: ALL_BUT_DRAWING },
);

/** The survey points (docs/mercator_surveying_PRD.md), and dividing a parcel with the parcels' form (D23, D24 there). */
const SURVEY = group(
  'survey/main',
  'app.windowSurvey',
  [
    'points',
    'importPoints',
    'jobCorrections',
    'redrawCodes',
    flyout('pointEdit', 'renumber', 'arrangeLabels', 'fitPoints'),
    flyout('strip', 'findLines', 'fitLine', 'stripCopy', 'stripRemove', 'sideView'),
    flyout('survey', 'surveyPolar', 'surveyIntersectBearings', 'surveyIntersectDistances', 'surveyIntersectBearingDistance', 'surveyPerpendicularFoot', 'surveyStation', 'surveyInverse'),
    flyout('parcels', 'divideParcel', 'parcels'),
  ],
  { folded: EVERYWHERE },
);

/** Blocks with attributes, pictures, PDFs, and links to other documents (annotation PRD M6; PCB PRD §5.8 J5, J7). */
const INSERT = group(
  'insert/blocks',
  'app.windowInsert',
  [
    flyout('block', 'insertBlock', 'blockBase', 'blockRename', 'blockPurge', 'replacedFonts'),
    'makeBlock',
    flyout('attributes', 'attdef', 'attdefEdit', 'attedit', 'attsync', 'attributeTable', 'titleBlock', 'updateField'),
    flyout('picture', 'imagePlace', 'imageClip', 'imageAdjust', 'imageFrame', 'imageToBack', 'imageReplace', 'imageManager'),
    flyout('pdf', 'pdfPlace', 'pdfClip', 'pdfAdjust', 'pdfScale', 'pdfLayers', 'pdfReplace'),
    flyout('links', 'linkReference', 'linkTie', 'links'),
  ],
  { folded: EVERYWHERE },
);

/** The sheets, their views, the check of a boundary plan and the plot (annotation PRD D9 to D16, D24). */
const SHEETS = group(
  'sheets/sheets',
  'app.toolGroupSheetsPlot',
  [
    flyout('sheetNew', 'sheetNew', 'sheetFromTemplate', 'sheetCopy'),
    flyout('sheet', 'sheetSetup', 'sheetRename', 'sheetMove', 'sheetSaveTemplate', 'sheetDelete'),
    flyout('view', 'viewAdd', 'viewScale', 'viewTurn', 'viewLock', 'viewOnOff', 'viewFreeze', 'viewClip', 'viewCorrection', 'viewShow'),
    'plotCheck',
    'plot',
    'penTables',
  ],
  { folded: EVERYWHERE },
);

const ORGANISE = group(
  'organise/main',
  'app.windowOrganise',
  [
    flyout('group', 'group', 'ungroup', 'groupedit'),
    'toggleGroups',
    flyout('order', 'draworder', 'texttofront'),
    flyout('hide', 'hideobjects', 'isolateobjects', 'unisolateobjects'),
    flyout('nodes', 'linkVertices', 'detach', 'detachAll', 'checkNodes'),
    'updateFromLibrary',
  ],
  { folded: EVERYWHERE },
);

const COORDINATES = group(
  'ucs/main',
  'app.windowCoordinateSystems',
  [flyout('ucs', 'ucs', 'ucsObject', 'ucsTemporary', 'ucsWorld', 'ucsPrevious'), 'ucsPanel', 'planView', 'setCrs', 'convertCrs'],
  { folded: EVERYWHERE },
);

// ---- What shipped and is empty now ------------------------------------------------------------------------------------

const DRAW_SPARE = [
  spareGroup('draw/circles', 'app.toolGroupCircles'),
  spareGroup('draw/constructions', 'app.toolGroupConstructions'),
  spareGroup('draw/shapes', 'app.toolGroupShapes'),
  spareGroup('draw/points', 'app.toolGroupPoints'),
];
const MODIFY_SPARE = [spareGroup('modify/cleanup', 'app.toolGroupCleanup'), spareGroup('modify/combine', 'app.toolGroupCombine')];
/** The Select window of before, which the pointer's tools stood in. */
export const SELECT_PANE = 'select';
const SPARE_BEFORE: ToolTree = [
  spareWindow(SELECT_PANE, 'app.windowSelect', 'tool-select', spareGroup('select/main', 'app.windowSelect')),
  spareWindow('navigate', 'app.windowView', 'tool-zoomExtents'),
  spareWindow('measure', 'app.measure', 'tool-measureDistance', spareGroup('measure/main', 'app.measure')),
];
const SPARE_AFTER: ToolTree = [
  spareWindow(
    'annotate',
    'app.windowAnnotate',
    'tool-text',
    spareGroup('annotate/main', 'app.windowAnnotate'),
    spareGroup('annotate/dimensionEdit', 'app.toolGroupDimensionEdit'),
    spareGroup('annotate/leaders', 'app.toolGroupLeaders'),
    spareGroup('annotate/labels', 'app.toolGroupLabels'),
    spareGroup('annotate/tables', 'app.toolGroupTables'),
  ),
  spareWindow('sheets', 'app.windowSheets', 'tool-sheetNew', spareGroup('sheets/views', 'app.toolGroupViews'), spareGroup('sheets/plot', 'app.toolGroupPlot')),
  spareWindow('insert', 'app.windowInsert', 'tool-insertBlock', spareGroup('insert/pictures', 'app.toolGroupPictures'), spareGroup('insert/references', 'app.toolGroupReferences')),
  spareWindow('survey', 'app.windowSurvey', 'tool-survey', spareGroup('survey/constructions', 'app.toolGroupConstructions'), spareGroup('survey/parcels', 'app.toolGroupParcels')),
  spareWindow('organise', 'app.windowOrganise', 'tool-group'),
  spareWindow('properties', 'app.windowProperties', 'tool-properties', spareGroup('properties/main', 'app.windowProperties')),
  spareWindow('ucs', 'app.windowCoordinateSystems', 'tool-ucs'),
];

// ---- The sets ---------------------------------------------------------------------------------------------------------

/**
 * Every tool in one column (D61): what is always at hand, the design's or the part's own, then draw, edit, dimensions, and what is
 * needed less, folded. Every command stands in exactly one place. The rest are the keyboard's and the bars' (Undo and Redo, Import
 * into, the size toggle in the Windows menu, ...).
 */
const ALL: ToolTree = [
  ...SPARE_BEFORE,
  window(TOOLS_PANE, 'app.windowTools', 'tools', [
    NAVIGATE,
    PART,
    PLACE,
    SIMULATE,
    BOARD,
    COPPER,
    CHECK,
    OUTPUTS,
    DRAW,
    EDIT,
    EDGES,
    DIMENSIONS,
    SURVEY,
    INSERT,
    SHEETS,
    ORGANISE,
    COORDINATES,
    ...DRAW_SPARE,
  ]),
  ...SPARE_AFTER,
  spareWindow(MODIFY_PANE, 'app.modify', 'tool-move', ...MODIFY_SPARE),
];

const titled = (node: ToolNode, title: string): ToolNode => ({ ...node, data: { ...node.data, title } });

/** AutoCAD's: Draw at the left edge and Modify at the right, with its names for the groups (D12). */
const AUTOCAD: ToolTree = [
  ...SPARE_BEFORE,
  window(TOOLS_PANE, 'app.draw', 'tool-line', [
    NAVIGATE,
    PART,
    PLACE,
    SIMULATE,
    BOARD,
    COPPER,
    CHECK,
    OUTPUTS,
    DRAW,
    titled(DIMENSIONS, 'app.toolGroupAnnotation'),
    titled(INSERT, 'app.toolGroupBlock'),
    SURVEY,
    SHEETS,
    ...DRAW_SPARE,
  ]),
  ...SPARE_AFTER,
  window(MODIFY_PANE, 'app.modify', 'tool-move', [titled(EDIT, 'app.modify'), EDGES, ORGANISE, COORDINATES, ...MODIFY_SPARE]),
];

/** The line tools of one program that the other's set leaves out (D23; docs/mercator_line_tools_PRD.md D1, F5). */
export const AUTOCAD_LINE_TOOLS: readonly string[] = ['trim', 'extend', 'lengthen', 'break'];
export const PYTHAGORAS_LINE_TOOLS: readonly string[] = ['extendSelected', 'trimSelected', 'connectTrim', 'lengthenLine', 'removeSlice', 'split'];

/** The tree without these commands' buttons: the ids and the order of what stays are the same. */
const without = (tree: ToolTree, commands: readonly string[]): ToolTree =>
  tree.map((node) =>
    node.children === undefined
      ? node
      : { ...node, children: without(node.children.filter((child) => child.data.command === undefined || !commands.includes(child.data.command)), commands) },
  );

export interface ToolSet {
  readonly id: ToolSetId;
  /** The translation key of its name. */
  readonly title: string;
  readonly tree: ToolTree;
}

/** The sets, in the order the Customize window lists them. The first is what a user who never chose has. */
export const TOOL_SETS: readonly [ToolSet, ...ToolSet[]] = [
  { id: 'all', title: 'app.toolSetAll', tree: ALL },
  { id: 'autocad', title: 'app.shortcutsPresetAutocad', tree: without(AUTOCAD, PYTHAGORAS_LINE_TOOLS) },
  { id: 'pythagoras', title: 'app.shortcutsPresetPythagoras', tree: without(ALL, AUTOCAD_LINE_TOOLS) },
];

export const DEFAULT_TOOL_SET: ToolSetId = TOOL_SETS[0].id;

/** A set by its id, whatever was stored: an unknown one is the default. */
export const toolSetOf = (id: unknown): ToolSet => TOOL_SETS.find((set) => set.id === id) ?? TOOL_SETS[0];
