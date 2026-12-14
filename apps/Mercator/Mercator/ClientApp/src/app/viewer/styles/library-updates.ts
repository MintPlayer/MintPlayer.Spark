import { computed, signal } from '@angular/core';
import {
  comparedPicture,
  itemIdOf,
  joinBoxes,
  pictureBox,
  shownFor,
  styleUpdates,
  type PictureBox,
  type StyleCopy,
  type StylePicture,
  type StyleUpdate,
  type StyleUpdateReason,
} from '@mintplayer/mercator-snap';
import type { ViewRequest } from '../view.protocol';
import type { LibraryDrawing, LibraryEntry, StyleLibraryService } from './style-library.service';
import type { StylesResponse } from './styles-protocol';

// Update from library, on the page (docs/mercator_library_update_PRD.md D5, D17, D20): which of the drawing's symbols, line styles
// and patterns look different in the user's libraries, the dialog that shows and ticks them, and the message at the top of the
// drawing. The worker says what the drawing has (`styleCopies`); the library's drawings are read here.

export interface LibraryUpdatesHost {
  send(message: ViewRequest): void;
  mayEdit(): boolean;
  /** Says a text on the command line, by its translation key, with what its `{0}` stands for. */
  say(key: string, ...fills: unknown[]): void;
  translate(key: string): string;
}

/** A row of the dialog: one copy. */
export interface UpdateRow {
  readonly id: string;
  readonly copy: StyleCopy;
  readonly reason: StyleUpdateReason;
  /** The items it can become; the user chooses when there are more than one. */
  readonly matches: readonly LibraryEntry[];
  /** What it becomes: its only match, or what the user chose. */
  readonly chosen: LibraryEntry | null;
  readonly ticked: boolean;
  readonly before: StylePicture;
  readonly after: StylePicture | null;
  /** What both pictures show, so that they are at one scale; null when one is in metres and the other in millimetres. */
  readonly box: PictureBox | null;
}

const entryOf = ({ drawing, item }: { drawing: LibraryDrawing; item: LibraryEntry['item'] }): LibraryEntry => ({ id: itemIdOf(drawing.data, item), key: item.key, drawing, item });

const versionOf = ({ data }: LibraryDrawing): string => `${data.id}:${data.version}`;

export class LibraryUpdates {
  /** What the drawing has of the libraries, and the patterns of planes that say nothing of one, which only the dialog asks for (D19). */
  readonly copies = signal<readonly StyleCopy[]>([]);
  private readonly planes = signal<readonly StyleCopy[]>([]);
  readonly open = signal(false);
  /** Whether the worker is still looking for those planes. */
  readonly searching = signal(false);

  /** The user's ticks and choices in the dialog, by row. */
  private readonly ticks = signal<ReadonlyMap<string, boolean>>(new Map());
  private readonly choices = signal<ReadonlyMap<string, string>>(new Map());
  private readonly notNow = signal<ReadonlySet<string>>(new Set());
  private drawing = '';
  private seq = 0;

  private readonly changed = computed(() => styleUpdates(this.copies(), this.library.library()));

  /** Those with a match first; what the libraries don't have stands below (D5). */
  readonly rows = computed<readonly UpdateRow[]>(() => {
    const rows = new Map<string, UpdateRow>();
    for (const update of [...this.changed(), ...styleUpdates(this.planes(), this.library.library())]) {
      const row = this.rowOf(update);
      // Planes with the same pattern can differ: they are one row, since all of them take the pattern's new lines.
      if (!rows.has(row.id)) rows.set(row.id, row);
    }
    return [...rows.values()].sort((a, b) => Number(a.matches.length === 0) - Number(b.matches.length === 0));
  });
  readonly tickable = computed(() => this.rows().filter(({ chosen }) => chosen !== null));
  readonly ticked = computed(() => this.rows().filter(({ ticked }) => ticked));

  /**
   * How many of the drawing's copies the message at the top counts (D17): 0 while the list of libraries isn't complete, and after
   * "Not now" until one of the libraries changes.
   */
  readonly notice = computed(() => {
    const outdated = this.changed().filter(({ matches }) => matches.length > 0);
    const put = this.notNow();
    const isNew = outdated.some(({ matches }) => matches.some(({ drawing }) => !put.has(versionOf(drawing))));
    return this.library.library().complete && isNew ? outdated.length : 0;
  });

  constructor(
    private readonly host: LibraryUpdatesHost,
    private readonly library: Pick<StyleLibraryService, 'library' | 'refresh' | 'entry' | 'usesOf'>,
  ) {}

  /** A drawing opened: the worker says what it has of the libraries, when it has anything. */
  attach(drawing: string): void {
    this.drawing = drawing;
    this.copies.set([]);
    this.notNow.set(new Set(loadNotNow().get(drawing)));
    this.close();
  }

