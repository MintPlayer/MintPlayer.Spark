import { Injectable, computed, signal } from '@angular/core';
import { fromRecords, readCadFile, recordsFromContent, type CadRecords } from '@mintplayer/mercator-cad';
import { readCellRecords } from '@mintplayer/mercator-render';
import { insertScale, styleItems, usableItems, type StyleItem, type SymbolChoice } from '@mintplayer/mercator-snap';
import type { DrawingIndex } from '../view.protocol';
import { readStyleDrawing, type ReadStyleDrawing } from './style-reading';
import type { LibraryUse, StyleUses } from './style-uses';

// The user's style drawings and the starter, read without opening them in the viewer (styles PRD D21, D27, D46): each
// one's index and cells are fetched and read into a document, once per version. Insert symbol's picker, the linetype
// list and the Plane tab's patterns (app-b) all read the items from here.

/** A style drawing in the library: what was read, its items, and whether it is the read-only starter (D46). */
export interface LibraryDrawing extends ReadStyleDrawing {
  readonly starter: boolean;
  readonly items: readonly StyleItem[];
}

/** One usable item with the drawing it is in. */
export interface LibraryEntry {
  readonly key: string;
  readonly drawing: LibraryDrawing;
  readonly item: StyleItem;
}

interface ListedDrawing {
  readonly key: string;
  readonly name: string;
  readonly modifiedAt: string;
}

interface StarterInfo {
  readonly key: string;
  readonly name: string;
  readonly sourceVersion: string;
}

const RECENT_KEY = 'mercator.recentSymbols';
const RECENT_MAX = 8;

const api = (path: string): string => `/api/mercator/${path}`;

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return (await response.json()) as T;
}

/** The records of a style drawing of the user's: its head and every cell, whole. */
async function recordsOfDrawing(key: string): Promise<{ records: CadRecords; version: string }> {
  const index = await getJson<DrawingIndex>(api(`drawings/${encodeURIComponent(key)}`));
  const records = recordsFromContent(index);
  const cells = await Promise.all(
    index.cells.map(async (cell) => {
      const response = await fetch(api(`drawings/${encodeURIComponent(key)}/cells/${index.generation}/${encodeURIComponent(cell.cell)}`), { headers: { Accept: 'application/gzip' } });
      if (!response.ok) throw new Error(`The cell ${cell.cell} answered ${response.status}.`);
      return readCellRecords(await response.arrayBuffer());
    }),
  );
  for (const cell of cells) for (const [handle, record] of cell) records.records.set(handle, record);
  return { records, version: String(index.version) };
}

@Injectable({ providedIn: 'root' })
export class StyleLibraryService {
  private readonly all = signal<readonly LibraryDrawing[]>([]);
  /** The style drawings read, the starter among them. */
  readonly drawings = this.all.asReadonly();
  /** Every usable item of every drawing (D23: an invalid one is not offered anywhere). */
  readonly entries = computed<readonly LibraryEntry[]>(() =>
    this.all().flatMap((drawing) => usableItems(drawing.items).map((item) => ({ key: item.key, drawing, item }))),
  );
  readonly symbols = computed(() => this.entries().filter((e) => e.item.kind === 'symbol'));
  readonly lineStyles = computed(() => this.entries().filter((e) => e.item.kind === 'lineStyle'));
  /** The patterns, for the Plane tab's fill styles (D36). */
  readonly patterns = computed(() => this.entries().filter((e) => e.item.kind === 'pattern'));
  /** The keys of the symbols used last, newest first (D27). */
  readonly recent = signal<readonly string[]>(this.loadRecent());
  readonly loaded = signal(false);

  /** Drawings by their key and the version stamp they were read at (`modifiedAt`, or the starter's `sourceVersion`). */
  private readonly cache = new Map<string, { stamp: string; drawing: LibraryDrawing }>();
  private pending: Promise<void> | null = null;

