import { computed, signal } from '@angular/core';
import { packSymbolInstances, type DisplayOverride, type Renderer, type SymbolInstance } from '@mintplayer/mercator-render';
import { hasCopyOf, modelPrintScale, type Modification, type SelectedEntity, type SymbolChoice } from '@mintplayer/mercator-snap';
import type { ViewRequest } from '../view.protocol';
import { LibraryUpdates } from './library-updates';
import { libraryOptions, neededLinetypes, shownKey, type LibraryOption, type LinetypeChoices, linetypeChoices, valuesOf } from './linetype-choices';
import { setLinetypeLabels } from './linetype-labels';
import { loadSizeMode, nextSizeMode, saveSizeMode, sizeModeKey } from './size-mode';
import type { LibraryEntry, StyleLibraryService } from './style-library.service';
import { hasUses, type StyleUses } from './style-uses';
import type { StylesResponse, SymbolBlockInfo, SymbolInstanceData } from './styles-protocol';

// The page's side of using styles in drawings (styles PRD M1, M4, M5, M6): it drives the renderer with what the worker
// says of the drawing's scale and its print-size symbols (D29, D31), owns the Navigate size toggle (D30), the Insert
// symbol picker's state (D27), the linetype list (D21) and "update from library" (D25). The viewer calls it from a few
// thin hooks; nothing here touches the DOM.

/** What the page gives it: the viewer's own members, as functions so the class stays free of the component. */
export interface StylesPageHost {
  renderer(): Renderer | undefined;
  send(message: ViewRequest): void;
  /** Draws again. */
  redraw(): void;
  /** The selection's handles. */
  selected(): ReadonlySet<string>;
  /** Whether this tab holds the edit lease, and says so on the command line when it does not. */
  mayEdit(): boolean;
  /** Says a message on the command line, by its translation key, with what its `{0}` stands for. */
  say(key: string, ...fills: unknown[]): void;
  translate(key: string): string;
  /** The key of the drawing that is open. */
  drawing(): string;
  modify(name: string, entities: readonly SelectedEntity[], change: Modification): void;
  /** The print scale of the space the page draws in now (`printScaleOf`): a symbol placed there is sized by it (print spaces round). */
  printScale(): number;
}

/**
 * What the picker is choosing for: Insert symbol's symbol, the symbol of the selected points (D28), or the one that takes the place
 * of a symbol the libraries no longer have (library update PRD D20).
 */
export type PickerPurpose = 'insert' | 'points' | 'update';

const toInstance = (data: SymbolInstanceData, selected: ReadonlySet<string>): SymbolInstance => ({
  x: data.x,
  y: data.y,
  rotation: data.rotation,
  scale: data.scale,
  rgb: data.rgb,
  layer: data.layer,
  byLayer: data.byLayer,
  selected: selected.has(data.handle),
});

export class StylesPage {
  readonly library: StyleLibraryService;
  /** The drawing's scale, 1:n (D29). */
  readonly scale = signal(500);
  /** The drawing's own `$INSUNITS` (line tools PRD D23): 0 is Unitless, read as metres. */
  readonly insUnits = signal(0);
  /** The Navigate size toggle (D30): the browser remembers it. */
  readonly sizeMode = signal<DisplayOverride>(loadSizeMode());
  /** Whether the symbol picker shows, and what for. */
  readonly pickerOpen = signal(false);
  readonly pickerPurpose = signal<PickerPurpose>('insert');
  /** What changed in the libraries since the drawing took it: the message, and "Update from library"'s dialog (D25). */
  readonly updates: LibraryUpdates;
  /** The symbol Insert symbol places: the picker's last choice. */
  private readonly chosen = signal<LibraryEntry | null>(null);

  /** The drawing's own linetype names, as the worker's last properties answer gave them (D21). */
  readonly ownLinetypes = signal<readonly string[]>([]);
  /**
   * The linetype list (D21): the drawing's own, then the built-in ones and the library's line styles. It follows the
   * library, which may be read after the list was first made (#811 D7).
   */
  private readonly choices = computed<LinetypeChoices>(() =>
    linetypeChoices(this.ownLinetypes(), libraryOptions(this.missing(this.library.lineStyles()), this.ownLinetypes()), (key) => this.host.translate(key)),
  );
  /** The list's names; its built-in and library entries' shown texts go to `linetypeLabel` with it. */
  readonly linetypeNames = computed<readonly string[]>(() => {
    const choices = this.choices();
    setLinetypeLabels(choices.labels);
    return [...choices.names];
  });
  /** The library patterns the drawing keeps (library update PRD D19). */
  private readonly ownPatterns = computed(() => this.updates.copies().filter(({ kind }) => kind === 'pattern').map(({ name }) => name));
  private readonly libraryPatterns = computed<readonly LibraryOption[]>(() => libraryOptions(this.missing(this.library.patterns()), this.ownPatterns()));
  /** Styles PRD D34: the Pattern list's entries beside the built-in ones: the drawing's own, then the style drawings', as the linetypes. */
  readonly patternOptions = computed(() => [...this.ownPatterns().map((name) => ({ value: name, label: shownKey(name) })), ...this.libraryPatterns()].map(({ value, label }) => ({ key: value, label })));

