import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { PartPreview } from '@mintplayer/mercator-pcb';
import type { PlaceAnswer, PlaceChoice } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { BASICS_SOURCE, basicGroupName, basicGroups, basicName, basicTiles, MOUNTINGS, storedMounting, storeMounting, type BasicPart, type BasicTile, type Mounting } from '../../pcb/basics';
import { PartPreviewComponent } from '../../pcb/part-preview.component';
import { builtInRow, componentVariants, type ComponentVariant, type PartRow } from '../../pcb/parts-library';
import { PcbPartsLibraryService, type ShippedComponent } from '../../pcb/pcb-parts-library.service';
import { failureText } from '../../pcb/pcb-parts';
import { placeChoice, PlaceRefused } from '../../pcb/place-component';
import type { PcbBoardState, PcbDesignParts, PcbWaitingPart } from '../annotate/annotation.protocol';
import { itemDetail, itemKey, itemName, nearParts, shippedParts, type PartItem } from './parts-search';

/** What the Parts window asks of the drawing's viewer. */
export interface PartsHost {
  /** PLACE runs and waits for a part: the window's search takes the keyboard. */
  readonly placingPart: () => boolean;
  /** The board is open, where a part is its footprint (PCB PRD D26); on a sheet it is its symbols. */
  readonly partsOnBoard: () => boolean;
  /** The board's state: its tray is what the window lists first there. */
  readonly pcbBoard: () => PcbBoardState | null;
  /** The components the design has, and the parts on the board that wait for their symbols. */
  designParts(): Promise<PcbDesignParts>;
  /** One of the design's own components, as PLACE takes it; null when the design has it no more. */
  designChoice(component: number): Promise<PlaceChoice | null>;
  /** The chosen part follows the pointer, in PLACE. */
  placePart(answer: PlaceAnswer): void;
  /** PLACEBOARD with a part of the tray. */
  placeFromTray(part: number): void;
  /** A part is being dragged to the drawing, or no more (null): the drop places it once. One that waits on the board's tray goes on the board. */
  partDragged(read: (() => Promise<PlaceAnswer | null>) | null): void;
  /** PLACE is given up, when it waits for a part. */
  cancelPart(): void;
}

/** How long the window waits after an edit before it reads the design's parts again: a run of edits is one read. */
const REFRESH_MS = 300;
/** How long after the last key the shipped parts are searched: the first search reads and sorts some 25,000. */
const SEARCH_MS = 200;
/** How many frames a window that just opened gets to show its search. */
const FOCUS_FRAMES = 20;
/** A search shows this many of each kind: past that, another word finds it sooner than scrolling. */
const MOST_NEAR = 12;
const MOST_SHIPPED = 40;
/** The user's own parts shown without a search. */
const MOST_MINE = 50;

/** A shipped part opened in the list: its pictures, and the footprints to choose from. */
interface OpenedPart {
  readonly key: string;
  readonly variants: readonly ComponentVariant[];
  readonly chosen: ComponentVariant | null;
  readonly symbol: PartPreview | null;
  readonly footprint: PartPreview | null;
}

/**
 * The Parts window (docs/mercator_command_ui_PRD.md D44, D54): what can be placed, beside the schematic and the board. A click takes a part, and
 * each click in the drawing places one, until Escape; or it is dragged there.
 * - On top, what waits: on a sheet the parts placed on the board first, on the board the parts of the schematic.
 * - **Basics**, as pictures; the parts **in this design**; the user's own.
 * - One search over all of them and everything Mercator ships.
 *
 * A shipped part is copied into the user's library as it is placed, so a design never depends on the packs. A shipped component often has several
 * footprints: the click takes its first, and its arrow offers the others with their pictures.
 */
