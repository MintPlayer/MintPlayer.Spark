import type { Vec2 } from './geometry';
import { fromUcs, vectorFromUcs, WORLD_UCS, type Ucs } from './ucs';

// The command registry (D30, PRD §5.34): one list of commands, shown as the toolbar, the command line and the palette.
// It knows ids, groups and aliases; the page gives the localized names, so it knows no language.

/** A command's place in the toolbar, by task (D30). */
export type CommandGroup = 'draw' | 'modify' | 'survey' | 'annotate' | 'measure' | 'view' | 'edit';

/**
 * What a command does in a PCB design, symbol or footprint (docs/mercator_pcb_PRD.md S1, F7):
 * - `allow`: it runs as anywhere;
 * - `guarded`: it runs, and the CAD library guards the PCB shapes one by one. A trim's pieces keep their net, a mirror turns
 *   a part to the other side, and a fillet on copper or an explode of a placed part is refused;
 * - `refuse`: it is greyed out, and the worker refuses it too. A scale breaks pad sizes and track widths, divide and measure
 *   make points, and overkill could take a pad for a duplicate.
 */
export type PcbUse = 'allow' | 'guarded' | 'refuse';

/** Where a PCB design's command works: on its board, which is model space, or on a sheet of its schematic. */
export type PcbSpace = 'board' | 'sheet';

/** What the registry knows of a command: its English id, its group, and its AutoCAD-compatible aliases. */
export interface CommandInfo {
  readonly id: string;
  readonly group: CommandGroup;
  /** Matched without case: `L`, `PL`, `TR`, … */
  readonly aliases: readonly string[];
  /** What it does in a PCB drawing; absent is {@link pcbUseOf}'s default. */
  readonly pcb?: PcbUse;
  /** The space of a PCB design it belongs to: the page goes there before the command starts. Absent, it runs where the user is. */
  readonly pcbSpace?: PcbSpace;
}

/** A command's use in a PCB drawing: its own, or else `refuse` for the survey commands and `allow` for the rest. */
export const pcbUseOf = (command: CommandInfo): PcbUse => command.pcb ?? (command.group === 'survey' ? 'refuse' : 'allow');

/** Lower case, without accents: how the palette compares names ("décaler" is "decaler"). */
const folded = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .trim();

/** Whether the letters of `query` stand in `text` in order. */
function inOrder(text: string, query: string): boolean {
  let at = 0;
  for (const letter of query) {
    at = text.indexOf(letter, at);
    if (at < 0) return false;
    at++;
  }
  return true;
}

/** The commands, by every id and alias they answer to. */
export class CommandRegistry<T extends CommandInfo> {
  private readonly typed = new Map<string, T>();

  /**
   * Throws when two commands answer to one name: an alias can never shadow another command. An alias that repeats its
   * own command's id (case ignored) shadows nothing, and is taken.
   */
  constructor(readonly commands: readonly T[]) {
    for (const command of commands) {
      for (const name of [command.id, ...command.aliases]) {
        const key = name.toUpperCase();
        const other = this.typed.get(key);
        if (other === command) continue;
        if (other !== undefined) throw new Error(`"${name}" names both ${other.id} and ${command.id}.`);
        this.typed.set(key, command);
      }
    }
  }

  /** The command typed: its id or an alias, case and the spaces around it ignored; null for none. */
  find(typed: string): T | null {
    return this.typed.get(typed.trim().toUpperCase()) ?? null;
  }

  /** A group's commands, in the registry's order: the toolbar's. */
  group(group: CommandGroup): T[] {
    return this.commands.filter((command) => command.group === group);
  }