  /** Lists the drawings and reads those that changed since the last time. Calls share one run. */
  refresh(): Promise<void> {
    this.pending ??= this.load().finally(() => (this.pending = null));
    return this.pending;
  }

  private async load(): Promise<void> {
    const drawings: LibraryDrawing[] = [];
    try {
      const list = await getJson<{ drawings: ListedDrawing[]; starter: StarterInfo | null }>(api('drawings?kind=StyleDrawing'));
      if (list.starter !== null) await this.read(list.starter.key, list.starter.name, list.starter.sourceVersion, true, drawings);
      for (const listed of list.drawings) await this.read(listed.key, listed.name, listed.modifiedAt, false, drawings);
    } catch (error) {
      console.error('[mercator] the style library could not be listed.', error);
    }
    this.all.set(drawings);
    this.loaded.set(true);
  }

  private async read(key: string, name: string, stamp: string, starter: boolean, into: LibraryDrawing[]): Promise<void> {
    const cached = this.cache.get(key);
    if (cached !== undefined && cached.stamp === stamp) {
      into.push(cached.drawing);
      return;
    }
    try {
      let read: ReadStyleDrawing;
      if (starter) {
        // The starter stores no records: its DXF is read here, as an import would (api-server).
        const response = await fetch(api('starter/source'));
        if (!response.ok) throw new Error(`The starter's source answered ${response.status}.`);
        read = readStyleDrawing(key, name, stamp, readCadFile(new Uint8Array(await response.arrayBuffer())).document);
      } else {
        const { records, version } = await recordsOfDrawing(key);
        read = readStyleDrawing(key, name, version, fromRecords(records));
      }
      const drawing: LibraryDrawing = { ...read, starter, items: styleItems(read.data) };
      this.cache.set(key, { stamp, drawing });
      into.push(drawing);
    } catch (error) {
      console.error(`[mercator] the style drawing ${name} could not be read.`, error);
    }
  }

  entry(key: string): LibraryEntry | undefined {
    return this.entries().find((e) => e.key === key);
  }

  /** What Insert symbol needs of an item (D27): sizes and the outline in the block's own coordinates. */
  symbolChoice(entry: LibraryEntry, drawingScale: number): SymbolChoice {
    const { item } = entry;
    const base = item.hotspots[0];
    return {
      item: item.key,
      size: item.size,
      rotatable: item.rotatable,
      north: item.north,
      base,
      snapPoints: item.snapPoints,
      outline: item.shapes.map((shape) => shape.draft),
      drawingScale,
    };
  }

  /** The scale an INSERT of the choice takes for the user's factor. */
  insertScaleOf(choice: SymbolChoice, factor: number): number {
    return insertScale(choice, factor);
  }

  /** The uses a command needs for these item keys and built-in linetype names. */
  usesOf(keys: readonly string[], builtIn: readonly string[] = []): StyleUses {
    const byDrawing = new Map<string, { drawing: LibraryDrawing; keys: string[] }>();
    for (const key of keys) {
      const entry = this.entry(key);
      if (entry === undefined) continue;
      const slot = byDrawing.get(entry.drawing.data.id) ?? { drawing: entry.drawing, keys: [] };
      slot.keys.push(key);
      byDrawing.set(entry.drawing.data.id, slot);
    }
    const library: LibraryUse[] = [...byDrawing.values()].map(({ drawing, keys: items }) => ({ drawing: drawing.data, records: drawing.records, items }));
    return { builtIn, library };
  }

  /** The drawings in full, for `staleItems` (update from library, D25). */
  drawingData(): readonly LibraryDrawing[] {
    return this.all();
  }

  /** Remembers a symbol as used last (D27). */
  remember(key: string): void {
    const next = [key, ...this.recent().filter((k) => k !== key)].slice(0, RECENT_MAX);
    this.recent.set(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // A browser without storage keeps the list for the session.
    }
  }

  private loadRecent(): readonly string[] {
    try {
      const stored = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
      return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === 'string').slice(0, RECENT_MAX) : [];
    } catch {
      return [];
    }
  }
}
