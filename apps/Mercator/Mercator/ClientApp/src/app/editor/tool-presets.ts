import { DIMENSION_EDIT_GROUP, DIMENSION_GROUP, LABEL_GROUP, PLOT_CHECK_GROUP, TABLE_GROUP } from '../viewer/dimensions/annotate-commands';
import { BLOCK_COMMANDS, DRAFTING_COMMANDS, IMAGE_COMMANDS, LEADER_COMMANDS, LINK_COMMANDS, LINKS_WINDOW, SHEET_COMMANDS, UNDERLAY_COMMANDS, NODE_COMMANDS, ORGANISE_COMMANDS, PARCEL_COMMANDS, POINT_COMMANDS, SURVEY_COMMANDS, TEXT_STYLE_COMMANDS, UCS_COMMANDS } from '@mintplayer/mercator-snap';
import type { PresetNode } from '@mintplayer/preset-diff';

/*
 * The tool sets (docs/mercator_tool_customization_PRD.md D4, D8, D23): which windows there are, their groups and their
 * buttons, as data. What a user changes is kept as a diff over one of them, so an id below that shipped is never renamed
 * or given to something else; `tool-presets.spec.ts` compares them with a checked-in list.
 */

/** What a window, a group or a button is. A window and a group have a title or a name, a button has a command. */
export interface ToolData {
  /** The translation key of a window or a group that ships with a set. */
  readonly title?: string;
  /** What the user calls it, over the title. */
  readonly name?: string;
  /** A window's icon in the top bar. One of the user's own takes its first button's (D21). */
  readonly icon?: string;
  /** The viewer command a button runs. */
  readonly command?: string;
}

/** A window (its id is its pane's name), a group in it (`draw/circles`) or a button (`cmd:line`). */
export type ToolNode = PresetNode<ToolData>;
/** The windows, in the Windows menu's order. */
export type ToolTree = readonly ToolNode[];

/** The sets a user can choose. "All tools" is what who never chose has. */
export type ToolSetId = 'all' | 'autocad' | 'pythagoras';

/** A button of a set: the command's id, prefixed, since `measure` is a window and a command. */
export const buttonId = (command: string): string => `cmd:${command}`;

const buttons = (commands: readonly string[]): ToolNode[] => commands.map((command) => ({ id: buttonId(command), data: { command } }));

/** A window of one group, which is called what the window is. */
const single = (pane: string, title: string, icon: string, commands: readonly string[]): ToolNode => ({
  id: pane,
  data: { title, icon },
  children: [{ id: `${pane}/main`, data: { title }, children: buttons(commands) }],
});

const grouped = (pane: string, title: string, icon: string, groups: readonly (readonly [key: string, title: string, commands: readonly string[]])[]): ToolNode => ({
  id: pane,
  data: { title, icon },
  children: groups.map(([key, groupTitle, commands]) => ({ id: `${pane}/${key}`, data: { title: groupTitle }, children: buttons(commands) })),
});

const organise = (view: boolean): string[] => ORGANISE_COMMANDS.filter((c) => (c.group === 'view') === view).map((c) => c.id);

/** The Select window, which holds the pointer's tools and the selecting modes (the re-group, D12). */
export const SELECT_PANE = 'select';

/**
 * Every tool, by the owner's map of 2026-12-08 (docs/mercator_point_on_shape_PRD.md S6, D12): one task to a window, and
 * every command in exactly one place. The rest are the keyboard's and the bars' (Undo and Redo, Import into, the size
 * toggle in the Windows menu, ...).
 */
