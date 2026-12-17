import { PcbLabelKind, PcbPowerStyle, type Draft, type PcbDraft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandOption, type CommandRun } from './command-session';
import type { DraftingCommand } from './drafting-commands';
import { onGrid, PIN_GRID } from './pcb-commands';
import {
  addUnitCommand,
  autorouteCommand,
  diffPairCommand,
  gateSwapCommand,
  keepOutCommand,
  lengthGroupCommand,
  lengthsCommand,
  pinSwapCommand,
  ripupCommand,
  sheetSymbolCommand,
  silkImageCommand,
  stackupCommand,
  teardropsCommand,
  tuneCommand,
  variantsCommand,
} from './pcb-advanced-commands';
import { boardSetupCommand, flipCommand, holeCommand, outlineCommand, rulesCommand, zoneCommand } from './pcb-board-commands';
import { dragCommand, routeCommand } from './pcb-route';
import { placeBoardCommand, placeCommand } from './pcb-place';
import { PCB_BOARD3D } from './pcb-body3d';

// The schematic's commands of a PCB design (docs/mercator_pcb_PRD.md §5.5 C3, C4, C6): PLACE, WIRE, the labels and power ports, the
// no-connect flag, the junction and ANNOTATE. Everything lands on the 50 mil grid (D10). After every command on a sheet the worker
// keeps the junctions (C4) and lets the wire ends on a moved part follow it.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const grid = (point: Vec2): Vec2 => onGrid(point, PIN_GRID);
const at = (point: Vec2, pcb: PcbDraft): Draft => ({ kind: 'point', at: grid(point), pcb });

/** How WIRE goes from one point to the next: across then up or down, up or down then across, or straight. */
export type WireRoute = 'horizontalFirst' | 'verticalFirst' | 'straight';

/** The segments a wire takes from `from` to `to` (one, or two at a right angle); none for the same point. */
export function wireSegments(from: Vec2, to: Vec2, route: WireRoute): [Vec2, Vec2][] {
  if (from[0] === to[0] && from[1] === to[1]) return [];
  if (route === 'straight' || from[0] === to[0] || from[1] === to[1]) return [[from, to]];
  const corner: Vec2 = route === 'horizontalFirst' ? [to[0], from[1]] : [from[0], to[1]];
  return [
    [from, corner],
    [corner, to],
  ];
}

const CORNER = option('corner', 'C');
const STRAIGHT = option('straight', 'S');

/**
 * WIRE (§5.5 C4): from a point, segment by segment, at right angles (C switches the corner's side) or straight (S); on the grid. A segment
 * that ends on a connection (a pin end, a wire, a label: what the cursor snapped to) ends the wire; Enter ends it too.
 */
const wire: CommandRun = (io) => drawWires(io, 'wire', 'pcbWire');

/** BUS (§5.9 A9): drawn as WIRE draws, a thick line on the wires' layer that joins nothing: the labels on its wires name its members. */
const bus: CommandRun = (io) => drawWires(io, 'bus', 'pcbBus');

async function drawWires(io: Parameters<CommandRun>[0], kind: 'wire' | 'bus', name: string): Promise<void> {
  const first = await io.point({ prompt: 'pcbWireFrom', constrain: grid });
  if (!isPoint(first)) return;
  let from = grid(first);
  let route: WireRoute = 'horizontalFirst';
  for (;;) {
    const answer = await io.point({
      prompt: 'pcbWireTo',
      from,
      options: [CORNER, STRAIGHT],
      enter: true,
      constrain: grid,
      preview: (cursor) => wireSegments(from, grid(cursor), route).map(([a, b]): Draft => ({ kind: 'line', from: a, to: b })),
    });
    if (isOption(answer, 'corner')) {
      route = route === 'horizontalFirst' ? 'verticalFirst' : 'horizontalFirst';
      continue;
    }
    if (isOption(answer, 'straight')) {
      route = route === 'straight' ? 'horizontalFirst' : 'straight';
      continue;
    }
    if (!isPoint(answer)) return;
    const to = grid(answer);
    const segments = wireSegments(from, to, route);
    if (segments.length === 0) continue;
    io.draw(name, segments.map(([a, b]) => at(a, { kind, to: b })));
    if (io.snapped?.() != null) return;
    from = to;
  }
}

const ROTATE = option('rotate', 'R');

/** Places one kind of point entity click by click, with R to turn it a quarter (labels and power ports). Enter ends. */
async function placePoints(io: Parameters<CommandRun>[0], name: string, prompt: string, draft: (rotation: number) => PcbDraft, turns: boolean): Promise<void> {
  let rotation = 0;
  for (;;) {
    const answer = await io.point({ prompt, enter: true, constrain: grid, options: turns ? [ROTATE] : [] });
    if (isOption(answer, 'rotate')) {
      rotation = (rotation + Math.PI / 2) % (2 * Math.PI);
      continue;
    }
    if (!isPoint(answer)) return;
    io.draw(name, [at(answer, draft(rotation))]);
  }
}

