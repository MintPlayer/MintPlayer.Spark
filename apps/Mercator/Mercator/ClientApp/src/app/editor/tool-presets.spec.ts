import { DRAFTING_COMMANDS, MODIFY_COMMANDS, NODE_COMMANDS, ORGANISE_COMMANDS, PARCEL_COMMANDS, POINT_COMMANDS, SURVEY_COMMANDS, UCS_COMMANDS, BLOCK_COMMANDS, TEXT_STYLE_COMMANDS, SHEET_COMMANDS, IMAGE_COMMANDS, UNDERLAY_COMMANDS, PCB_COMMANDS, PCB_DESIGN_COMMANDS, LINK_COMMANDS, LINKS_WINDOW } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { ANNOTATE_COMMANDS } from '../viewer/dimensions/annotate-commands';
import translations from '../../../../App_Data/translations.json';
import { VIEWER_COMMANDS } from '../viewer/viewer-commands';
import { TOOL_ICONS } from './tool-icons';
import { APP_ICONS } from '../icons';
import { toolShown } from './tool-commands';
import { AUTOCAD_LINE_TOOLS, buttonId, DEFAULT_TOOL_SET, PYTHAGORAS_LINE_TOOLS, TOOL_SETS, toolSetOf, type Situation, type ToolNode, type ToolTree } from './tool-presets';
import { barGroups, usedWindows } from './tool-tree';

/**
 * Every id that shipped (docs/mercator_tool_customization_PRD.md D8): the groups, by their window, and what a user's change can name of
 * them. A change names windows, groups, flyouts and buttons by these, so a line is only ever added here: never change an id, and never
 * give one that is gone to something else.
 */
const SHIPPED_GROUPS =
  'select/main navigate/main measure/main draw/lines draw/circles draw/constructions draw/shapes draw/points draw/pcb draw/pcbSchematic draw/pcbBoard draw/pcbOutputs ' +
  'annotate/main annotate/dimensions annotate/dimensionEdit annotate/leaders annotate/labels annotate/tables sheets/sheets sheets/views sheets/plot ' +
  'insert/blocks insert/pictures insert/references survey/main survey/constructions survey/parcels modify/transform modify/edges modify/cleanup modify/combine ' +
  'organise/main properties/main ucs/main ' +
  // Command UI PRD D61.
  'draw/pcbCopper draw/pcbCheck ' +
  // Simulation PRD D7.
  'draw/pcbSimulation';