const ALL: ToolTree = [
  single(SELECT_PANE, 'app.windowSelect', 'tool-select', ['select', 'lasso', 'selectAdd', 'selectRemove', 'toggleGroups', 'quickSelect']),
  // The Navigate window, titled View: Pan (the map moves it here from the lasso PRD D1's Select window, the newer
  // approval winning), the zooms, Plan view and the commands that hide objects.
  single('navigate', 'app.windowView', 'tool-zoomExtents', ['pan', 'zoomIn', 'zoomOut', 'zoomWindow', 'zoomExtents', 'planView', ...organise(true)]),
  single('measure', 'app.measure', 'tool-measureDistance', ['measureDistance', 'measureArea', 'measureAngle', 'measurePoint']),
  grouped('draw', 'app.draw', 'tool-line', [
    ['lines', 'app.toolGroupLines', ['line', 'polyline', 'xline', 'ray']],
    [
      'circles',
      'app.toolGroupCircles',
      ['circle', 'circle2p', 'circle3p', 'circleTtr', 'circleTtt', 'arc', 'arcSce', 'arcSer', 'arcContinue', 'ellipse', 'ellipseCenter', 'ellipseArc', 'spline'],
    ],
    ['constructions', 'app.toolGroupConstructions', ['parallel', 'perpendicular', 'drawParallel', 'bisector']],
    ['shapes', 'app.toolGroupShapes', ['rectangle', 'polygon', 'plane']],
    ['points', 'app.toolGroupPoints', ['point', 'insertSymbol', 'hotspot', 'snapPoint']],
    // PCB PRD §5.4 L6: the tools of a symbol and of a footprint drawing; no other drawing shows them (`toolShown`).
    ['pcb', 'app.toolGroupPcb', ['pcbPin', 'pcbPad', 'pcbPlaceholder', 'pcbPin1', 'pcbBody3d', 'pcbPinsOnGrid']],
    // PCB PRD §5.5 C2: a design's schematic tools; no other drawing shows them.
    // §5.9 A9: the sheet symbols, hierarchical labels and buses, the multi-unit parts and the swaps.
    [
      'pcbSchematic',
      'app.toolGroupPcbSchematic',
      [
        'pcbPlace',
        'pcbAddUnit',
        'pcbWire',
        'pcbBus',
        'pcbLabel',
        'pcbGlobalLabel',
        'pcbHierLabel',
        'pcbSheetSymbol',
        'pcbPower',
        'pcbNoConnect',
        'pcbJunction',
        'pcbAnnotate',
        'pcbPinSwap',
        'pcbGateSwap',
        'pcbErc',
        'pcbUpdate',
        'pcbSaveLibrary',
      ],
    ],
    // PCB PRD §5.6: a design's board tools; no other drawing shows them. §5.9 A2, A3, A6, A8: the autorouter, pairs, lengths,
    // keep-outs and teardrops, the stack-up.
    [
      'pcbBoard',
      'app.toolGroupPcbBoard',
      [
        'pcbBoardSetup',
        'pcbStackup',
        'pcbOutline',
        'pcbKeepOut',
        'pcbPlaceBoard',
        'pcbPlaceAll',
        'pcbMove',
        'pcbFlip',
        'pcbRoute',
        'pcbVia',
        'pcbAutoroute',
        'pcbRipup',
        'pcbDrag',
        'pcbDiffPair',
        'pcbLengthGroup',
        'pcbTune',
        'pcbLengths',
        'pcbZone',
        'pcbTeardrops',
        'pcbHole',
        'pcbSilkImage',
        'pcbRules',
        'pcbDrc',
        'pcbFreeze',
      ],
    ],
    // §5.7 F4-F6: what the board makes: the BOM, the fab's files, the board as a drawing. §5.9 A10: the assembly variants.
    ['pcbOutputs', 'app.toolGroupPcbOutputs', ['pcbBom', 'pcbVariants', 'pcbFab', 'pcbBoardExport', 'pcbBoard3d', 'pcbKicadExport']],
  ]),
  // Annotation PRD D4 to D8, D23 (and M2): what is written on the plan. The texts keep the window's first group (its id stays), with
  // the text styles beside them; dimensions, leaders, labels and tables follow. The sheets and the inserted things have windows of
  // their own (D30): in this one they made a bar of 820 px, taller than a screen.
  grouped('annotate', 'app.windowAnnotate', 'tool-text', [
    ['main', 'app.windowAnnotate', [...DRAFTING_COMMANDS.filter((c) => c.group === 'annotate').map((c) => c.id), ...TEXT_STYLE_COMMANDS.map((c) => c.id)]],
    ['dimensions', 'app.toolGroupDimensions', DIMENSION_GROUP],
    ['dimensionEdit', 'app.toolGroupDimensionEdit', DIMENSION_EDIT_GROUP],
    ['leaders', 'app.toolGroupLeaders', LEADER_COMMANDS.map((c) => c.id)],
    ['labels', 'app.toolGroupLabels', LABEL_GROUP],
    ['tables', 'app.toolGroupTables', TABLE_GROUP],
  ]),
  // Annotation PRD D9, D10, D12, D24 and the plot (D13 to D16): the sheets, their views, the check of a boundary plan and the plot.
  grouped('sheets', 'app.windowSheets', 'tool-sheetNew', [
    ['sheets', 'app.toolGroupSheets', SHEET_COMMANDS.filter((c) => c.id.startsWith('sheet')).map((c) => c.id)],
    ['views', 'app.toolGroupViews', SHEET_COMMANDS.filter((c) => c.id.startsWith('view')).map((c) => c.id)],
    ['plot', 'app.toolGroupPlot', [...PLOT_CHECK_GROUP, 'plot', 'penTables']],
  ]),
  // Annotation PRD M6, D17, D26: blocks with attributes (and the fonts their texts replace), pictures and PDFs.
  grouped('insert', 'app.windowInsert', 'tool-insertBlock', [
    ['blocks', 'app.toolGroupBlocks', [...BLOCK_COMMANDS.map((c) => c.id), 'replacedFonts']],
    ['pictures', 'app.toolGroupPictures', [...IMAGE_COMMANDS, ...UNDERLAY_COMMANDS].map((c) => c.id)],
    // PCB PRD §5.8 J5, J7: references to other documents, ties, and the Links window.
    ['references', 'app.toolGroupReferences', [...LINK_COMMANDS.map((c) => c.id), LINKS_WINDOW]],
  ]),
  // The survey points (docs/mercator_surveying_PRD.md); the Point tool itself draws, and stands with those.
  grouped('survey', 'app.windowSurvey', 'tool-survey', [
    ['main', 'app.toolGroupSurveyPoints', ['points', 'importPoints', 'redrawCodes', ...POINT_COMMANDS.map((c) => c.id)]],
    ['constructions', 'app.toolGroupConstructions', SURVEY_COMMANDS.map((c) => c.id)],
    // Dividing a parcel and the parcels' form (D23, D24).
    ['parcels', 'app.toolGroupParcels', PARCEL_COMMANDS.map((c) => c.id)],
  ]),
  grouped('modify', 'app.modify', 'tool-move', [
    ['transform', 'app.toolGroupTransform', ['move', 'copy', 'rotate', 'scale', 'mirror', 'align', 'stretch', 'array', 'arrayrect', 'arraypolar', 'arraypath']],
    [
      'edges',
      'app.toolGroupEdges',
      [
        'offset', 'trim', 'extend', 'extendSelected', 'trimSelected', 'connectTrim', 'lengthen', 'lengthenLine', 'removeSlice', 'split', 'break',
        'join', 'fillet', 'chamfer', 'divide', 'measure',
      ],
    ],
    ['cleanup', 'app.toolGroupCleanup', ['erase', 'explode', 'overkill', 'reverse']],
    // Closed shapes as one (command UI PRD D38).
    ['combine', 'app.toolGroupCombine', ['union', 'subtract', 'intersect']],
  ]),
  single('organise', 'app.windowOrganise', 'tool-group', [...organise(false), ...NODE_COMMANDS.map((c) => c.id)]),
  single('properties', 'app.windowProperties', 'tool-properties', ['layers', 'properties', 'matchProperties', 'updateFromLibrary']),
  single('ucs', 'app.windowCoordinateSystems', 'tool-ucs', [...UCS_COMMANDS.map((c) => c.id), 'ucsPanel', 'setCrs', 'convertCrs']),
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
  { id: 'autocad', title: 'app.shortcutsPresetAutocad', tree: without(ALL, PYTHAGORAS_LINE_TOOLS) },
  { id: 'pythagoras', title: 'app.shortcutsPresetPythagoras', tree: without(ALL, AUTOCAD_LINE_TOOLS) },
];

export const DEFAULT_TOOL_SET: ToolSetId = TOOL_SETS[0].id;

/** A set by its id, whatever was stored: an unknown one is the default. */
export const toolSetOf = (id: unknown): ToolSet => TOOL_SETS.find((set) => set.id === id) ?? TOOL_SETS[0];