  /**
   * The palette's matches (Ctrl+K), best first, in the registry's order among equals:
   * 1. an exact id or alias;
   * 2. a localized name starting with the query;
   * 3. an id starting with it;
   * 4. a word of the name starting with it;
   * 5. a name containing it;
   * 6. from three letters, the query's letters in the name in order.
   * Accents and case are ignored. An empty query lists every command.
   */
  search(query: string, nameOf: (command: T) => string, limit = 20): T[] {
    const q = folded(query);
    if (q === '') return this.commands.slice(0, limit);
    const ranked: { command: T; rank: number; order: number }[] = [];
    this.commands.forEach((command, order) => {
      const name = folded(nameOf(command));
      const id = command.id.toLowerCase();
      let rank: number;
      if (id === q || command.aliases.some((alias) => alias.toLowerCase() === q)) rank = 0;
      else if (name.startsWith(q)) rank = 1;
      else if (id.startsWith(q)) rank = 2;
      else if (name.split(/[\s\-/]+/).some((word) => word.startsWith(q))) rank = 3;
      else if (name.includes(q)) rank = 4;
      else if (q.length >= 3 && inOrder(name, q)) rank = 5;
      else return;
      ranked.push({ command, rank, order });
    });
    ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
    return ranked.slice(0, limit).map(({ command }) => command);
  }
}

/** Where a typed point is read from (D30): the last point, the cursor, and how angles are typed (D10). */
export interface PointEntryContext {
  /** The point `@` input and a lone distance start from: the command's last point; null when it has none. */
  last: Vec2 | null;
  /** The cursor, which a lone distance goes towards (direct distance entry); null when off the canvas. */
  cursor: Vec2 | null;
  /** Reads a typed angle into radians, counter-clockwise from +x; null when it is no angle. */
  angle: (text: string) => number | null;
  /**
   * The active user coordinate system (D37): typed coordinates and angles are its, and the result is the world's.
   * `last` and `cursor` stay in the world. World without it.
   */
  ucs?: Ucs;
  /** Reads a typed length into drawing units, in the user's length unit (line tools PRD D22); a plain number when absent. */
  length?: (text: string) => number | null;
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** A typed number, with a decimal comma when `comma`; null when it is none. */
function numberOf(text: string, comma: boolean): number | null {
  const t = (comma ? text.replace(',', '.') : text).trim();
  return NUMBER.test(t) ? Number(t) : null;
}

/**
 * Reads a point as a user types it (D30, AutoCAD's forms), or null when the text is none of them or needs a last point
 * there is none of:
 * - `x,y` absolute, `@dx,dy` relative to the last point;
 * - `d<a` polar from the origin, `@d<a` polar from the last point, the angle read by the context (D10);
 * - a lone `d`: that distance from the last point towards the cursor, or along +x without one.
 * Decimals take a point. With a semicolon between the coordinates (`12,5;3,25`), they take a comma.
 */
export function parsePointEntry(text: string, context: PointEntryContext): Vec2 | null {
  let t = text.trim();
  const relative = t.startsWith('@');
  if (relative) t = t.slice(1).trim();
  const base: Vec2 | null = relative ? context.last : [0, 0];
  if (base === null || t === '') return null;
  // Every typed coordinate is the active system's (D37): an absolute point is read in it, a relative one turns with it.
  const ucs = context.ucs ?? WORLD_UCS;
  const place = (local: Vec2): Vec2 => {
    if (!relative) return fromUcs(ucs, local);
    const delta = vectorFromUcs(ucs, local);
    return [base[0] + delta[0], base[1] + delta[1]];
  };

  const lengthOf = (text: string, comma: boolean): number | null => {
    if (context.length === undefined) return numberOf(text, comma);
    return context.length(comma ? text.replace(",", ".") : text);
  };

  const polar = t.indexOf('<');
  if (polar >= 0) {
    const distance = lengthOf(t.slice(0, polar), false);
    const angle = context.angle(t.slice(polar + 1));
    if (distance === null || angle === null || t.slice(0, polar).includes(',')) return null;
    return place([distance * Math.cos(angle), distance * Math.sin(angle)]);
  }

  const comma = t.includes(';');
  const parts = t.split(comma ? ';' : ',');
  if (parts.length === 2) {
    const x = lengthOf(parts[0], comma);
    const y = lengthOf(parts[1], comma);
    return x === null || y === null ? null : place([x, y]);
  }

  // Direct distance entry: a lone distance, from the last point.
  const distance = parts.length === 1 && !relative ? lengthOf(t, false) : null;
  const last = context.last;
  if (distance === null || last === null) return null;
  const cursor = context.cursor;
  const dx = cursor === null ? 0 : cursor[0] - last[0];
  const dy = cursor === null ? 0 : cursor[1] - last[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return [last[0] + distance, last[1]];
  return [last[0] + (distance * dx) / length, last[1] + (distance * dy) / length];
}