@Component({
  selector: 'app-pcb-parts-panel',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsRadioComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    NgTemplateOutlet,
    PartPreviewComponent,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-parts-panel.component.html',
  styleUrl: './pcb-parts-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: R turns the part that follows the pointer, Ctrl+Z takes the last one back.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class PcbPartsPanelComponent {
  readonly viewer = input.required<PartsHost>();
  /** The design's edits so far: each change may place or remove a part. */
  readonly edits = input(0);

  private readonly library = inject(PcbPartsLibraryService);
  private readonly spark = inject(SparkService);
  private readonly lang = inject(SparkLanguageService);
  private readonly searchField = viewChild<ElementRef<HTMLInputElement>>('searchField');
  private readonly footprints = viewChild<ElementRef<HTMLElement>>('footprints');

  protected readonly colors = Color;
  protected readonly mountings = MOUNTINGS;
  protected readonly groupName = basicGroupName;
  protected readonly basicName = basicName;
  protected readonly keyOf = itemKey;
  protected readonly detailOf = itemDetail;

  protected readonly mounting = signal<Mounting>(storedMounting());
  private readonly basics = signal<readonly BasicPart[] | 'loading' | 'failed'>('loading');
  protected readonly basicsState = computed(() => (typeof this.basics() === 'string' ? (this.basics() as string) : 'ready'));
  private readonly tiles = computed((): readonly BasicTile[] => {
    const basics = this.basics();
    return typeof basics === 'string' ? [] : basicTiles(basics, this.mounting());
  });
  protected readonly groups = computed(() => basicGroups(this.tiles()));
  /** The Basics' symbols as pictures, by `library:name`. */
  protected readonly pictures = signal<ReadonlyMap<string, PartPreview>>(new Map());

  protected readonly design = signal<PcbDesignParts>({ components: [], waiting: [] });
  private readonly mine = signal<readonly PartRow[]>([]);
  private readonly myComponents = computed(() =>
    this.mine()
      .filter((row) => row.kind === 'component')
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  );
  protected readonly mineShown = computed(() => this.myComponents().slice(0, MOST_MINE).map((row): PartItem => ({ kind: 'mine', row })));
  protected readonly mineMore = computed(() => Math.max(0, this.myComponents().length - MOST_MINE));

  /** What waits: on the board the tray, on a sheet the parts whose symbols are not there yet. */
  protected readonly waiting = computed((): readonly { readonly part: number; readonly designator: string; readonly name: string }[] =>
    this.viewer().partsOnBoard()
      ? (this.viewer().pcbBoard()?.unplaced ?? []).map(({ part, designator, component }) => ({ part, designator, name: component }))
      : this.design().waiting,
  );

  protected readonly query = signal('');
  protected readonly searching = computed(() => this.query().trim() !== '');
  private readonly near = computed(() => nearParts(this.tiles(), this.design().components, this.myComponents(), (key) => this.lang.texts(key), this.lang.language()));
  protected readonly nearFound = computed(() => (this.searching() ? this.near().search(this.query(), MOST_NEAR).map(({ item }) => item) : []));
  protected readonly shipped = signal<'none' | 'loading' | 'ready' | 'failed'>('none');
  protected readonly shippedFound = signal<readonly PartItem[]>([]);
  protected readonly opened = signal<OpenedPart | null>(null);

  /** The item being read or copied, by its key; a click meanwhile does nothing. */
  protected readonly reading = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private shippedLoad: ReturnType<PcbPartsPanelComponent['readShipped']> | null = null;

  constructor() {
    void this.loadBasics();
    void this.loadMine();
    effect(() => {
      this.edits();
      untracked(() => {
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => void this.loadDesign(), REFRESH_MS);
      });
    });
    // PLACE asks for a part: the next thing the user does is look for one.
    effect(() => {
      const field = this.searchField();
      if (this.viewer().placingPart() && field !== undefined) untracked(() => this.focusField(field.nativeElement, FOCUS_FRAMES));
    });
    // What opens under the last row in view would open out of sight.
    effect(() => this.footprints()?.nativeElement.scrollIntoView({ block: 'nearest' }));
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.refreshTimer);
      clearTimeout(this.searchTimer);
      this.viewer().partDragged(null);
    });
  }

  /** The dock moves the window it just opened to its place some frames later, and an element that moves loses the focus: give it back, unless
   *  something else took it meanwhile. */
  private focusField(field: HTMLElement, frames: number): void {
    field.focus();
    if (frames === 0) return;
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (this.viewer().placingPart() && (focused === field || focused === document.body)) this.focusField(field, frames - 1);
    });
  }

  // ─── Reading ─────────────────────────────────────────────────────────────────

  protected async loadBasics(): Promise<void> {
    this.basics.set('loading');
    try {
      const [data, { symbolPicture }] = await Promise.all([this.library.basics(), import('@mintplayer/mercator-pcb')]);
      this.pictures.set(new Map(data.symbols.map(({ library, part }) => [`${library}:${part.name}`, symbolPicture(part)] as const)));
      this.basics.set(data.parts);
    } catch {
      this.basics.set('failed');
    }
  }

  private async loadMine(): Promise<void> {
    this.mine.set((await this.library.myParts()).rows);
  }

  private async loadDesign(): Promise<void> {
    try {
      this.design.set(await this.viewer().designParts());
    } catch {
      // A drawing closed or opened again meanwhile: the next edit asks again.
    }
  }

  private async readShipped() {
    const { entries } = await this.library.index();
    return shippedParts(entries.filter((entry) => entry.kind === 'component').map(builtInRow));
  }

  // ─── The search ──────────────────────────────────────────────────────────────

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected setQuery(text: string): void {
    this.query.set(text);
    this.opened.set(null);
    clearTimeout(this.searchTimer);
    if (text.trim().length < 2) {
      this.shippedFound.set([]);
      return;
    }
    this.searchTimer = setTimeout(() => void this.searchShipped(), SEARCH_MS);
  }

  protected async searchShipped(): Promise<void> {
    if (this.shipped() !== 'ready') this.shipped.set('loading');
    try {
      this.shippedLoad ??= this.readShipped();
      const search = await this.shippedLoad;
      this.shipped.set('ready');
      const question = this.query();
      this.shippedFound.set(question.trim().length < 2 ? [] : search.search(question, MOST_SHIPPED).map(({ item }) => item));
    } catch {
      this.shippedLoad = null;
      this.shipped.set('failed');
    }
  }

  /** Enter in the search takes the first part found; Escape empties it, then gives PLACE up. */
  protected searchKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      const first = this.nearFound()[0] ?? this.shippedFound()[0];
      if (first !== undefined) void this.choose(first);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (this.query() !== '') this.setQuery('');
      else this.viewer().cancelPart();
    }
  }

  protected setMounting(mounting: Mounting): void {
    this.mounting.set(mounting);
    storeMounting(mounting);
  }

  // ─── Taking a part ───────────────────────────────────────────────────────────

  protected nameOf(item: PartItem): string {
    return itemName(item, (key) => this.lang.t(key));
  }

  protected tileItem(tile: BasicTile): PartItem {
    return { kind: 'basic', tile };
  }

  protected pictureOf(item: PartItem): PartPreview | null {
    return item.kind === 'basic' ? (this.pictures().get(item.tile.symbol) ?? null) : null;
  }

  /** A waiting part: on the board its footprint is placed, on a sheet its symbols. */
  protected chooseWaiting(part: number): void {
    if (this.reading() !== null) return;
    if (this.viewer().partsOnBoard()) this.viewer().placeFromTray(part);
    else this.viewer().placePart({ waiting: part });
  }

  protected async choose(item: PartItem, variant?: number): Promise<void> {
    const answer = await this.read(item, variant);
    if (answer !== null) this.viewer().placePart(answer);
  }

  protected drag(event: DragEvent, item: PartItem): void {
    this.startDrag(event, this.nameOf(item), () => this.read(item));
  }

  protected dragWaiting(event: DragEvent, { part, designator }: PcbWaitingPart): void {
    this.startDrag(event, designator, async () => ({ waiting: part }));
  }

  private startDrag(event: DragEvent, name: string, read: () => Promise<PlaceAnswer | null>): void {
    if (this.reading() !== null || event.dataTransfer === null) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData('text/plain', name);
    event.dataTransfer.effectAllowed = 'copy';
    this.viewer().partDragged(read);
  }

  /** The drop comes before the end of the drag, so by now the drawing has taken what it was given. */
  protected dragged(): void {
    this.viewer().partDragged(null);
  }

  /** What PLACE takes of an item: a shipped part is made the user's own first. Null when it could not be, which the window says. */
  private async read(item: PartItem, variant?: number): Promise<PlaceAnswer | null> {
    if (this.reading() !== null) return null;
    this.reading.set(itemKey(item));
    this.failed.set(null);
    this.notice.set(null);
    try {
      switch (item.kind) {
        case 'design': {
          const choice = await this.viewer().designChoice(item.part.component);
          if (choice === null) this.failed.set(this.lang.t('app.pcbPartsGone'));
          return choice;
        }
        case 'mine':
          return await this.ownChoice(item.row.id!);
        case 'basic': {
          const { library, hash, component } = item.tile.choice;
          return await this.ownChoice(await this.owned({ source: BASICS_SOURCE, library, version: hash, component }));
        }
        case 'shipped': {
          const shipped = await this.library.shipped(item.row, variant);
          // A component that says nothing of its footprint: the user chooses one, or places its symbol alone.
          if (variant === undefined && shipped.component.footprints.length === 0) this.notice.set(this.lang.t('app.pcbPartsNoFootprint'));
          return await this.ownChoice(await this.owned(shipped));
        }
      }
    } catch (error) {
      this.failed.set(error instanceof PlaceRefused ? this.lang.t(`app.${error.code}`) : failureText(error, this.lang));
      return null;
    } finally {
      this.reading.set(null);
    }
  }

  private async ownChoice(id: string): Promise<PlaceChoice> {
    return placeChoice(await this.spark.get('pcbcomponent', id));
  }

  /** The user's copy of a shipped component, made when there is none. */
  private async owned(shipped: ShippedComponent): Promise<string> {
    const outcome = await this.library.ownComponent(shipped, this.mine());
    if (outcome.made) {
      if (outcome.notice !== undefined) this.notice.set(outcome.notice);
      // The next one of these is found among the user's parts.
      await this.loadMine();
    }
    return outcome.id;
  }

  // ─── A shipped part's footprints ─────────────────────────────────────────────

  /** The arrow of a shipped part: its pictures and footprints under it, or away again. */
  protected async toggle(item: PartItem): Promise<void> {
    if (item.kind !== 'shipped' || this.reading() !== null) return;
    const key = itemKey(item);
    if (this.opened()?.key === key) {
      this.opened.set(null);
      return;
    }
    this.reading.set(key);
    this.failed.set(null);
    try {
      const { component } = await this.library.builtIn(item.row);
      const variants = component === undefined ? [] : component.footprints.length > 0 ? componentVariants(component) : await this.library.fittingVariants(item.row);
      await this.show(key, item.row, variants, variants[0] ?? null);
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.reading.set(null);
    }
  }

  protected async chooseVariant(item: PartItem, chosen: ComponentVariant): Promise<void> {
    const opened = this.opened();
    if (item.kind !== 'shipped' || opened === null || opened.key !== itemKey(item)) return;
    await this.show(opened.key, item.row, opened.variants, chosen);
  }

  private async show(key: string, row: PartRow, variants: readonly ComponentVariant[], chosen: ComponentVariant | null): Promise<void> {
    const [{ symbol, footprint }, { footprintPreview, symbolPreview }] = await Promise.all([
      this.library.shipped(row, chosen?.index ?? 0).then((shipped) => this.library.drawingsOf(shipped)),
      import('@mintplayer/mercator-pcb'),
    ]);
    this.opened.set({ key, variants, chosen, symbol: symbol === null ? null : symbolPreview(symbol), footprint: footprint === null ? null : footprintPreview(footprint) });
  }
}
