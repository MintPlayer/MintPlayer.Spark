import { DRAFTING_COMMANDS, MODIFY_COMMANDS, NODE_COMMANDS, ORGANISE_COMMANDS, PARCEL_COMMANDS, POINT_COMMANDS, SURVEY_COMMANDS, UCS_COMMANDS, BLOCK_COMMANDS, TEXT_STYLE_COMMANDS, SHEET_COMMANDS, IMAGE_COMMANDS, UNDERLAY_COMMANDS, PCB_COMMANDS, PCB_DESIGN_COMMANDS, LINK_COMMANDS, LINKS_WINDOW } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { ANNOTATE_COMMANDS } from '../viewer/dimensions/annotate-commands';
import translations from '../../../../App_Data/translations.json';
import { VIEWER_COMMANDS } from '../viewer/viewer-commands';
import { TOOL_ICONS } from './tool-icons';
import { AUTOCAD_LINE_TOOLS, buttonId, DEFAULT_TOOL_SET, PYTHAGORAS_LINE_TOOLS, TOOL_SETS, toolSetOf, type ToolNode, type ToolTree } from './tool-presets';

/**
 * Every id that shipped (docs/mercator_tool_customization_PRD.md D8), each with the window or group it stands in. A
 * user's changes name windows, groups and buttons by these, so a line is only ever added here: never change an id, and
 * never give one that is gone to something else.
 */
const SHIPPED: Readonly<Record<string, string>> = {
  'select/main': 'select lasso selectAdd selectRemove toggleGroups quickSelect',
  'navigate/main': 'pan zoomIn zoomOut zoomWindow zoomExtents planView hideobjects isolateobjects unisolateobjects',
  'measure/main': 'measureDistance measureArea measureAngle measurePoint',
  'draw/lines': 'line polyline xline ray',
  'draw/circles': 'circle circle2p circle3p circleTtr circleTtt arc arcSce arcSer arcContinue ellipse ellipseCenter ellipseArc spline',
  'draw/constructions': 'parallel perpendicular drawParallel bisector',
  'draw/shapes': 'rectangle polygon plane',
  'draw/points': 'point insertSymbol hotspot snapPoint',
  'draw/pcb': 'pcbPin pcbPad pcbPlaceholder pcbPin1 pcbBody3d pcbPinsOnGrid',
  'draw/pcbSchematic':
    'pcbPlace pcbAddUnit pcbWire pcbBus pcbLabel pcbGlobalLabel pcbHierLabel pcbSheetSymbol pcbPower pcbNoConnect pcbJunction pcbAnnotate pcbPinSwap pcbGateSwap pcbErc pcbUpdate pcbSaveLibrary',
  'draw/pcbBoard':
    'pcbBoardSetup pcbStackup pcbOutline pcbKeepOut pcbPlaceBoard pcbPlaceAll pcbMove pcbFlip pcbRoute pcbVia pcbAutoroute pcbRipup pcbDrag pcbDiffPair pcbLengthGroup pcbTune pcbLengths pcbZone pcbTeardrops pcbHole pcbSilkImage pcbRules pcbDrc pcbFreeze',
  'draw/pcbOutputs': 'pcbBom pcbVariants pcbFab pcbBoardExport pcbBoard3d pcbKicadExport',
  'annotate/main': 'text mtext textStyle textStyleCurrent',
  'annotate/dimensions': 'dimLinear dimAligned dimBaseline dimContinue dimRadius dimDiameter dimAngular dimOrdinate dimArc quickDim',
  'annotate/dimensionEdit': 'dimText dimTextEdit dimFlip dimStyle dimApplyStyle dimOverride dimDissociate dimReassociate typedNumbers',
  'annotate/leaders': 'leader multileader leaderText multileaderEdit leaderStyle',
  'annotate/labels': 'boundaryLabels labelsRefresh',
  'annotate/tables': 'coordinateTable coordinatesCsv legend northArrow scaleBar tablesRefresh',
  'sheets/sheets': 'sheetNew sheetFromTemplate sheetRename sheetCopy sheetMove sheetDelete sheetSetup sheetSaveTemplate',
  'sheets/views': 'viewAdd viewScale viewTurn viewLock viewOnOff viewFreeze viewClip viewCorrection viewShow',
  'sheets/plot': 'plotCheck plot penTables',
  'insert/blocks': 'makeBlock insertBlock blockBase blockRename blockPurge attdef attdefEdit attedit attsync attributeTable titleBlock updateField replacedFonts',
  'insert/pictures': 'imagePlace imageClip imageAdjust imageFrame imageToBack imageReplace imageManager pdfPlace pdfClip pdfAdjust pdfScale pdfLayers pdfReplace',
  'insert/references': 'linkReference linkTie links',
  'survey/main': 'points importPoints redrawCodes renumber arrangeLabels fitPoints',
  'survey/constructions': 'surveyPolar surveyIntersectBearings surveyIntersectDistances surveyIntersectBearingDistance surveyPerpendicularFoot surveyStation surveyInverse',
  'survey/parcels': 'divideParcel parcels',
  'modify/transform': 'move copy rotate scale mirror align stretch array arrayrect arraypolar arraypath',
  'modify/edges': 'offset trim extend extendSelected trimSelected connectTrim lengthen lengthenLine removeSlice split break join fillet chamfer divide measure',
  'modify/cleanup': 'erase explode overkill reverse',
  'modify/combine': 'union subtract intersect',
  'organise/main': 'draworder texttofront group ungroup groupedit detach linkVertices detachAll checkNodes',
  'properties/main': 'layers properties matchProperties updateFromLibrary',
  'ucs/main': 'ucs ucsObject ucsTemporary ucsWorld ucsPrevious ucsPanel setCrs convertCrs',
};

