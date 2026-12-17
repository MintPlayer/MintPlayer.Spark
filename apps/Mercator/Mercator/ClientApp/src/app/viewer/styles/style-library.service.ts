import { Injectable, computed, signal } from '@angular/core';
import { fromRecords, readCadFile, type CadDocument } from '@mintplayer/mercator-cad';
import { addPlainTemplates } from '../sheets/templates/plain-templates';
import { templateListings, type TemplateListing } from '../sheets/templates/template-graft';
import { insertScale, itemIdOf, styleItems, usableItems, type StyleItem, type StyleLibraryItems, type SymbolChoice } from '@mintplayer/mercator-snap';
import { recordsOfDrawing } from '../../import/drawing-records';
import { readStyleDrawing, type ReadStyleDrawing } from './style-reading';
import type { LibraryUse, StyleUses } from './style-uses';

// The user's style drawings and the starter, read without opening them in the viewer (styles PRD D21, D27, D46): each
// one's index and cells are fetched and read into a document, once per version. Insert symbol's picker, the linetype
// list and the Plane tab's patterns (app-b) all read the items from here.

/** A style drawing in the library: what was read, its usable items, and whether it is the read-only starter (D46). */
export interface LibraryDrawing extends ReadStyleDrawing {
  readonly starter: boolean;
  /** The folder the user put it in, which tells two libraries of the same name apart. */
  readonly folder: string | null;
  readonly items: readonly StyleItem[];
  /** The paper layouts that are sheet templates (annotation PRD D24). */
  readonly templates: readonly TemplateListing[];
}

/**
 * One usable item with the drawing it is in. It is known by its `id` (library update PRD D9), since two libraries can have the same
 * names; its `key`, `group$name`, is what a code library and the recent symbols keep.
 */
export interface LibraryEntry {
  readonly id: string;
  readonly key: string;
  readonly drawing: LibraryDrawing;
  readonly item: StyleItem;
}

interface ListedDrawing {
  readonly key: string;
  readonly name: string;
  readonly folder: string | null;
  readonly modifiedAt: string;
}

/** A drawing to read, with what tells whether it was read already: its name and when it changed last, or the starter's version. */
interface ToRead {
  readonly key: string;
  readonly name: string;
  readonly stamp: string;
  readonly starter: boolean;
  readonly folder: string | null;
}

interface StarterInfo {
  readonly key: string;
  readonly name: string;
  readonly sourceVersion: string;
}

const RECENT_KEY = 'mercator.recentSymbols';
const RECENT_MAX = 8;

const api = (path: string): string => `/api/mercator/${path}`;

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return (await response.json()) as T;
}

/**
 * Whether a failed read was the page leaving (followups PRD D25, #888): its signal was aborted, or the read says it was. That is no
 * failure to log; a read that failed on its own still is.
 */
export function isPageAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true || (error instanceof DOMException && error.name === 'AbortError');
}

@Injectable({ providedIn: 'root' })
export class StyleLibraryService {
  private readonly all = signal<readonly LibraryDrawing[]>([], { equal: (a, b) => a.length === b.length && a.every((drawing, i) => drawing === b[i]) });
  private readonly complete = signal(false);
  /** The style drawings read: the user's own, the one changed last first, and then the starter (library update PRD D9). */
  readonly drawings = this.all.asReadonly();
  /** The same for whoever looks for a placed symbol's item: with one that couldn't be read, none may be taken for gone (D4 there). */
  readonly library = computed<StyleLibraryItems<LibraryDrawing>>(() => ({ drawings: this.all(), complete: this.complete() }));
  /** Every usable item of every drawing (D23: an invalid one is not offered anywhere). */
  readonly entries = computed<readonly LibraryEntry[]>(() =>
    this.all().flatMap((drawing) => drawing.items.map((item) => ({ id: itemIdOf(drawing.data, item), key: item.key, drawing, item }))),
  );
  readonly symbols = computed(() => this.entries().filter((e) => e.item.kind === 'symbol'));
  readonly lineStyles = computed(() => this.entries().filter((e) => e.item.kind === 'lineStyle'));
  /** The patterns, for the Plane tab's fill styles (D36). */
  readonly patterns = computed(() => this.entries().filter((e) => e.item.kind === 'pattern'));
  /** The keys of the symbols used last, newest first (D27). */
  readonly recent = signal<readonly string[]>(this.loadRecent());
  readonly loaded = signal(false);

  /** Drawings by their key and the stamp they were read at (`ToRead`). */
  private readonly cache = new Map<string, { stamp: string; drawing: LibraryDrawing }>();
  private pending: Promise<void> | null = null;
  private pendingSignal: AbortSignal | undefined;

