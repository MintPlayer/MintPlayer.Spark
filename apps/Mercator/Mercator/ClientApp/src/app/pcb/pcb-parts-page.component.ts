import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import type { PartPreview } from '@mintplayer/mercator-pcb';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAccordionComponent, BsAccordionTabComponent, BsAccordionTabHeaderDirective } from '@mintplayer/ng-bootstrap/accordion';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsListGroupComponent, BsListGroupItemComponent } from '@mintplayer/ng-bootstrap/list-group';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import type { QueryResultItem } from '@mintplayer/ng-spark/models';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { fillText } from '../fill-text';
import { drawingIdOf, rowValue } from '../library/library-nodes';
import { PartPreviewComponent } from './part-preview.component';
import { byKind, packageOf, packageRows, variantFor, type PackageRow } from './parts-catalogue';
import {
  builtInRow,
  componentVariants,
  copiesOf,
  filterParts,
  groupParts,
  MINE,
  newerCopies,
  originStatus,
  ownRow,
  packVersions,
  searchWords,
  sourceOfUpstream,
  splitRef,
  upstreamOf,
  type ComponentVariant,
  type OriginStatus,
  type PartGroup,
  type PartKind,
  type PartRow,
  type SourceFilter,
} from './parts-library';
import { PcbPartsLibraryService } from './pcb-parts-library.service';
import { failureText, partId, readFootprint, readSymbol } from './pcb-parts';
import { newComponentUrl } from './wizard-choices';

/** A group shows this many rows at first, and as many more on each "Show more": a library may have a thousand parts. */
const PAGE = 100;
/** `QueryReadPath.MaxTake`: the components come in pages of it (a user may have 2,000, D24). */
const TAKE = 1000;
/** A search that leaves this few groups opens them. */
const OPEN_FEW = 3;

/** The translation of each variant the index names (`packagename.pg`); another variant shows as "Other" with its own name. */
const VARIANT_KEYS: Readonly<Record<string, string>> = {
  nominal: 'app.pcbPartsVariantNominal',
  'hand-solder': 'app.pcbPartsVariantHandSolder',
  reflow: 'app.pcbPartsVariantReflow',
  'density-a': 'app.pcbPartsVariantDensityA',
  'density-b': 'app.pcbPartsVariantDensityB',
  'density-c': 'app.pcbPartsVariantDensityC',
  'thermal-vias': 'app.pcbPartsVariantThermalVias',
};
/** The translation of each land kind of a chip. */
const KIND_KEYS: Readonly<Record<string, string>> = {
  resistor: 'app.pcbPartsKindResistor',
  capacitor: 'app.pcbPartsKindCapacitor',
  inductor: 'app.pcbPartsKindInductor',
  diode: 'app.pcbPartsKindDiode',
  led: 'app.pcbPartsKindLed',
  fuse: 'app.pcbPartsKindFuse',
};

/** What the details show of the selected part, once its part has been read. */
interface Details {
  readonly row: PartRow;
  readonly licence: string | null;
  readonly version: string | null;
  readonly home: string | null;
  readonly datasheet: string | null;
  readonly previews: readonly { readonly label: string; readonly preview: PartPreview; readonly footprint?: boolean }[];
  /** A built-in component's footprint choices (D14): the land patterns to pick one of, which is the one the copy brings. */
  readonly variants: readonly ComponentVariant[];
}

/**
 * "Parts library" (docs/mercator_pcb_PRD.md §5.4 L8, D8): the built-in parts from KiCad and LibrePCB beside the user's own, for each
 * kind a tab.
 * - **The built-in parts** are the packs' index, read once in the browser. A search looks for every word in a part's name,
 *   description, keywords and library. The parts are grouped by library, each group closed with its count, and an open group shows
 *   a hundred rows at a time.
 * - **A built-in part** shows its licence and where it comes from, and is copied into the user's parts. A component copies its
 *   symbols and footprints too, reusing the copies the user has.
 * - **One of the user's parts** opens. A symbol's or footprint's library can be changed here, as no other page shows it.
 * - **"Import parts…"** reads KiCad's and EAGLE's own library files, and EasyEDA's symbol and footprint files, into the user's parts.
 */
