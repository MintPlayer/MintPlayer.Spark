import type { FabBoard, FabPad, FabPart } from './fab-board';
import { moved, movedPoints, panelMotion, type PanelCuts, type PanelMotion } from './panel';
import type { PanelPlace } from './panel-pack';

// A panel as the fab files take it (docs/mercator_multi_board_PRD.md D34): one board, made of the boards that lie on it each time the files are made. So the panel
// always has the boards as they are now.

/** What a panel's boards have to have in common: one board is made, from one plate, with one mask. */
export interface PanelMake {
  readonly id: number;
  readonly layers: number;
  /** Which side has the copper of a board with one layer. */
  readonly copperBottom: boolean;
  readonly thickness: number;
  /** The copper's thickness from the top down, in mm or oz, as long as it is the same for all of them. */
  readonly copper: readonly number[];
  readonly finish: string;
  readonly maskColor: string;
  readonly silkColor: string;
}

export type PanelDifference = 'layers' | 'thickness' | 'copper' | 'finish' | 'maskColor' | 'silkColor';

/** The boards that can't be made with the others, and why: compared with what most of them are, the first when there is no most. */
export function panelDifferences(makes: readonly PanelMake[]): { readonly board: number; readonly differs: readonly PanelDifference[] }[] {
  const said: Record<PanelDifference, (make: PanelMake) => string> = {
    layers: (make) => `${make.layers} ${make.layers === 1 && make.copperBottom}`,
    thickness: (make) => String(Math.round(make.thickness * 1000)),
    copper: (make) => make.copper.map((value) => Math.round(value * 1000)).join(),
    finish: (make) => make.finish,
    maskColor: (make) => make.maskColor,
    silkColor: (make) => make.silkColor,
  };
  const kinds = Object.keys(said) as PanelDifference[];
  const usual = new Map(
    kinds.map((kind) => {
      const times = new Map<string, number>();
      for (const make of makes) times.set(said[kind](make), (times.get(said[kind](make)) ?? 0) + 1);
      return [kind, [...times.entries()].reduce((best, one) => (one[1] > best[1] ? one : best), ['', 0] as [string, number])[0]];
    }),
  );
  return makes.flatMap((make) => {
    const differs = kinds.filter((kind) => said[kind](make) !== usual.get(kind));
    // Other layers have other copper: one reason is enough.
    const reasons = differs.includes('layers') ? differs.filter((kind) => kind !== 'copper') : differs;
    return reasons.length === 0 ? [] : [{ board: make.id, differs: reasons }];
  });
}

/** How many designs a fab counts: boards that come apart there are one each, and boards in one piece with lines printed on it are one together. */
export const panelDesigns = (parting: string, places: readonly Pick<PanelPlace, 'board'>[]): number => (places.length === 0 ? 0 : parting === 'lines' ? 1 : new Set(places.map(({ board }) => board)).size);

/** The name of a part on the second board of a kind, and on those after it: R1 is R1_2 there. */
export const copyName = (designator: string, copy: number): string => (copy === 1 || designator === '' ? designator : `${designator}_${copy}`);

const turnOf = ({ cos, sin }: PanelMotion): number => (cos === 1 ? 0 : sin === 1 ? 90 : cos === -1 ? 180 : 270);
const angled = (degrees: number, turn: number): number => (((degrees + turn) % 360) + 360) % 360;

/** The line to saw along, in mm: as wide as a pencil's. */
const PRINTED = 0.2;

/**
 * The boards where they lie on the panel, as one board. The parts of a second board of a kind get a name of their own (`copyName`), so a parts list and a pick-and-place file name each
 * once. And a net that another board has too is another net here: nothing joins them, and a fab that tests the panel would look for the join.
 */
export function panelFabBoard(name: string, boards: ReadonlyMap<number, FabBoard>, places: readonly PanelPlace[], cuts: PanelCuts): FabBoard | null {
  const first = places.map(({ board }) => boards.get(board)).find((board) => board !== undefined);
  if (first === undefined) return null;
  const copies = new Map<number, number>();
  const nets = new Set<string>();
  const made = { pads: [] as FabPad[], tracks: [] as FabBoard['tracks'][number][], vias: [] as FabBoard['vias'][number][], regions: [] as FabBoard['regions'][number][], strokes: [] as FabBoard['strokes'][number][], fills: [] as FabBoard['fills'][number][], parts: [] as FabPart[] };

  places.forEach((place) => {
    const board = boards.get(place.board);
    if (board === undefined || board.outlines.length === 0) return;
    const copy = (copies.get(place.board) ?? 0) + 1;
    copies.set(place.board, copy);
    const own = new Map<string, string>();
    const netOf = (net: string): string => {
      if (net === '') return net;
      let found = own.get(net);
      if (found === undefined) {
        found = net;
        for (let at = 2; nets.has(found); at++) found = `${net}_${at}`;
        nets.add(found);
        own.set(net, found);
      }
      return found;
    };
    const motion = panelMotion(board.outlines[0], place);
    const turn = turnOf(motion);
    const at = (x: number, y: number): { x: number; y: number } => {
      const [px, py] = moved(motion, x, y);
      return { x: px, y: py };
    };
    for (const pad of board.pads) {
      made.pads.push({ ...pad, ...at(pad.x, pad.y), designator: copyName(pad.designator, copy), net: netOf(pad.net), rotation: angled(pad.rotation, turn), polygon: movedPoints(motion, pad.polygon) });
    }
    for (const track of board.tracks) made.tracks.push({ ...track, net: netOf(track.net), points: movedPoints(motion, track.points) });
    for (const via of board.vias) made.vias.push({ ...via, ...at(via.x, via.y), net: netOf(via.net) });
    for (const region of board.regions) made.regions.push({ ...region, net: netOf(region.net), points: movedPoints(motion, region.points) });
    for (const stroke of board.strokes) {
      const [x0, y0] = moved(motion, stroke.x0, stroke.y0);
      const [x1, y1] = moved(motion, stroke.x1, stroke.y1);
      made.strokes.push({ ...stroke, x0, y0, x1, y1 });
    }
    for (const fill of board.fills) made.fills.push({ ...fill, points: movedPoints(motion, fill.points) });
    for (const part of board.parts) {
      const outline = part.outline === undefined ? {} : { outline: movedPoints(motion, part.outline) };
      made.parts.push({ ...part, ...at(part.x, part.y), ...outline, designator: copyName(part.designator, copy), rotation: angled(part.rotation, turn) });
    }
  });

  for (const points of cuts.lines) {
    for (let at = 0; at + 3 < points.length; at += 2) {
      for (const side of [0, 1]) made.strokes.push({ layer: 'silk', side, x0: points[at], y0: points[at + 1], x1: points[at + 2], y1: points[at + 3], width: PRINTED });
    }
  }
  for (const { x, y, drill } of cuts.holes) {
    made.pads.push({ designator: '', number: '', net: '', x, y, shape: 'circle', w: drill, h: drill, rotation: 0, polygon: [], layers: 0, drill, plated: false, maskExpansion: null, pasteExpansion: null });
  }
  const used = [...copies.keys()].map((id) => boards.get(id)!);
  return {
    ...first,
    ...made,
    name,
    clearance: Math.min(...used.map(({ clearance }) => clearance)),
    trackWidth: Math.min(...used.map(({ trackWidth }) => trackWidth)),
    outlines: cuts.outlines,
    ...(cuts.vcuts.length === 0 ? {} : { vcuts: cuts.vcuts }),
  };
}
