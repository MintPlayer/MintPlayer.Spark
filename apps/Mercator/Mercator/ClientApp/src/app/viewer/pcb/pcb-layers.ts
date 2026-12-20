import { PCB_WIRE_LAYER, PcbLayerRole } from '@mintplayer/mercator-cad';
import type { LayerState } from '@mintplayer/mercator-render';

// What a circuit board's layers are for (docs/mercator_command_ui_PRD.md D32-D34): their plain names, their groups in the list, the one new shapes
// go on, and the tool a layer asks for.

/** Where the user works: a design's board, one of its sheets, or any other drawing. Each remembers its own current layer (D32). */
export type LayerSpace = 'board' | 'sheet' | 'drawing';

type PcbLayerState = NonNullable<LayerState['pcb']>;

/** A layer as the board in view has it. */
export interface BoardLayer extends LayerState {
  /** A copper layer of the drawing that this board doesn't have (multi-board PRD D5): the list leaves it out. */
  readonly absent?: boolean;
}

/**
 * The layers for a board whose copper is `copper`, by name from the top (multi-board PRD D5): its own copper numbered from its top, as ROUTE
 * counts, and the copper it doesn't have marked as absent. The layers keep their places. Null: as they are.
 */
export function layersOfBoard(layers: readonly LayerState[], copper: readonly string[] | null): readonly BoardLayer[] {
  if (copper === null || copper.length === 0) return layers;
  const place = new Map(copper.map((name, index) => [name, index]));
  return layers.map((layer) => {
    if (layer.pcb?.role !== PcbLayerRole.Copper) return layer;
    const own = place.get(layer.name);
    return own === undefined ? { ...layer, pcb: undefined, absent: true } : { ...layer, pcb: { ...layer.pcb, copper: own } };
  });
}

/** A layer's plain name: a text's key, and the number an inner copper layer has. */
export interface LayerTitle {
  readonly key: string;
  readonly n?: number;
}

const ROLE_TITLES: Readonly<Record<number, string>> = {
  [PcbLayerRole.SilkTop]: 'SilkTop',
  [PcbLayerRole.SilkBottom]: 'SilkBottom',
  [PcbLayerRole.MaskTop]: 'MaskTop',
  [PcbLayerRole.MaskBottom]: 'MaskBottom',
  [PcbLayerRole.PasteTop]: 'PasteTop',
  [PcbLayerRole.PasteBottom]: 'PasteBottom',
  [PcbLayerRole.FabTop]: 'FabTop',
  [PcbLayerRole.FabBottom]: 'FabBottom',
  [PcbLayerRole.CourtyardTop]: 'CourtyardTop',
  [PcbLayerRole.CourtyardBottom]: 'CourtyardBottom',
  [PcbLayerRole.Outline]: 'Outline',
  [PcbLayerRole.KeepOut]: 'KeepOut',
  [PcbLayerRole.Schematic]: 'Schematic',
};

/** "Copper, top" for F.Cu (D33); null for a layer that means nothing to a board. */
export function layerTitle({ name, pcb }: Pick<LayerState, 'name' | 'pcb'>, copperCount: number): LayerTitle | null {
  if (pcb === undefined) return null;
  // A sheet's wires have a layer of their own, with the schematic's role.
  if (name === PCB_WIRE_LAYER) return { key: 'app.pcbLayerWires' };
  if (pcb.role === PcbLayerRole.Copper) {
    if (pcb.copper === 0) return { key: 'app.pcbLayerCopperTop' };
    return pcb.copper < 0 || pcb.copper >= copperCount - 1 ? { key: 'app.pcbLayerCopperBottom' } : { key: 'app.pcbLayerCopperInner', n: pcb.copper };
  }
  const title = ROLE_TITLES[pcb.role];
  return title === undefined ? null : { key: `app.pcbLayer${title}` };
}

/** A copper layer's place from the top, as ROUTE counts; null for a layer that is none. */
export function copperOf({ pcb }: Pick<LayerState, 'pcb'>, copperCount: number): number | null {
  if (pcb?.role !== PcbLayerRole.Copper) return null;
  return pcb.copper < 0 ? copperCount - 1 : pcb.copper;
}