/** LABEL and GLABEL: a net's name, then the points it names. */
function labelCommand(kind: PcbLabelKind, name: string, prompt: string): CommandRun {
  return async (io) => {
    const text = (await io.text({ prompt: 'pcbLabelName' })).trim();
    if (text === '') return;
    await placePoints(io, name, prompt, (rotation) => ({ kind: 'label', members: { name: text, kind, rotation } }), true);
  };
}

const GROUND = option('ground', 'G');
const BAR = option('bar', 'B');
const ARROW = option('arrow', 'A');
const CIRCLE = option('circle', 'C');

/** The net a power port's style names by default. */
export const POWER_NAMES: Readonly<Record<string, string>> = { ground: 'GND', bar: 'VCC', arrow: '+5V', circle: '+3V3' };

const POWER_STYLES: Readonly<Record<string, PcbPowerStyle>> = { ground: PcbPowerStyle.Ground, bar: PcbPowerStyle.Bar, arrow: PcbPowerStyle.Arrow, circle: PcbPowerStyle.Circle };

/** POWER: the glyph (ground, bar, arrow or circle), the net's name (the style's usual one by default), then the points. */
const power: CommandRun = async (io) => {
  const style = await io.choice({ prompt: 'pcbPowerStyle', options: [GROUND, BAR, ARROW, CIRCLE], default: 'ground' });
  if (style === null) return;
  const typed = (await io.text({ prompt: 'pcbPowerName', default: POWER_NAMES[style] })).trim();
  const text = typed === '' ? POWER_NAMES[style] : typed;
  await placePoints(io, 'pcbPower', 'pcbPowerAt', (rotation) => ({ kind: 'label', members: { name: text, kind: PcbLabelKind.Power, style: POWER_STYLES[style], rotation } }), true);
};

const noConnect: CommandRun = (io) => placePoints(io, 'pcbNoConnect', 'pcbNoConnectAt', () => ({ kind: 'noConnect' }), false);
const junction: CommandRun = (io) => placePoints(io, 'pcbJunction', 'pcbJunctionAt', () => ({ kind: 'junction' }), false);

const ALL = option('all', 'A');
const UNANNOTATED = option('unannotated', 'U');

/** ANNOTATE (§5.5 C6): every part, or only those still `?`, numbered per prefix sheet by sheet, top to bottom and left to right. */
const annotate: CommandRun = async (io) => {
  const which = await io.choice({ prompt: 'pcbAnnotate', options: [UNANNOTATED, ALL], default: 'unannotated' });
  if (which === null) return;
  io.modify('pcbAnnotate', [], { kind: 'pcb', op: { op: 'annotate', all: which === 'all' } });
};

/**
 * A command that draws on a schematic sheet, refused on the board. A design's model space is its board (S2), where the board's sync takes
 * every placed part for a footprint: a gate placed there was removed by the next part's placing, its part being on no sheet (the owner's
 * report, 2026-12-17). PLACE is not one of them: on the board it places the footprint (D26). With no page to ask (a test), the command runs.
 */
export const onSheet =
  (run: CommandRun): CommandRun =>
  async (io) => {
    if (io.inModel?.() === true) {
      io.say('pcbSheetOnly');
      return;
    }
    await run(io);
  };