  /**
   * Lists the drawings and reads those that changed since the last time. Calls share one run, which takes the signal of the call that
   * started it: the page's, so that leaving it stops the reads, and an abort says nothing (#888).
   */
  refresh(signal?: AbortSignal): Promise<void> {
    // A run that the page's leaving aborted is not joined: it reads nothing more.
    if (this.pending === null || this.pendingSignal?.aborted === true) {
      const run: Promise<void> = this.load(signal).finally(() => {
        if (this.pending === run) this.pending = null;
      });
      this.pending = run;
      this.pendingSignal = signal;
    }
    return this.pending;
  }

  private async load(signal?: AbortSignal): Promise<void> {
    let list: { drawings: ListedDrawing[]; starter: StarterInfo | null };
    try {
      list = await getJson(api('drawings?kind=StyleDrawing'), signal);
    } catch (error) {
      // What was read before stays: a request that failed doesn't mean the libraries are gone (library update PRD D4).
      if (isPageAbort(error, signal)) return;
      console.error('[mercator] the style library could not be listed.', error);
      this.complete.set(false);
      this.loaded.set(true);
      return;
    }
    // A new name doesn't change the drawing, and it is its items' group.
    const listed: ToRead[] = list.drawings.map(({ key, name, modifiedAt, folder }) => ({ key, name, stamp: `${modifiedAt} ${name}`, starter: false, folder }));
    if (list.starter !== null) listed.push({ key: list.starter.key, name: list.starter.name, stamp: list.starter.sourceVersion, starter: true, folder: null });
    const drawings: LibraryDrawing[] = [];
    let complete = true;
    for (const one of listed) {
      try {
        drawings.push(await this.read(one, signal));
      } catch (error) {
        // The page left: nothing is read or kept from this run, and the libraries stay as they were.
        if (isPageAbort(error, signal)) return;
        console.error(`[mercator] the style drawing ${one.name} could not be read.`, error);
        complete = false;
        const before = this.cache.get(one.key);
        if (before !== undefined) drawings.push(before.drawing);
      }
    }
    this.all.set(drawings);
    this.complete.set(complete);
    this.loaded.set(true);
  }

  private async read({ key, name, stamp, starter, folder }: ToRead, signal?: AbortSignal): Promise<LibraryDrawing> {
    const cached = this.cache.get(key);
    if (cached !== undefined && cached.stamp === stamp) {
      // Putting it in a folder doesn't change the drawing.
      if (cached.drawing.folder !== folder) this.cache.set(key, { stamp, drawing: { ...cached.drawing, folder } });
      return this.cache.get(key)!.drawing;
    }
    let read: ReadStyleDrawing;
    let document: CadDocument;
    if (starter) {
      // The starter stores no records: its DXF is read here, as an import would (api-server).
      const response = await fetch(api('starter/source'), { signal });
      if (!response.ok) throw new Error(`The starter's source answered ${response.status}.`);
      document = readCadFile(new Uint8Array(await response.arrayBuffer())).document;
      read = readStyleDrawing(key, name, stamp, document);
      // Annotation PRD D24: Mercator's own plain sheets are templates of the starter (A4, A3, A1 and a long one), made as it is read.
      addPlainTemplates(document);
    } else {
      const { records, version } = await recordsOfDrawing(key, signal);
      document = fromRecords(records);
      read = readStyleDrawing(key, name, version, document);
    }
    // Annotation PRD D24: the paper layouts that hold shapes or views are the drawing's sheet templates.
    const templates = templateListings(document, { key, name, starter });
    const drawing: LibraryDrawing = { ...read, starter, folder, items: usableItems(styleItems(read.data)), templates };
    this.cache.set(key, { stamp, drawing });
    return drawing;
  }

  /** An entry by its id, or the first one with this `group$name` key. */
  entry(item: string): LibraryEntry | undefined {
    return this.entries().find(({ id }) => id === item) ?? this.entries().find(({ key }) => key === item);
  }

  /** What Insert symbol needs of an item (D27): sizes and the outline in the block's own coordinates. */
  symbolChoice(entry: LibraryEntry, printScale: number): SymbolChoice {
    const { item } = entry;
    const base = item.hotspots[0];
    return {
      item: entry.id,
      size: item.size,
      rotatable: item.rotatable,
      north: item.north,
      base,
      snapPoints: item.snapPoints,
      outline: item.shapes.map((shape) => shape.draft),
      printScale,
    };
  }

  /** The scale an INSERT of the choice takes for the user's factor. */
  insertScaleOf(choice: SymbolChoice, factor: number): number {
    return insertScale(choice, factor);
  }

  /** The uses a command needs for these items, each by its id or its key, and these built-in linetype names. */
  usesOf(items: readonly string[], builtIn: readonly string[] = []): StyleUses {
    const byDrawing = new Map<LibraryDrawing, string[]>();
    for (const item of items) {
      const drawing = this.entry(item)?.drawing;
      if (drawing !== undefined) byDrawing.set(drawing, [...(byDrawing.get(drawing) ?? []), item]);
    }
    const library = [...byDrawing].map(([drawing, own]): LibraryUse => ({ drawing: drawing.data, records: drawing.records, items: own }));
    return { builtIn, library };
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