/** A group of the layer list: its heading, none for a list without groups, and its layers by their place in the drawing. */
export interface LayerGroup {
  readonly key: string | null;
  /** Closed until the user opens it. */
  readonly folded: boolean;
  readonly layers: readonly { readonly index: number; readonly layer: LayerState; readonly title: LayerTitle | null }[];
}

const BOARD_GROUPS: readonly { readonly key: string; readonly roles: readonly number[] }[] = [
  { key: 'app.pcbLayersCopper', roles: [PcbLayerRole.Copper] },
  { key: 'app.pcbLayersOutline', roles: [PcbLayerRole.Outline] },
  { key: 'app.pcbLayersSilk', roles: [PcbLayerRole.SilkTop, PcbLayerRole.SilkBottom] },
  { key: 'app.pcbLayersKeepOut', roles: [PcbLayerRole.KeepOut] },
];
/** On a sheet: what is drawn there, which is the schematic's layer and any layer of the user's own. */
const SHEET_ROLES: readonly (number | undefined)[] = [PcbLayerRole.Schematic, PcbLayerRole.User, PcbLayerRole.None, undefined];

/** The layers as the list shows them (D33): in the order of use on a board, the schematic's first on a sheet, and as they are in any other drawing. */
export function layerGroups(layers: readonly BoardLayer[], space: LayerSpace): LayerGroup[] {
  const copperCount = layers.filter((layer) => layer.pcb?.role === PcbLayerRole.Copper).length;
  const rows = layers.map((layer, index) => ({ index, layer, title: layerTitle(layer, copperCount) })).filter(({ layer }) => layer.absent !== true);
  if (space === 'drawing') return [{ key: null, folded: false, layers: rows }];
  const groups: LayerGroup[] =
    space === 'sheet'
      ? [{ key: 'app.pcbLayersSheet', folded: false, layers: rows.filter(({ layer }) => SHEET_ROLES.includes(layer.pcb?.role)) }]
      : BOARD_GROUPS.map(({ key, roles }) => ({ key, folded: false, layers: rows.filter(({ layer }) => layer.pcb !== undefined && roles.includes(layer.pcb.role)) }));
  // Copper from the top down, the bottom (-1) last.
  if (space === 'board') groups[0] = { ...groups[0], layers: [...groups[0].layers].sort((a, b) => depth(a.layer) - depth(b.layer)) };
  const shown = new Set(groups.flatMap((group) => group.layers.map(({ index }) => index)));
  groups.push({ key: space === 'sheet' ? 'app.pcbLayersBoard' : 'app.pcbLayersOther', folded: true, layers: rows.filter(({ index }) => !shown.has(index)) });
  return groups.filter((group) => group.layers.length > 0);
}

const depth = (layer: LayerState): number => (layer.pcb === undefined || layer.pcb.copper < 0 ? Infinity : layer.pcb.copper);

/** The layer new shapes go on until the user chooses one: the top copper on a board, the schematic's on a sheet, else the drawing's own. */
export function defaultLayer(layers: readonly LayerState[], space: LayerSpace): LayerState | null {
  const own = layers.find((layer) => layer.current === true) ?? null;
  if (space === 'board') return layers.find((layer) => layer.pcb?.role === PcbLayerRole.Copper && layer.pcb.copper === 0) ?? own;
  if (space === 'sheet') return layers.find((layer) => layer.pcb?.role === PcbLayerRole.Schematic) ?? own;
  return own;
}

const SIDES: readonly (readonly [top: number, bottom: number])[] = [
  [PcbLayerRole.SilkTop, PcbLayerRole.SilkBottom],
  [PcbLayerRole.MaskTop, PcbLayerRole.MaskBottom],
  [PcbLayerRole.PasteTop, PcbLayerRole.PasteBottom],
  [PcbLayerRole.FabTop, PcbLayerRole.FabBottom],
  [PcbLayerRole.CourtyardTop, PcbLayerRole.CourtyardBottom],
];

/**
 * The layer to go on with when the board is turned over (docs/mercator_pcb_quality_PRD.md Q-D24): what `layer` is on one side, on the side now
 * seen. Null for one that is on that side already, or on neither, and for a board without copper there.
 */