/** The commands of a PCB design's schematic. */
export const PCB_DESIGN_COMMANDS: readonly DraftingCommand[] = [
  { id: 'pcbPlace', group: 'draw', aliases: ['PLACE'], run: placeCommand },
  { id: 'pcbWire', group: 'draw', aliases: ['WIRE'], run: onSheet(wire) },
  { id: 'pcbLabel', group: 'draw', aliases: ['LABEL'], run: onSheet(labelCommand(PcbLabelKind.Local, 'pcbLabel', 'pcbLabelAt')) },
  { id: 'pcbGlobalLabel', group: 'draw', aliases: ['GLABEL'], run: onSheet(labelCommand(PcbLabelKind.Global, 'pcbGlobalLabel', 'pcbLabelAt')) },
  // P6 (§5.9 A9): hierarchical sheets, buses, units placed later and the swaps.
  { id: 'pcbHierLabel', group: 'draw', aliases: ['HLABEL'], run: onSheet(labelCommand(PcbLabelKind.Hierarchical, 'pcbHierLabel', 'pcbLabelAt')) },
  { id: 'pcbSheetSymbol', group: 'draw', aliases: ['SHEETSYMBOL'], run: onSheet(sheetSymbolCommand) },
  { id: 'pcbBus', group: 'draw', aliases: ['BUS'], run: onSheet(bus) },
  { id: 'pcbAddUnit', group: 'draw', aliases: ['ADDUNIT'], run: onSheet(addUnitCommand) },
  { id: 'pcbPinSwap', group: 'draw', aliases: ['PINSWAP'], run: pinSwapCommand },
  { id: 'pcbGateSwap', group: 'draw', aliases: ['GATESWAP'], run: gateSwapCommand },
  { id: 'pcbPower', group: 'draw', aliases: ['POWER'], run: onSheet(power) },
  { id: 'pcbNoConnect', group: 'draw', aliases: ['NC'], run: onSheet(noConnect) },
  { id: 'pcbJunction', group: 'draw', aliases: ['JUNCTION'], run: onSheet(junction) },
  { id: 'pcbAnnotate', group: 'draw', aliases: ['ANNOTATE'], run: annotate },
  // The board (§5.6 B1, B2): its stack and edge, and a part from the unplaced tray.
  { id: 'pcbBoardSetup', group: 'draw', aliases: ['BOARDSETUP'], run: boardSetupCommand },
  { id: 'pcbOutline', group: 'draw', aliases: ['OUTLINE'], run: outlineCommand },
  { id: 'pcbPlaceBoard', group: 'draw', aliases: ['PLACEBOARD'], run: placeBoardCommand },
  // Placing and routing (B4, B5), pours (B6), the rules (B7) and the board's own holes (B8).
  { id: 'pcbFlip', group: 'draw', aliases: ['FLIP'], run: flipCommand },
  { id: 'pcbRoute', group: 'draw', aliases: ['ROUTE'], run: routeCommand },
  { id: 'pcbDrag', group: 'draw', aliases: ['DRAG'], run: dragCommand },
  { id: 'pcbZone', group: 'draw', aliases: ['ZONE'], run: zoneCommand },
  { id: 'pcbRules', group: 'draw', aliases: ['RULES'], run: rulesCommand },
  { id: 'pcbHole', group: 'draw', aliases: ['HOLE'], run: holeCommand },
  // P6 (§5.9 A2, A4, A8, A10): advanced layout.
  { id: 'pcbAutoroute', group: 'draw', aliases: ['AUTOROUTE'], run: autorouteCommand },
  // Followups PRD D7 (#884): the routing taken off again.
  { id: 'pcbRipup', group: 'draw', aliases: ['RIPUP'], run: ripupCommand },
  { id: 'pcbKeepOut', group: 'draw', aliases: ['KEEPOUT'], run: keepOutCommand },
  { id: 'pcbTeardrops', group: 'draw', aliases: ['TEARDROPS'], run: teardropsCommand },
  { id: 'pcbDiffPair', group: 'draw', aliases: ['DIFFPAIR'], run: diffPairCommand },
  { id: 'pcbLengthGroup', group: 'draw', aliases: ['LENGTHGROUP'], run: lengthGroupCommand },
  { id: 'pcbTune', group: 'draw', aliases: ['TUNE'], run: tuneCommand },
  { id: 'pcbLengths', group: 'draw', aliases: ['LENGTHS'], run: lengthsCommand },
  { id: 'pcbStackup', group: 'draw', aliases: ['STACKUP'], run: stackupCommand },
  { id: 'pcbSilkImage', group: 'draw', aliases: ['SILKIMAGE'], run: silkImageCommand },
  { id: 'pcbVariants', group: 'draw', aliases: ['VARIANTS'], run: variantsCommand },
];

/** The page's own check of a design: ERC, in the Checks window (§5.5 C7). */
export const PCB_ERC = 'pcbErc';

/** DRC (§5.6 B7): the same check, ERC and DRC together, from the board's side; its markers go to the same Checks window. */
export const PCB_DRC = 'pcbDrc';

/** The page's own library commands (§5.5 C9): the design's copies made the library's newer version, and its changes saved there. */
export const PCB_UPDATE = 'pcbUpdate';
export const PCB_SAVE_LIBRARY = 'pcbSaveLibrary';

/** The page's own sync switch (§5.6 B2, D4): Freeze stops the board's sync; again, it applies what waited, as one step. */
export const PCB_FREEZE = 'pcbFreeze';

/** The page's own output commands (§5.7 F4-F6): the fab's files as a zip, the BOM editor, the board as a drawing. */
export const PCB_FAB = 'pcbFab';
export const PCB_BOM = 'pcbBom';
export const PCB_BOARD_EXPORT = 'pcbBoardExport';
/** The page's own KiCad export (§5.11 I6): the design as a KiCad project, zipped. */
export const PCB_KICAD_EXPORT = 'pcbKicadExport';

/** The tools a design shows; no other drawing shows them. */
export const PCB_DESIGN_TOOLS: readonly string[] = [
  ...PCB_DESIGN_COMMANDS.map((command) => command.id),
  PCB_ERC,
  PCB_DRC,
  PCB_UPDATE,
  PCB_SAVE_LIBRARY,
  PCB_FREEZE,
  PCB_FAB,
  PCB_BOM,
  PCB_BOARD_EXPORT,
  PCB_BOARD3D,
  PCB_KICAD_EXPORT,
];