  private readonly blocks = new Map<string, SymbolBlockInfo>();
  private readonly byBlock = new Map<string, Map<string, SymbolInstanceData>>();
  private readonly blockOf = new Map<string, string>();
  private lastSelected = new Set<string>();
  private pickThen: (() => void) | null = null;
  private pickEntities: readonly SelectedEntity[] = [];
  private pickUpdate = '';

  constructor(
    private readonly host: StylesPageHost,
    library: StyleLibraryService,
  ) {
    this.library = library;
    this.updates = new LibraryUpdates(host, library);
  }

  /** Those of these items the drawing has no copy of, which a list offers beside its own (library update PRD D10). */
  private missing(entries: readonly LibraryEntry[]): LibraryEntry[] {
    const copies = this.updates.copies();
    return entries.filter(({ drawing, item }) => !hasCopyOf(copies, drawing, item));
  }

  /**
   * A drawing opened with this renderer (a reopen makes a new one): nothing is known of its symbols yet. The library is
   * read now (#811 D7), so the linetype and pattern lists hold the style drawings' items from the start.
   */
  attach(): void {
    // The library's reads end with this page (#888): a new drawing's renderer, or the viewer going, ends the last one's.
    this.detach();
    this.page = new AbortController();
    this.blocks.clear();
    this.byBlock.clear();
    this.blockOf.clear();
    this.lastSelected = new Set();
    this.applySizing();
    this.updates.attach(this.host.drawing());
    void this.library.refresh(this.page.signal);
  }

  /** The page is going: the library reads started for it stop, and say nothing (#888). */
  private page = new AbortController();

  detach(): void {
    this.page.abort();
  }

  /**
   * The tab shows again (#811 D7): a style drawing saved in another tab meanwhile is read. That tab saves when it is
   * hidden, and the library reads only the drawings whose stamp changed.
   */
  shown(): void {
    void this.library.refresh(this.page.signal);
  }

  /** The worker's styles messages: the scale, the print-size symbols' blocks and instances, what the drawing has of the libraries. */
  receive(message: StylesResponse): void {
    switch (message.type) {
      case 'scale':
        this.scale.set(message.scale);
        this.applySizing();
        return;
      // Line tools PRD D23: the drawing's own unit, after open, a change, an undo or a redo.
      case 'drawingUnit':
        this.insUnits.set(message.insUnits);
        this.applySizing();
        return;
      case 'symbols':
        this.symbols(message);
        return;
      case 'styleCopies':
      case 'planeCopies':
      case 'stylesUpdated':
        this.updates.receive(message);
    }
  }

  // The renderer (D29, D30, D31).

  /** The model's print scale: the drawing's scale times its units in a metre. */
  modelPrintScale(): number {
    return modelPrintScale(this.scale(), this.insUnits());
  }

  private applySizing(): void {
    const renderer = this.host.renderer();
    if (renderer === undefined) return;
    // The renderer's "scale" is the model's print scale: the units of the drawing in one metre of paper (print spaces round).
    const printScale = this.modelPrintScale();
    renderer.setSizing(printScale, this.sizeMode());
    renderer.setDrawingScale(printScale);
    renderer.setSymbolDisplay(this.sizeMode());
    this.host.redraw();
  }

  private symbols(message: Extract<StylesResponse, { type: 'symbols' }>): void {
    const dirty = new Set<string>();
    const renderer = this.host.renderer();
    for (const block of message.blocks) {
      this.blocks.set(block.id, block);
      renderer?.setSymbol(block.id, block.geometry, block.style);
      // `setSymbol` drops the instances it had: they are put again.
      dirty.add(block.id);
    }
    for (const handle of message.removed) {
      const block = this.blockOf.get(handle);
      if (block === undefined) continue;
      this.byBlock.get(block)?.delete(handle);
      this.blockOf.delete(handle);
      dirty.add(block);
    }
    for (const instance of message.put) {
      const old = this.blockOf.get(instance.handle);
      if (old !== undefined && old !== instance.block) {
        this.byBlock.get(old)?.delete(instance.handle);
        dirty.add(old);
      }
      let list = this.byBlock.get(instance.block);
      if (list === undefined) this.byBlock.set(instance.block, (list = new Map()));
      list.set(instance.handle, instance);
      this.blockOf.set(instance.handle, instance.block);
      dirty.add(instance.block);
    }
    this.upload(dirty);
  }

  /** Puts each block's instances on the GPU, in one upload a block. */
  private upload(ids: Iterable<string>): void {
    const renderer = this.host.renderer();
    if (renderer === undefined) return;
    // The worker names handles in upper case; the selection's are compared the same way.
    const selected = new Set([...this.host.selected()].map((handle) => handle.toUpperCase()));
    for (const id of ids) {
      if (!this.blocks.has(id)) continue;
      const list = [...(this.byBlock.get(id)?.values() ?? [])].map((data) => toInstance(data, selected));
      renderer.setSymbolInstances(id, packSymbolInstances(list));
    }
    this.host.redraw();
  }