  receive(message: Extract<StylesResponse, { type: 'styleCopies' | 'planeCopies' | 'stylesUpdated' }>): void {
    switch (message.type) {
      case 'styleCopies':
        this.copies.set(message.copies);
        return;
      case 'stylesUpdated':
        if (message.updated === 1) this.host.say('app.updateFromLibraryDoneOne');
        else this.host.say('app.updateFromLibraryDone', message.updated);
        return;
      case 'planeCopies':
        if (message.seq !== this.seq) return;
        this.planes.set(message.copies);
        this.searching.set(false);
        if (this.open()) return;
        if (this.rows().length > 0) this.open.set(true);
        else this.host.say(this.library.library().complete ? 'app.updateFromLibraryNone' : 'app.updateFromLibraryUnread');
    }
  }

  /**
   * The command, and the message's "Show": reads the libraries again and lists what changed. The worker is asked for the planes whose
   * pattern the drawing keeps no source of; that takes longer, as it reads the whole drawing.
   */
  async ask(): Promise<void> {
    this.close();
    const seq = ++this.seq;
    await this.library.refresh();
    if (seq !== this.seq) return;
    this.searching.set(true);
    this.host.send({ type: 'planeCopies', seq });
    if (this.rows().length > 0) this.open.set(true);
    else this.host.say('app.updateFromLibrarySearching');
  }

  /** Closes the dialog and forgets what was ticked and chosen. An answer that is still on its way doesn't open it again. */
  close(): void {
    this.seq++;
    this.open.set(false);
    this.searching.set(false);
    this.planes.set([]);
    this.ticks.set(new Map());
    this.choices.set(new Map());
  }

  tick(id: string, on: boolean): void {
    this.ticks.update((ticks) => new Map(ticks).set(id, on));
  }

  tickAll(on: boolean): void {
    this.ticks.set(new Map(this.tickable().map(({ id }) => [id, on])));
  }

  /** The user chose one of a row's matches, or the symbol that takes the place of one the libraries don't have (D20). */
  choose(id: string, entry: string): void {
    this.choices.update((choices) => new Map(choices).set(id, entry));
    this.tick(id, true);
  }

  /** The dialog's OK: the ticked copies get their items' shapes, as one command. */
  confirm(): void {
    const ticked = this.ticked();
    this.close();
    if (ticked.length === 0 || !this.host.mayEdit()) return;
    const updates = ticked.map(({ copy, chosen }) => ({ copy: copy.name, kind: copy.kind, drawing: chosen!.drawing.data.id, layer: chosen!.item.layer }));
    const { library } = this.library.usesOf([...new Set(ticked.map(({ chosen }) => chosen!.id))]);
    this.host.send({ type: 'updateStyles', name: this.host.translate('app.cmdUpdateFromLibrary'), updates, library: [...library] });
  }

  /** The message's "Not now": it stays away in this browser until one of these libraries changes. */
  later(): void {
    const versions = new Set(this.changed().flatMap(({ matches }) => matches.map(({ drawing }) => versionOf(drawing))));
    this.notNow.set(versions);
    saveNotNow(this.drawing, [...versions]);
  }

  private rowOf({ copy, reason, matches }: StyleUpdate<LibraryDrawing>): UpdateRow {
    const id = `${copy.kind}:${copy.name}`;
    const entries = matches.map(entryOf);
    const choice = this.choices().get(id);
    const chosen = (choice === undefined ? (entries.length === 1 ? entries[0] : undefined) : this.library.entry(choice)) ?? null;
    const shown = shownFor(copy, chosen?.item ?? null);
    const after = chosen === null ? null : comparedPicture(chosen.item);
    const box = after === null || chosen?.item.size !== shown.size ? null : joinBoxes(pictureBox(shown.picture), pictureBox(after));
    return { id, copy, reason, matches: entries, chosen, ticked: chosen !== null && (this.ticks().get(id) ?? true), before: shown.picture, after, box };
  }
}

// "Not now", by drawing: the versions of the libraries it was said for. The oldest drawings go when there are many.

const NOT_NOW_KEY = 'mercator.libraryNotNow';
const NOT_NOW_MAX = 100;

function loadNotNow(): Map<string, string[]> {
  try {
    const stored = JSON.parse(localStorage.getItem(NOT_NOW_KEY) ?? '[]') as unknown;
    return new Map(Array.isArray(stored) ? (stored as [string, string[]][]) : []);
  } catch {
    return new Map();
  }
}

function saveNotNow(drawing: string, versions: readonly string[]): void {
  const stored = loadNotNow();
  stored.delete(drawing);
  try {
    localStorage.setItem(NOT_NOW_KEY, JSON.stringify([...stored, [drawing, versions]].slice(-NOT_NOW_MAX)));
  } catch {
    // A browser without storage keeps it for the session.
  }
}