export function layerOfSide(layers: readonly BoardLayer[], layer: LayerState, below: boolean): LayerState | null {
  const here = layers.filter((each) => each.absent !== true);
  if (layer.pcb?.role === PcbLayerRole.Copper) {
    const copper = here.filter((each) => each.pcb?.role === PcbLayerRole.Copper).sort((a, b) => depth(a) - depth(b));
    const [from, to] = below ? [copper.at(0), copper.at(-1)] : [copper.at(-1), copper.at(0)];
    return from?.name === layer.name && to?.name !== layer.name ? (to ?? null) : null;
  }
  const pair = SIDES.find((roles) => roles[below ? 0 : 1] === layer.pcb?.role);
  return pair === undefined ? null : (here.find((each) => each.pcb?.role === pair[below ? 1 : 0]) ?? null);
}

const CURVES = ['arc', 'arcSce', 'arcSer', 'arcContinue', 'circle', 'circle2p', 'circle3p', 'circleTtr', 'circleTtt', 'ellipse', 'ellipseCenter', 'ellipseArc', 'spline'];
const LINES = ['line', 'polyline'];
const AREAS = ['rectangle', 'polygon', 'plane'];

/** What a drawing tool does on a board's layer instead (D34): another tool, or nothing; with the text that says why. Null: it just draws. */
export type LayerTool = { readonly run: string; readonly say: string } | { readonly refuse: string };

/** The layer decides what is drawn (D34): a line on copper is a track, a rectangle on the keep-out layer a keep-out area. */
export function toolOnLayer(command: string, pcb: PcbLayerState | undefined): LayerTool | null {
  switch (pcb?.role) {
    case PcbLayerRole.Copper:
      if (LINES.includes(command)) return { run: 'pcbRoute', say: 'app.pcbLayerDrawsTrack' };
      return AREAS.includes(command) ? { run: 'pcbZone', say: 'app.pcbLayerDrawsZone' } : null;
    case PcbLayerRole.KeepOut:
      if (LINES.includes(command) || CURVES.includes(command)) return { refuse: 'app.pcbLayerKeepOutAreas' };
      return AREAS.includes(command) ? { run: 'pcbKeepOut', say: 'app.pcbLayerDrawsKeepOut' } : null;
    case PcbLayerRole.Outline:
      return command === 'plane' ? { refuse: 'app.pcbLayerOutlineLines' } : null;
    default:
      return null;
  }
}

/** The role of the layer a board's tool works on, whatever layer is current (D34); null for a tool that takes the current one. */
export function layerRoleOfTool(command: string | null): number | null {
  switch (command) {
    case 'pcbOutline':
    case 'pcbHole':
      return PcbLayerRole.Outline;
    case 'pcbKeepOut':
      return PcbLayerRole.KeepOut;
    case 'pcbRoute':
    case 'pcbTrackSize':
    case 'pcbVia':
    case 'pcbViaSize':
    case 'pcbZone':
      return PcbLayerRole.Copper;
    default:
      return null;
  }
}

/** The layer a running tool works on (D34): the current one when it suits the tool, else the first that does. */
export function layerOfTool(command: string | null, layers: readonly LayerState[], current: LayerState | null): LayerState | null {
  const role = layerRoleOfTool(command);
  if (role === null || current?.pcb?.role === role) return current;
  return (role === PcbLayerRole.Copper ? defaultLayer(layers, 'board') : layers.find((layer) => layer.pcb?.role === role)) ?? current;
}

/** How much of its own colour a dimmed layer keeps. */
const DIMMED = 0.25;

/** The layers with all but one dimmed towards the background (D33), so the one worked on stands out. */
export function dimmedLayers(layers: readonly LayerState[], bright: string | null, background: readonly [number, number, number]): LayerState[] {
  return layers.map((layer) =>
    layer.name === bright ? layer : { ...layer, rgb: layer.rgb.map((value, i) => Math.round(value * DIMMED + background[i] * (1 - DIMMED))) as unknown as LayerState['rgb'] },
  );
}