@Component({
  selector: 'app-pcb-parts-page',
  imports: [
    BsAccordionComponent,
    BsAccordionTabComponent,
    BsAccordionTabHeaderDirective,
    BsAlertComponent,
    BsBadgeComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsListGroupComponent,
    BsListGroupItemComponent,
    BsSelectComponent,
    BsSelectOption,
    BsTabControlComponent,
    BsTabPageComponent,
    BsTabPageHeaderDirective,
    FormsModule,
    PartPreviewComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-parts-page.component.html',
  styleUrl: './pcb-parts-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class PcbPartsPageComponent {
  protected readonly colors = Color;
  private readonly library = inject(PcbPartsLibraryService);
  private readonly spark = inject(SparkService);
  private readonly http = inject(HttpClient);
  private readonly lang = inject(SparkLanguageService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly tabs: readonly { kind: PartKind; label: string }[] = [
    { kind: 'component', label: 'app.pcbPartsComponents' },
    { kind: 'symbol', label: 'app.pcbPartsSymbols' },
    { kind: 'footprint', label: 'app.pcbPartsFootprints' },
  ];
  protected readonly sources: readonly { value: SourceFilter; label: string }[] = [
    // "all" is the unified catalogue (D30): its footprints are merged by package; the other views show their raw rows.
    { value: 'all', label: 'app.pcbPartsSourceUnified' },
    { value: 'mine', label: 'app.pcbPartsSourceMine' },
    { value: 'kicad', label: 'app.pcbPartsSourceKicad' },
    { value: 'librepcb', label: 'app.pcbPartsSourceLibrepcb' },
  ];

  protected readonly tab = signal<string | null>('component');
  protected readonly kind = computed<PartKind>(() => (this.tab() as PartKind | null) ?? 'component');
  protected readonly source = signal<SourceFilter>('all');
  protected readonly query = signal('');

  /** The built-in parts: loading, read, or not readable (the user's own still show). */
  protected readonly packs = signal<'loading' | 'ready' | 'failed'>('loading');
  private readonly builtIn = signal<readonly PartRow[]>([]);
  private readonly mine = signal<readonly PartRow[]>([]);
  private readonly copies = computed(() => copiesOf(this.mine()));

  private readonly words = computed(() => searchWords(this.query()));
  private readonly rows = computed(() => [...this.mine(), ...this.builtIn()]);
  private readonly filtered = computed(() => filterParts(this.rows(), this.kind(), this.source(), this.words()));
  /** Each built-in part's version in the packs, which the copies are compared with (#903, D28). */
  private readonly versions = computed(() => packVersions(this.builtIn()));
  /** The sources whose packs have a newer version of copies the user holds, with how many: "LibrePCB has a newer version of 3 of your parts". */
  protected readonly newer = computed(() => {
    const counts = new Map<string, number>();
    for (const row of newerCopies(this.mine(), this.versions())) {
      const source = sourceOfUpstream(row.upstream) ?? '';
      counts.set(source, (counts.get(source) ?? 0) + 1);
    }
    return [...counts].map(([source, count]) => ({ source, count }));
  });
  /** Names a package key ("0805 (2012 metric)"); the PCB library's, which loads with the packs. */
  private readonly labelOf = signal<(key: string) => string>((key) => key);
  /** The unified catalogue's footprints (D30): one row per package, over the same index entries; null in any other view. */
  protected readonly catalogue = computed<{ packages: PackageRow[]; rest: PartRow[] } | null>(() =>
    this.kind() === 'footprint' && this.source() === 'all' ? packageRows(this.filtered(), this.labelOf()) : null,
  );
  protected readonly groups = computed(() => groupParts(this.catalogue()?.rest ?? this.filtered()));
  protected readonly counts = computed(() => {
    const words = this.words();
    const all = this.rows();
    const labelOf = this.labelOf();
    return Object.fromEntries(
      this.tabs.map((tab) => {
        const rows = filterParts(all, tab.kind, this.source(), words);
        if (tab.kind !== 'footprint' || this.source() !== 'all') return [tab.kind, rows.length];
        const merged = packageRows(rows, labelOf);
        return [tab.kind, merged.packages.length + merged.rest.length];
      }),
    ) as Record<PartKind, number>;
  });
  /** The packages' list shows this many rows, and as many more on each "Show more". */
  protected readonly packagesShown = signal(PAGE);
  protected readonly packageList = computed(() => (this.catalogue()?.packages ?? []).slice(0, this.packagesShown()));
  protected readonly packagesMore = computed(() => Math.max(0, (this.catalogue()?.packages.length ?? 0) - this.packagesShown()));
  /** The selected footprint's package row, when the unified catalogue merges it. */
  protected readonly selectedPackage = computed(() => {
    const row = this.selected();
    const catalogue = this.catalogue();
    return row === null || catalogue === null ? null : packageOf(catalogue.packages, row);
  });
  protected readonly kindGroups = computed(() => {
    const row = this.selectedPackage();
    return row === null ? [] : byKind(row);
  });
  /** The selected component's variant, the one a copy brings (D14): its first footprint choice until another is picked. */
  protected readonly variant = signal(0);

  /** The groups the user opened or closed; the others are open only when a search leaves a few. */
  private readonly opened = signal<ReadonlyMap<string, boolean>>(new Map());
  private readonly shown = signal<ReadonlyMap<string, number>>(new Map());
  private readonly openFew = computed(() => this.words().length > 0 && this.groups().length <= OPEN_FEW);

  protected readonly selected = signal<PartRow | null>(null);
  protected readonly details = signal<Details | null>(null);
  protected readonly working = signal(false);
  protected readonly failed = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly skipped = signal<readonly string[]>([]);
  /** The library being typed for the selected part of the user's. */
  protected readonly libraryText = signal<string | null>(null);

  constructor() {
    void this.loadPacks();
    void this.loadMine();
  }

  // A new tab, filter or search starts with nothing selected.

  protected setTab(tab: string | null): void {
    if (tab === this.tab()) return;
    this.tab.set(tab);
    void this.select(null);
  }

  protected setSource(source: SourceFilter): void {
    this.source.set(source);
    void this.select(null);
  }

  protected setQuery(query: string): void {
    this.query.set(query);
    this.packagesShown.set(PAGE);
    void this.select(null);
  }

  // ─── Loading ─────────────────────────────────────────────────────────────────

  protected async loadPacks(): Promise<void> {
    this.packs.set('loading');
    try {
      const [index, { packageLabel }] = await Promise.all([this.library.index(), import('@mintplayer/mercator-pcb')]);
      this.labelOf.set(packageLabel);
      this.builtIn.set(index.entries.map(builtInRow));
      this.packs.set('ready');
    } catch {
      this.packs.set('failed');
    }
  }

  /** The user's own symbols, footprints and components. A kind the user holds no right of answers 404, and has none. */
  private async loadMine(): Promise<void> {
    const drawings = async (kind: 'PcbSymbol' | 'PcbFootprint', part: PartKind): Promise<PartRow[]> => {
      const listed = await firstValueFrom(
        this.http.get<{ drawings: { key: string; name: string; library: string | null; upstream: string | null; upstreamVersion?: string | null }[] }>(
          `/api/mercator/drawings?kind=${kind}`,
        ),
      ).catch(() => ({ drawings: [] }));
      return listed.drawings.map((drawing) =>
        ownRow(part, { id: drawing.key, name: drawing.name, library: drawing.library, upstream: drawing.upstream, upstreamVersion: drawing.upstreamVersion }),
      );
    };
    const components = async (): Promise<PartRow[]> => {
      const items: QueryResultItem[] = [];
      let versions: ReadonlyMap<string, string>;
      try {
        // Beside the query, which sends only the columns it draws: a version is a hash, and no column.
        versions = await this.library.componentVersions();
        for (let skip = 0; ; skip += TAKE) {
          const page = await this.spark.executeQuery('my-components', { skip, take: TAKE });
          items.push(...(page.items ?? []));
          if ((page.items?.length ?? 0) < TAKE) break;
        }
      } catch {
        return [];
      }
      const text = (item: QueryResultItem, key: string) => (rowValue(item, key) as string | null | undefined) ?? null;
      this.hrefs.set(new Map(items.flatMap((item) => (item.href ? [[item.id, item.href] as const] : []))));
      return items.map((item) =>
        ownRow('component', {
          id: item.id,
          name: text(item, 'Name') ?? '',
          library: text(item, 'Library'),
          upstream: text(item, 'Upstream'),
          upstreamVersion: versions.get(item.id) ?? null,
          description: text(item, 'Description'),
        }),
      );
    };
    const [symbols, footprints, mine] = await Promise.all([drawings('PcbSymbol', 'symbol'), drawings('PcbFootprint', 'footprint'), components()]);
    this.mine.set([...symbols, ...footprints, ...mine]);
  }

  /** Each of the user's components' page, as its row of the query names it. */
  private readonly hrefs = signal<ReadonlyMap<string, string>>(new Map());

  // ─── Groups ──────────────────────────────────────────────────────────────────

  protected isOpen(group: PartGroup): boolean {
    return this.opened().get(group.key) ?? this.openFew();
  }

  protected setOpen(group: PartGroup, open: boolean): void {
    if (open === this.isOpen(group)) return;
    this.opened.update((map) => new Map(map).set(group.key, open));
  }

  protected rowsOf(group: PartGroup): readonly PartRow[] {
    return group.rows.slice(0, this.shown().get(group.key) ?? PAGE);
  }

  protected moreOf(group: PartGroup): number {
    return Math.max(0, group.rows.length - (this.shown().get(group.key) ?? PAGE));
  }

  protected showMore(group: PartGroup): void {
    this.shown.update((map) => new Map(map).set(group.key, (map.get(group.key) ?? PAGE) + PAGE));
  }

  /** A group's heading: the library, or "No library" for the user's parts that have none. */
  protected libraryLabel(group: PartGroup): string {
    return group.library === '' ? this.lang.t('app.pcbPartsNoLibrary') : group.library;
  }

  protected sourceLabel(source: string): string {
    return this.lang.t(source === MINE ? 'app.pcbPartsSourceMine' : source === 'kicad' ? 'app.pcbPartsSourceKicad' : 'app.pcbPartsSourceLibrepcb');
  }

  /** A built-in row's copy of the user's, or one of the user's that copies a built-in part. */
  protected copied(row: PartRow): boolean {
    if (row.source === MINE) return row.upstream !== null;
    const copies = this.copies();
    const id = upstreamOf(row.source, row.library, row.name);
    return (row.kind === 'symbol' ? copies.symbols : row.kind === 'footprint' ? copies.footprints : copies.components).has(id);
  }

  /** How a copy stands against its origin in the packs (#903, D28). */
  protected origin(row: PartRow): OriginStatus {
    return originStatus(row, this.versions());
  }

  protected newerLabel(entry: { source: string; count: number }): string {
    return fillText(this.lang.t('app.pcbPartsNewer'), this.sourceLabel(entry.source), entry.count);
  }

  /**
   * "Update from the pack": the selected copy takes the pack's newer part, keeping its name and id. Only when the user asks; the
   * parts are read again afterwards, and the copy stays selected.
   */
  protected async update(): Promise<void> {
    const row = this.selected();
    if (row === null || row.source !== MINE || this.working()) return;
    this.working.set(true);
    this.failed.set(null);
    this.notice.set(null);
    try {
      await this.library.update(row);
      await this.loadMine();
      this.notice.set(fillText(this.lang.t('app.pcbPartsUpdated'), row.name));
      await this.select(this.mine().find((part) => part.kind === row.kind && part.id === row.id) ?? null);
    } catch (error) {
      this.failed.set(fillText(this.lang.t('app.pcbPartsUpdateFailed'), failureText(error, this.lang)));
    } finally {
      this.working.set(false);
    }
  }

  protected trackRow(row: PartRow): string {
    return `${row.source}/${row.library}:${row.name}#${row.id ?? ''}`;
  }

  // ─── The selected part ───────────────────────────────────────────────────────

  private selectSerial = 0;

  protected async select(row: PartRow | null): Promise<void> {
    const serial = ++this.selectSerial;
    this.selected.set(row);
    this.details.set(null);
    this.libraryText.set(null);
    this.variant.set(0);
    this.failed.set(null);
    if (row === null) return;
    try {
      const details = row.source === MINE ? await this.ownDetails(row) : await this.builtInDetails(row);
      if (serial !== this.selectSerial) return;
      // Footprints offered by name only (none fits the pin count) are not picked for the user: the copy brings none unless one is.
      if (details.variants[0]?.fits === false) this.variant.set(-1);
      this.details.set(details);
    } catch (error) {
      if (serial === this.selectSerial) this.failed.set(failureText(error, this.lang));
    }
  }

  private async builtInDetails(row: PartRow): Promise<Details> {
    const [{ symbolPreview, footprintPreview }, found] = await Promise.all([import('@mintplayer/mercator-pcb'), this.library.builtIn(row)]);
    const previews: { label: string; preview: PartPreview; footprint?: boolean }[] = [];
    let datasheet: string | null = null;
    if (found.symbol) previews.push({ label: row.name, preview: symbolPreview(found.symbol) });
    if (found.footprint) previews.push({ label: row.name, preview: footprintPreview(found.footprint), footprint: true });
    if (found.component) {
      datasheet = found.component.datasheet || null;
      // The first gate's symbol and the first package's footprint: a component has no picture of its own.
      const gate = found.component.gates[0];
      const choice = found.component.footprints[0];
      const parts = await Promise.all([
        gate ? this.library.builtIn({ ...row, kind: 'symbol', ...this.refOf(gate.symbol) }).catch(() => null) : null,
        choice ? this.library.builtIn({ ...row, kind: 'footprint', ...this.refOf(choice.footprint) }).catch(() => null) : null,
      ]);
      if (parts[0]?.symbol) previews.push({ label: gate!.symbol, preview: symbolPreview(parts[0].symbol) });
      if (parts[1]?.footprint) previews.push({ label: choice!.footprint, preview: footprintPreview(parts[1].footprint), footprint: true });
    }
    // A KiCad component that names no footprint offers those that fit it (D15, #901); the first that fits is shown, as a choice is.
    const variants = !found.component
      ? []
      : found.component.footprints.length > 0
        ? componentVariants(found.component)
        : await this.library.fittingVariants(row).catch(() => []);
    const offered = found.component?.footprints.length === 0 && variants[0]?.fits === true ? variants[0] : null;
    if (offered !== null) {
      const part = await this.library.builtIn({ ...row, kind: 'footprint', ...this.refOf(offered.footprint) }).catch(() => null);
      if (part?.footprint) previews.push({ label: offered.footprint, preview: footprintPreview(part.footprint), footprint: true });
    }
    return { row, licence: found.file.licence, version: found.file.version, home: found.file.url || null, datasheet, previews, variants };
  }

  /** Picks the land pattern a component's copy brings (D14), and shows it. */
  protected async pickVariant(index: number): Promise<void> {
    const row = this.selected();
    const details = this.details();
    const choice = details?.variants[index];
    if (row === null || details === null || choice === undefined) return;
    this.variant.set(index);
    const serial = this.selectSerial;
    const [{ footprintPreview }, part] = await Promise.all([
      import('@mintplayer/mercator-pcb'),
      this.library.builtIn({ ...row, kind: 'footprint', ...this.refOf(choice.footprint) }).catch(() => null),
    ]);
    if (serial !== this.selectSerial || part?.footprint === undefined) return;
    const previews = [...details.previews.filter((preview) => preview.footprint !== true), { label: choice.footprint, preview: footprintPreview(part.footprint), footprint: true }];
    this.details.set({ ...details, previews });
  }

  /** A merged row opens with its preferred land pattern (D31); another is one click away in the details. */
  protected selectPackage(row: PackageRow): void {
    void this.select(variantFor(row, null));
  }

  protected showMorePackages(): void {
    this.packagesShown.update((shown) => shown + PAGE);
  }

  /** A land pattern's kind and variant as the list shows them. */
  protected variantLabel(row: PartRow): string {
    const key = VARIANT_KEYS[row.variant];
    const variant = key === undefined ? row.variant : this.lang.t(key);
    return [this.sourceLabel(row.source), variant].filter((part) => part !== '').join(' · ');
  }

  protected kindLabel(landKind: string): string {
    const key = KIND_KEYS[landKind];
    return key === undefined ? '' : this.lang.t(key);
  }

  private refOf(ref: string): { library: string; name: string } {
    return splitRef(ref) ?? { library: '', name: ref };
  }

  private async ownDetails(row: PartRow): Promise<Details> {
    const details = { row, licence: null, version: null, home: null, datasheet: null };
    if (row.kind === 'component' || row.id === null) return { ...details, previews: [], variants: [] };
    const { symbolPreview, footprintPreview } = await import('@mintplayer/mercator-pcb');
    const preview = row.kind === 'symbol' ? symbolPreview(await readSymbol(partId(row.id), row.name)) : footprintPreview(await readFootprint(partId(row.id), row.name));
    return { ...details, previews: [{ label: row.name, preview }], variants: [] };
  }

  // ─── Actions ─────────────────────────────────────────────────────────────────

  /** Makes the selected built-in part the user's own, then opens the copy; the copy they have opens as it is. */
  protected async copy(): Promise<void> {
    const row = this.selected();
    if (row === null || row.source === MINE || this.working()) return;
    this.working.set(true);
    this.failed.set(null);
    this.notice.set(null);
    try {
      const outcome = await this.library.copy(row, this.copies(), this.variant());
      await this.loadMine();
      // A copy made without its library's 3D model says so (#876): it keeps its generated body.
      if (outcome.made) this.notice.set([fillText(this.lang.t('app.pcbPartsCopied'), row.name), outcome.notice].filter((text) => text).join(' '));
      // The copy is shown among the user's parts, selected.
      const own = this.mine().find((part) => part.kind === row.kind && part.id === outcome.id);
      if (own !== undefined) {
        this.source.set('mine');
        this.query.set(own.name);
        this.opened.update((map) => new Map(map).set(`${MINE}/${own.library}`, true));
        await this.select(own);
      }
    } catch (error) {
      this.failed.set(fillText(this.lang.t('app.pcbPartsCopyFailed'), failureText(error, this.lang)));
    } finally {
      this.working.set(false);
    }
  }

  /** Opens one of the user's parts: a symbol or footprint in the editor, a component on its page. */
  protected open(row: PartRow): void {
    if (row.id === null) return;
    const here = this.route.snapshot;
    if (row.kind === 'component') {
      const href = this.hrefs().get(row.id);
      if (href !== undefined) void this.router.navigateByUrl(newComponentUrl(this.router.parseUrl(href), here));
      return;
    }
    void this.router.navigate(['/d', drawingIdOf(row.id)], { queryParams: sparkLanguageParams(here.queryParams) });
  }

  protected editLibrary(row: PartRow): void {
    this.libraryText.set(row.library);
  }

  /** A symbol's or footprint's new library (`PUT /api/mercator/drawings/{key}/meta`); blank takes it out of every library. */
  protected async saveLibrary(row: PartRow): Promise<void> {
    const library = this.libraryText();
    if (library === null || row.id === null || this.working()) return;
    this.working.set(true);
    this.failed.set(null);
    try {
      await firstValueFrom(this.http.put(`/api/mercator/drawings/${encodeURIComponent(row.id)}/meta`, { library }));
      await this.loadMine();
      const moved = this.mine().find((part) => part.kind === row.kind && part.id === row.id) ?? null;
      this.libraryText.set(null);
      await this.select(moved);
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.working.set(false);
    }
  }

  /** "Import parts…": the files picked, read into the user's parts. */
  protected async importFiles(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0 || this.working()) return;
    this.working.set(true);
    this.failed.set(null);
    this.notice.set(null);
    this.skipped.set([]);
    try {
      const outcome = await this.library.importParts(files);
      this.skipped.set(outcome.skipped);
      this.notice.set(fillText(this.lang.t('app.pcbPartsImported'), outcome.made));
      await this.loadMine();
      // What was made is shown: its tab, the user's parts with no search, its libraries' groups open.
      if (outcome.kind !== null) {
        this.tab.set(outcome.kind);
        this.source.set('mine');
        this.query.set('');
        const opened = new Map(this.opened());
        for (const library of outcome.libraries) opened.set(`${MINE}/${library}`, true);
        this.opened.set(opened);
        await this.select(null);
      }
    } catch (error) {
      this.failed.set(fillText(this.lang.t('app.pcbPartsImportFailed'), failureText(error, this.lang)));
    } finally {
      this.working.set(false);
    }
  }

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