  /** The selection changed: the symbols that gain or lose the selection colour are put again. */
  selectionChanged(): void {
    const now = new Set([...this.host.selected()].map((handle) => handle.toUpperCase()));
    const dirty = new Set<string>();
    for (const handle of [...now, ...this.lastSelected]) {
      if (now.has(handle) === this.lastSelected.has(handle)) continue;
      const block = this.blockOf.get(handle);
      if (block !== undefined) dirty.add(block);
    }
    this.lastSelected = now;
    if (dirty.size > 0) this.upload(dirty);
  }

  // The Navigate size toggle (D30).

  /** The next of the four states, remembered; the key of its name for the command line. */
  cycleSize(): string {
    const next = nextSizeMode(this.sizeMode());
    this.sizeMode.set(next);
    saveSizeMode(next);
    this.applySizing();
    return sizeModeKey(next);
  }

  // The drawing's scale (D29).

  /** Sets the drawing's own unit (line tools PRD D23): an edit of the header, with the lease, undoable. */
  setDrawingUnit(insUnits: number): void {
    if (!Number.isInteger(insUnits) || insUnits === this.insUnits() || !this.host.mayEdit()) return;
    this.host.send({ type: 'drawingUnit', name: this.host.translate('app.drawingUnit'), insUnits });
  }

  setScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0 || scale === this.scale() || !this.host.mayEdit()) return;
    this.host.send({ type: 'drawingScale', name: this.host.translate('app.drawingScale'), scale });
  }

  // The linetype list (D21, M6): `ownLinetypes`, `linetypeNames`.

  /** What a change that sets linetypes needs the drawing to gain, to go with it in the same command. */
  usesOf(change: { readonly kind: string }): StyleUses | undefined {
    if (change.kind === 'symbol') {
      const op = (change as Extract<Modification, { kind: 'symbol' }>).op;
      const uses = op.op === 'insert' || op.op === 'toSymbol' ? this.library.usesOf([op.item]) : undefined;
      return hasUses(uses) ? uses : undefined;
    }
    const needed = neededLinetypes(change, this.choices());
    // D34: a style drawing's pattern chosen in the Plane tab travels with the change; the worker draws it into the hatch.
    const library = [...new Set([...needed.library, ...valuesOf(change, 'pattern').filter((key) => this.libraryPatterns().some(({ value }) => value === key))])];
    if (needed.builtIn.length === 0 && library.length === 0) return undefined;
    return this.library.usesOf(library, needed.builtIn);
  }

  // Insert symbol and the Point tab's Symbol (D27, D28).

  /** The symbol Insert symbol places, for the command session's host. */
  choice(): SymbolChoice | null {
    const entry = this.chosen();
    return entry === null ? null : this.library.symbolChoice(entry, this.host.printScale());
  }

  /** Opens the picker: the library is read again first, so a style drawing saved a moment ago is there. */
  private pick(purpose: PickerPurpose): void {
    this.pickerPurpose.set(purpose);
    this.pickerOpen.set(true);
    void this.library.refresh();
  }

  /** The user chose in the picker: an item, or null for the drawing's own point symbol (`$PDMODE`). */
  choose(entry: LibraryEntry | null): void {
    this.pickerOpen.set(false);
    if (this.pickerPurpose() === 'update') {
      if (entry !== null) this.updates.choose(this.pickUpdate, entry.id);
      return;
    }
    if (this.pickerPurpose() === 'insert') {
      if (entry === null) return;
      this.chosen.set(entry);
      this.library.remember(entry.key);
      const then = this.pickThen;
      this.pickThen = null;
      then?.();
      return;
    }
    const name = this.host.translate('app.pointSymbol');
    if (entry === null) {
      this.host.modify(name, this.pickEntities, { kind: 'symbol', op: { op: 'toPoint' } });
      return;
    }
    this.library.remember(entry.key);
    const choice = this.library.symbolChoice(entry, this.host.printScale());
    this.host.modify(name, this.pickEntities, { kind: 'symbol', op: { op: 'toSymbol', item: entry.id, rotation: 0, scale: this.library.insertScaleOf(choice, 1) } });
  }

  /** The picker was closed without a choice. */
  dismissPicker(): void {
    this.pickerOpen.set(false);
    this.pickThen = null;
  }

  /** The Point tab's Symbol: the picker for the selected points. */
  chooseForPoints(entities: readonly SelectedEntity[]): void {
    this.pickEntities = entities;
    this.pick('points');
  }

  /** The picker for a row of the update dialog: a symbol the libraries no longer have (library update PRD D20). */
  chooseForUpdate(row: string): void {
    this.pickUpdate = row;
    this.pick('update');
  }

  /**
   * The page commands of this work, by id: Insert symbol opens the picker and starts once a symbol is chosen (D27),
   * the size toggle cycles (D30), Update from library asks (D25). False for any other command.
   */
  run(id: string, start: () => void): boolean {
    switch (id) {
      case 'insertSymbol':
        this.pickThen = start;
        this.pick('insert');
        return true;
      case 'cycleSize':
        this.host.say(this.cycleSize());
        return true;
      case 'updateFromLibrary':
        void this.updates.ask();
        return true;
      default:
        return false;
    }
  }
}
