import type { PackComponent, PackFootprint, PackSymbol } from '@mintplayer/mercator-pcb';

// The Basics of the Parts window (docs/mercator_command_ui_PRD.md D44, D54): the some thirty parts a design usually starts with, for surface
// mounting and for through holes. The pack build picks them by `basics.json`, checks each, and writes them with their symbols and footprints
// into one file (`PackBasics`); here is what the page makes of it.

/** The pack they are all from: LibrePCB's parts name a maker's device, KiCad's a kind of part. */
export const BASICS_SOURCE = 'kicad';

/** How a part is fixed to the board: on its surface, or with its legs through holes. */
export type Mounting = 'smd' | 'tht';
export const MOUNTINGS: readonly Mounting[] = ['smd', 'tht'];

/** A Basic for one way of mounting: KiCad's component with its one footprint, and the component's version in the packs. */
export interface BasicChoice {
  readonly library: string;
  readonly hash: string;
  readonly component: PackComponent;
}

/** A Basic as the file lists it: `smd`, `tht` or both. */
export interface BasicPart {
  readonly id: string;
  readonly group: string;
  readonly smd: BasicChoice | null;
  readonly tht: BasicChoice | null;
}

/** A symbol or a footprint the Basics name. */
export interface BasicDrawing<T> {
  readonly library: string;
  readonly licence: string;
  readonly hash: string;
  readonly part: T;
}

/** `/packs/basics.json.gz`. */
export interface BasicsData {
  readonly parts: readonly BasicPart[];
  readonly symbols: readonly BasicDrawing<PackSymbol>[];
  readonly footprints: readonly BasicDrawing<PackFootprint>[];
}

/** A Basic as the window shows it for a way of mounting. */
export interface BasicTile {
  readonly id: string;
  readonly group: string;
  readonly choice: BasicChoice;
  /** How this one is mounted: the other way when the Basics have it only so (pin headers go through holes). */
  readonly mounting: Mounting;
  /** Its first gate's symbol, `library:name`. */
  readonly symbol: string;
}

/** The Basics for a way of mounting, in the file's order. */
export function basicTiles(parts: readonly BasicPart[], wanted: Mounting): BasicTile[] {
  const other: Mounting = wanted === 'smd' ? 'tht' : 'smd';
  return parts.flatMap((part) => {
    const mounting = part[wanted] === null ? other : wanted;
    const choice = part[mounting];
    return choice === null ? [] : [{ id: part.id, group: part.group, choice, mounting, symbol: choice.component.gates[0]?.symbol ?? '' }];
  });
}

/** What the tiles are grouped by, in order. */
export function basicGroups(tiles: readonly BasicTile[]): { readonly group: string; readonly tiles: readonly BasicTile[] }[] {
  const groups = new Map<string, BasicTile[]>();
  for (const tile of tiles) groups.set(tile.group, [...(groups.get(tile.group) ?? []), tile]);
  return [...groups].map(([group, of]) => ({ group, tiles: of }));
}

const capital = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);

/** The text key of a Basic's name, and of a group of them. Its synonyms are the same key with `Words`, for the search. */
export const basicName = (id: string): string => `app.pcbBasic${capital(id)}`;
export const basicGroupName = (group: string): string => `app.pcbBasicGroup${capital(group)}`;

const STORAGE_KEY = 'mercator.pcb-mounting';

/** The way of mounting chosen last in this browser; on the surface until one is. */
export function storedMounting(): Mounting {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'tht' ? 'tht' : 'smd';
  } catch {
    return 'smd';
  }
}

export function storeMounting(mounting: Mounting): void {
  try {
    localStorage.setItem(STORAGE_KEY, mounting);
  } catch {
    // A browser that keeps nothing asks again at the next visit.
  }
}