const SHIPPED_WINDOWS = 'select navigate measure draw annotate sheets insert survey organise properties ucs modify';
/** The flyouts, each with the group it stands in and its buttons, the default first (command UI PRD D9, D61). */
const FLYOUTS: Readonly<Record<string, string>> = {
  'navigate/main fly:select': 'select lasso quickSelect',
  'navigate/main fly:zoom': 'zoomExtents zoomWindow zoomIn zoomOut',
  'navigate/main fly:measure': 'measureDistance measureArea measureAngle measurePoint',
  'draw/pcbSchematic fly:wire': 'pcbWire pcbBus',
  'draw/pcbSchematic fly:netLabel': 'pcbLabel pcbGlobalLabel pcbHierLabel',
  'draw/pcbSchematic fly:placeBoard': 'pcbPlaceBoard pcbPlaceAll',
  'draw/pcbSchematic fly:sendToBoard': 'pcbSend pcbFootprint',
  'draw/pcbSchematic fly:boardSymbol': 'pcbBoardSymbol pcbCompleteSymbol',
  'draw/pcbBoard fly:boardSetup': 'pcbBoardSetup pcbStackup pcbRules',
  'draw/pcbBoard fly:boards': 'pcbNewBoard pcbNewImplementation pcbSplit pcbTakeLayout pcbConnections pcbPanel',
  'draw/pcbCopper fly:route': 'pcbRoute pcbTrackSize pcbDiffPair pcbDrag pcbRipup',
  'draw/pcbCopper fly:via': 'pcbVia pcbViaSize',
  'draw/pcbCopper fly:lengths': 'pcbTune pcbLengthGroup pcbLengths',
  'draw/pcbCheck fly:swap': 'pcbPinSwap pcbGateSwap',
  'draw/pcbOutputs fly:boardExport': 'pcbBoardExport pcbKicadExport',
  'draw/pcbOutputs fly:library': 'pcbUpdate pcbSaveLibrary',
  'draw/lines fly:construction': 'xline ray',
  'draw/lines fly:parallel': 'parallel perpendicular drawParallel bisector',
  'draw/lines fly:circle': 'circle circle2p circle3p circleTtr circleTtt',
  'draw/lines fly:arc': 'arc arcSce arcSer arcContinue',
  'draw/lines fly:ellipse': 'ellipse ellipseCenter ellipseArc',
  'draw/lines fly:space': 'extrude face3d',
  'draw/lines fly:text': 'text mtext',
  'modify/transform fly:array': 'array arrayrect arraypolar arraypath',
  'modify/transform fly:combine': 'union subtract intersect',
  'modify/edges fly:trim': 'trim trimSelected connectTrim',
  'modify/edges fly:extend': 'extend extendSelected lengthen lengthenLine',
  'modify/edges fly:break': 'break split removeSlice',
  'modify/edges fly:corner': 'fillet chamfer',
  'modify/edges fly:divide': 'divide measure',
  'annotate/dimensions fly:dimension': 'dimLinear dimAligned dimRadius dimDiameter dimAngular dimArc dimOrdinate quickDim',
  'annotate/dimensions fly:chained': 'dimContinue dimBaseline',
  'annotate/dimensions fly:leader': 'multileader leader leaderText multileaderEdit',
  'annotate/dimensions fly:dimEdit': 'dimText dimTextEdit dimFlip dimOverride dimDissociate dimReassociate typedNumbers',
  'annotate/dimensions fly:styles': 'dimStyle dimApplyStyle leaderStyle textStyle textStyleCurrent',
  'annotate/dimensions fly:tables': 'boundaryLabels labelsRefresh coordinateTable coordinatesCsv legend northArrow scaleBar tablesRefresh',
  'survey/main fly:pointEdit': 'renumber arrangeLabels fitPoints',
  'survey/main fly:strip': 'findLines fitLine stripCopy stripRemove sideView',
  'survey/main fly:survey': 'surveyPolar surveyIntersectBearings surveyIntersectDistances surveyIntersectBearingDistance surveyPerpendicularFoot surveyStation surveyInverse',
  'survey/main fly:parcels': 'divideParcel parcels',
  'insert/blocks fly:block': 'insertBlock blockBase blockRename blockPurge replacedFonts',
  'insert/blocks fly:attributes': 'attdef attdefEdit attedit attsync attributeTable titleBlock updateField',
  'insert/blocks fly:picture': 'imagePlace imageClip imageAdjust imageFrame imageToBack imageReplace imageManager',
  'insert/blocks fly:pdf': 'pdfPlace pdfClip pdfAdjust pdfScale pdfLayers pdfReplace',
  'insert/blocks fly:links': 'linkReference linkTie links',
  'sheets/sheets fly:sheetNew': 'sheetNew sheetFromTemplate sheetCopy',
  'sheets/sheets fly:sheet': 'sheetSetup sheetRename sheetMove sheetSaveTemplate sheetDelete',
  'sheets/sheets fly:view': 'viewAdd viewScale viewTurn viewLock viewOnOff viewFreeze viewClip viewCorrection viewShow',
  'organise/main fly:group': 'group ungroup groupedit',
  'organise/main fly:order': 'draworder texttofront',
  'organise/main fly:hide': 'hideobjects isolateobjects unisolateobjects',
  'organise/main fly:nodes': 'linkVertices detach detachAll checkNodes',
  'ucs/main fly:ucs': 'ucs ucsObject ucsTemporary ucsWorld ucsPrevious',
};

const flat = (tree: ToolTree): ToolNode[] => tree.flatMap((node) => [node, ...flat(node.children ?? [])]);
const commandsOf = (tree: ToolTree): string[] => flat(tree).flatMap((node) => (node.data.command === undefined ? [] : [node.data.command]));
const treeOf = (id: string): ToolTree => toolSetOf(id).tree;
const groupsOf = (tree: ToolTree): ToolNode[] => tree.flatMap((window) => window.children ?? []);

/** What a user sees of a set without changing anything: the buttons of the groups that are open. */
function seen(id: string, situation: Situation): string[] {
  const shown = (command: string): boolean =>
    toolShown(command, false, false, situation === 'drawing' ? 'Drawing' : situation === 'part' ? 'PcbSymbol' : 'PcbDesign', situation === 'sheet' || situation === 'board' ? situation : 'drawing');
  return usedWindows(treeOf(id)).flatMap((window) =>
    barGroups(window, (key) => key, shown, (group) => group.data.folded?.includes(situation) === true).flatMap((group) =>
      group.folded === true ? [] : group.buttons.map((button) => button.command),
    ),
  );
}