const flat = (tree: ToolTree): ToolNode[] => tree.flatMap((node) => [node, ...flat(node.children ?? [])]);
const commandsOf = (tree: ToolTree): string[] => flat(tree).flatMap((node) => (node.data.command === undefined ? [] : [node.data.command]));
const treeOf = (id: string): ToolTree => toolSetOf(id).tree;

describe('the tool sets', () => {
  it('ships three, and who never chose has every tool (D23)', () => {
    expect(TOOL_SETS.map((set) => set.id)).toEqual(['all', 'autocad', 'pythagoras']);
    expect(DEFAULT_TOOL_SET).toBe('all');
    expect(toolSetOf('something newer').id).toBe('all');
    expect(toolSetOf(undefined).id).toBe('all');
  });

  it('keeps every id that shipped, and lists the new ones (D8)', () => {
    const groups = treeOf('all').flatMap((window) => window.children ?? []);
    const now = Object.fromEntries(groups.map((group) => [group.id, (group.children ?? []).map((button) => button.id)]));
    const shipped = Object.fromEntries(Object.entries(SHIPPED).map(([group, commands]) => [group, commands.split(' ').map(buttonId)]));
    expect(now).toEqual(shipped);
    expect(treeOf('all').map((window) => window.id)).toEqual([...new Set(Object.keys(SHIPPED).map((group) => group.split('/')[0]))]);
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
      'toggleGroups', 'quickSelect', 'matchProperties', 'updateFromLibrary', 'layers', 'properties', 'points', 'importPoints', 'redrawCodes',
      'measureDistance', 'measureArea', 'measureAngle', 'measurePoint', 'replacedFonts',
  'plot', 'penTables', 'pcbPinsOnGrid', 'pcbErc', 'pcbDrc', 'pcbUpdate', 'pcbSaveLibrary', 'pcbFreeze', 'pcbFab', 'pcbBom', 'pcbBoardExport', 'pcbBoard3d', 'pcbKicadExport',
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
      if (node.data.icon !== undefined) expect(TOOL_ICONS, node.id).toHaveProperty([node.data.icon.replace(/^tool-/, '')]);
    }
  });

  it('leaves out the other program’s line tools, and nothing else (D23)', () => {
    const all = commandsOf(treeOf('all'));
    expect(commandsOf(treeOf('autocad'))).toEqual(all.filter((id) => !PYTHAGORAS_LINE_TOOLS.includes(id)));
    expect(commandsOf(treeOf('pythagoras'))).toEqual(all.filter((id) => !AUTOCAD_LINE_TOOLS.includes(id)));
    expect(all).toEqual(expect.arrayContaining([...AUTOCAD_LINE_TOOLS, ...PYTHAGORAS_LINE_TOOLS]));
    // The windows and groups are the same ones, so a saved arrangement fits each set.
    const frame = (tree: ToolTree) => flat(tree).filter((node) => node.data.command === undefined).map((node) => node.id);
    expect(frame(treeOf('autocad'))).toEqual(frame(treeOf('all')));
    expect(frame(treeOf('pythagoras'))).toEqual(frame(treeOf('all')));
  });

  it('has every name in English, French and Dutch', () => {
    const texts = translations.app as unknown as Record<string, Record<string, string> | undefined>;
    const titles = [...TOOL_SETS.map((set) => set.title), ...flat(treeOf('all')).flatMap((node) => node.data.title ?? [])];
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