describe('the tool sets', () => {
  it('ships three, and who never chose has every tool (D23)', () => {
    expect(TOOL_SETS.map((set) => set.id)).toEqual(['all', 'autocad', 'pythagoras']);
    expect(DEFAULT_TOOL_SET).toBe('all');
    expect(toolSetOf('something newer').id).toBe('all');
    expect(toolSetOf(undefined).id).toBe('all');
  });

  it('keeps every id that shipped, and lists the new ones (D8), in every set', () => {
    for (const { id, tree } of TOOL_SETS) {
      expect(tree.map((window) => window.id).sort(), id).toEqual(SHIPPED_WINDOWS.split(' ').sort());
      expect(groupsOf(tree).map((group) => group.id).sort(), id).toEqual(SHIPPED_GROUPS.split(' ').sort());
    }
    // A button's id is its command's, which the viewer's own list keeps.
    for (const node of flat(treeOf('all'))) if (node.data.command !== undefined) expect(node.id).toBe(buttonId(node.data.command));
  });

  it('puts variants of one tool behind its button, the plain one first (command UI PRD D9)', () => {
    const now = groupsOf(treeOf('all')).flatMap((group) =>
      (group.children ?? []).filter((node) => node.data.flyout === true).map((node) => [`${group.id} ${node.id}`, (node.children ?? []).map((button) => button.data.command).join(' ')]),
    );
    expect(Object.fromEntries(now)).toEqual(FLYOUTS);
    // A set that leaves tools out has the same flyouts, and none that is empty.
    for (const { tree } of TOOL_SETS) for (const node of flat(tree)) if (node.data.flyout === true) expect(node.children?.length, node.id).toBeGreaterThan(0);
  });

  it('shows one column of tools, and every window of before only with something in it (command UI PRD D61)', () => {
    expect(usedWindows(treeOf('all')).map((window) => window.id)).toEqual(['draw']);
    expect(usedWindows(treeOf('pythagoras')).map((window) => window.id)).toEqual(['draw']);
    expect(usedWindows(treeOf('autocad')).map((window) => window.id)).toEqual(['draw', 'modify']);
  });

  it('is no longer a clutter: what stands open is a fifth of the tools in a drawing, and less in a design (command UI PRD SC4)', () => {
    const all = commandsOf(treeOf('all')).length;
    const counts = Object.fromEntries(TOOL_SETS.map(({ id }) => [id, (['drawing', 'sheet', 'board', 'part'] as const).map((situation) => seen(id, situation).length)]));
    expect(all).toBeGreaterThan(220);
    for (const [id, [drawing, sheet, board, part]] of Object.entries(counts)) {
      expect(drawing, `${id} drawing`).toBeLessThanOrEqual(50);
      expect(sheet, `${id} sheet`).toBeLessThanOrEqual(36);
      expect(board, `${id} board`).toBeLessThanOrEqual(46);
      expect(part, `${id} part`).toBeLessThanOrEqual(40);
    }
    // What each is about stands open in it.
    expect(seen('all', 'drawing')).toEqual(expect.arrayContaining(['line', 'polyline', 'move', 'dimLinear', 'offset']));
    expect(seen('all', 'sheet')).toEqual(expect.arrayContaining(['pcbPlace', 'pcbWire', 'pcbErc', 'move']));
    expect(seen('all', 'board')).toEqual(expect.arrayContaining(['pcbOutline', 'pcbRoute', 'pcbVia', 'pcbAutoroute', 'pcbDrc', 'pcbBoard3d', 'move']));
    expect(seen('all', 'part')).toEqual(expect.arrayContaining(['pcbPin', 'line', 'move']));
  });

  it('uses no id twice, and gives nothing an id a user could make', () => {
    for (const { tree } of TOOL_SETS) {
      const ids = flat(tree).map((node) => node.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.filter((id) => id.startsWith('u-'))).toEqual([]);
    }
  });

  it('puts a button on every tool the viewer draws with, each in one place', () => {
    const shown = commandsOf(treeOf('all'));
    expect(new Set(shown).size).toBe(shown.length);
    const own = [
      'ucsPanel', 'setCrs', 'convertCrs', 'planView', 'zoomIn', 'zoomOut', 'zoomWindow', 'zoomExtents', 'pan', 'select', 'lasso', 'selectAdd', 'selectRemove',
      'toggleGroups', 'quickSelect', 'matchProperties', 'updateFromLibrary', 'layers', 'properties', 'points', 'importPoints', 'redrawCodes', 'jobCorrections',
      'measureDistance', 'measureArea', 'measureAngle', 'measurePoint', 'replacedFonts',
  'plot', 'penTables', 'pcbPinsOnGrid', 'pcbErc', 'pcbDrc', 'pcbUpdate', 'pcbSaveLibrary', 'pcbFreeze', 'pcbFab', 'pcbBom', 'pcbBoardExport', 'pcbBoard3d', 'pcbBelow', 'pcbKicadExport', 'pcbConnections', 'pcbSimulate', 'pcbOpenInstrument',
      LINKS_WINDOW,
    ];
    const libraries = [DRAFTING_COMMANDS, MODIFY_COMMANDS, ORGANISE_COMMANDS, NODE_COMMANDS, POINT_COMMANDS, SURVEY_COMMANDS, PARCEL_COMMANDS, UCS_COMMANDS, BLOCK_COMMANDS, TEXT_STYLE_COMMANDS, SHEET_COMMANDS, IMAGE_COMMANDS, UNDERLAY_COMMANDS, PCB_COMMANDS, PCB_DESIGN_COMMANDS, LINK_COMMANDS, ANNOTATE_COMMANDS].flatMap((commands) => commands.map((c) => c.id));
    expect([...shown].sort()).toEqual([...libraries, ...own].sort());
    // The size toggle and Import into live in the bars, not a window.
    expect(shown).not.toContain('cycleSize');
    expect(shown).not.toContain('importInto');
  });

  it('names only commands the viewer has, and icons there are', () => {
    const known = new Set(VIEWER_COMMANDS.map((command) => command.id));
    for (const node of flat(treeOf('all'))) {
      if (node.data.command !== undefined) {
        expect(known, node.id).toContain(node.data.command);
        expect(TOOL_ICONS, node.id).toHaveProperty([node.data.command]);
      }
      const icon = node.data.icon;
      if (icon?.startsWith('tool-')) expect(TOOL_ICONS, node.id).toHaveProperty([icon.slice('tool-'.length)]);
      else if (icon !== undefined) expect(APP_ICONS, node.id).toHaveProperty([icon]);
    }
  });

  it('leaves out the other program’s line tools, and nothing else (D23)', () => {
    const all = commandsOf(treeOf('all'));
    // AutoCAD's set has another order: its Modify stands in a window of its own.
    expect(commandsOf(treeOf('autocad')).sort()).toEqual(all.filter((id) => !PYTHAGORAS_LINE_TOOLS.includes(id)).sort());
    expect(commandsOf(treeOf('pythagoras'))).toEqual(all.filter((id) => !AUTOCAD_LINE_TOOLS.includes(id)));
    expect(all).toEqual(expect.arrayContaining([...AUTOCAD_LINE_TOOLS, ...PYTHAGORAS_LINE_TOOLS]));
  });

  it('has every name in English, French and Dutch', () => {
    const texts = translations.app as unknown as Record<string, Record<string, string> | undefined>;
    const titles = [...TOOL_SETS.map((set) => set.title), ...flat(treeOf('all')).flatMap((node) => node.data.title ?? []), ...flat(treeOf('autocad')).flatMap((node) => node.data.title ?? [])];
    for (const title of new Set(titles)) {
      const text = texts[title.replace(/^app\./, '')];
      for (const language of ['en', 'fr', 'nl']) expect(text?.[language], `${title} ${language}`).toBeTruthy();
    }
  });

  it('has every tool’s name and tooltip in English, French and Dutch', () => {
    // A tool's tooltip is its name's key with "Title" (`toolCommands`). Without that text the tooltip showed the key itself, as
    // it did for 77 of Stage 4's tools (found by hand in the browser, 2026-12-15).
    const texts = translations.app as unknown as Record<string, Record<string, string> | undefined>;
    const tools = VIEWER_COMMANDS.filter((command) => TOOL_ICONS[command.id] !== undefined);
    expect(tools.length).toBeGreaterThan(100);
    const keys = tools.flatMap((command) => [command.name, `${command.name}Title`]);
    expect(keys.filter((key) => ['en', 'fr', 'nl'].some((language) => !texts[key.replace(/^app\./, '')]?.[language]))).toEqual([]);
  });
});
