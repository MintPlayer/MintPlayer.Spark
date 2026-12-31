import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { PackComponent, PackFile, PackFootprint, PackIndexEntry, PackLibrary, PackSymbol } from '@mintplayer/mercator-pcb';
import { dictToNestedPo, type QueryResultItem } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { fillText } from '../fill-text';
import { DrawingUploadService, type PartModel } from '../import/drawing-upload.service';
import { rowValue } from '../library/library-nodes';
import { BASICS_SOURCE, type BasicDrawing, type BasicsData } from './basics';
import { awaitModel } from './pcb-model-fetch';
import { packagesOf, rowTypeResolver, simulationValue } from './pcb-component-rows';
import { partId, partKey } from './pcb-parts';
import {
  componentValues,
  copiesOf,
  fileOf,
  MINE,
  overQuota,
  ownRow,
  splitRef,
  splitUpstream,
  upstreamOf,
  withFootprint,
  withVariant,
  type ComponentVariant,
  type MyCopies,
  type PartKind,
  type PartRow,
  type PartsNeeded,
  type PcbUsage,
} from './parts-library';

/** The pack index as the server serves it (`/packs/index.json.gz`): the files, and a line per part. */
export interface PackIndexData {
  readonly files: readonly PackFile[];
  readonly entries: readonly PackIndexEntry[];
}

/** What a copy did: the user's part it made, or the copy they had already. */
export interface CopyOutcome {
  /** The drawing key of a symbol or footprint, the id of a component. */
  readonly id: string;
  readonly made: boolean;
  /** A new component's page, as the server named it. */
  readonly href?: string;
  /** Set when the copy was made without a 3D model the library names, because the mirror could not get it: the page shows it (#876). */
  readonly notice?: string;
}

/** An imported KiCad symbol with `Sim.*` fields: its component, and the symbols of its file. */
interface SimulatedSymbol {
  readonly library: string;
  readonly component: PackComponent;
  readonly fields: readonly { readonly name: string; readonly value: string }[];
  readonly symbols: readonly PackSymbol[];
}

/** What an import of KiCad files made, and what it could not read. */
export interface ImportOutcome {
  readonly made: number;
  /** The tab that shows what was made: symbols when it made any, footprints otherwise; null when it made nothing. */
  readonly kind: 'symbol' | 'footprint' | null;
  /** The libraries of the parts of that kind, '' for none: the page opens their groups. */
  readonly libraries: readonly string[];
  readonly skipped: readonly string[];
}

/** The user's own parts, and each component's page, as its row of the query names it. */
export interface MyParts {
  readonly rows: readonly PartRow[];
  readonly hrefs: ReadonlyMap<string, string>;
}

/** A built-in component with the one footprint it is placed with, as the Parts window offers it (command UI PRD D44). */
export interface ShippedComponent {
  readonly source: string;
  readonly library: string;
  /** The pack's version of it (#903, D28); null when the index has none. */
  readonly version: string | null;
  readonly component: PackComponent;
}

/** A built-in symbol or footprint, found by its reference. */
interface FoundPart<T> {
  readonly part: T;
  readonly file: Pick<PackFile, 'source' | 'licence'>;
  readonly library: string;
  readonly upstream: string;
  /** The pack's version of it (its index hash), which a copy records (#903, D28); null when the index has none. */
  readonly version: string | null;
}

/**
 * Reads a gzipped JSON file of the packs. The server sends the bytes as they are (a `.gz` file, not a `Content-Encoding`), so
 * the browser decompresses them here.
 */
async function readPackJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok || response.body === null) throw new Error(`${url} answered ${response.status}.`);
  return (await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json()) as T;
}

/** How many components one page of the user's list has. */
const TAKE = 1000;

/** A pack file's address: each segment of its path escaped, as a LibrePCB library's name has spaces. */
const packUrl = (file: PackFile): string => `/packs/${file.path.split('/').map(encodeURIComponent).join('/')}`;

/**
 * The parts library (docs/mercator_pcb_PRD.md §5.4 L8, D8): the built-in packs, read once and kept for the session, and what makes a
 * built-in part the user's own.
 * - **A copy** makes the part's drawings in the browser, each with its part info (source, licence, the part it copies). A component
 *   copies its symbols and footprints too, and reuses those copied before. The server checks the component against its own index.
 * - **An import** reads KiCad's files (L3) into parts of the user's own.
 * - Both ask the quota first (D24), so one that does not fit is refused before it starts, never halfway; a failure halfway deletes
 *   the drawings it made.
 */
@Injectable({ providedIn: 'root' })
export class PcbPartsLibraryService {
  private readonly http = inject(HttpClient);
  private readonly spark = inject(SparkService);
  private readonly uploads = inject(DrawingUploadService);
  private readonly lang = inject(SparkLanguageService);

  private indexLoad: Promise<PackIndexData> | null = null;
  private readonly libraries = new Map<string, Promise<PackLibrary>>();

  /** The pack index, read on first use. A failed read is not kept: the next asks again. */
  index(): Promise<PackIndexData> {
    this.indexLoad ??= readPackJson<PackIndexData>('/packs/index.json.gz').catch((error: unknown) => {
      this.indexLoad = null;
      throw error;
    });
    return this.indexLoad;
  }

  /** A pack file's library, read on first use. */
  library(file: PackFile): Promise<PackLibrary> {
    let load = this.libraries.get(file.path);
    if (load === undefined) {
      load = readPackJson<PackLibrary>(packUrl(file)).catch((error: unknown) => {
        this.libraries.delete(file.path);
        throw error;
      });
      this.libraries.set(file.path, load);
    }
    return load;
  }

  private basicsLoad: Promise<BasicsData> | null = null;
  /** The symbols and footprints the Basics came with, by `kind source library:name`: copying one needs neither the index nor its library. */
  private readonly known = new Map<string, FoundPart<PackSymbol | PackFootprint>>();

  /** The Basics (command UI PRD D44, D54): one small file with all they name, read on first use. */
  basics(): Promise<BasicsData> {
    this.basicsLoad ??= readPackJson<BasicsData>('/packs/basics.json.gz').then(
      (data) => {
        const keep = (kind: 'symbol' | 'footprint', { library, licence, hash, part }: BasicDrawing<PackSymbol | PackFootprint>): void => {
          const file = { source: BASICS_SOURCE, licence };
          this.known.set(`${kind} ${BASICS_SOURCE} ${library}:${part.name}`, { part, file, library, upstream: upstreamOf(BASICS_SOURCE, library, part.name), version: hash });
        };
        for (const drawing of data.symbols) keep('symbol', drawing);
        for (const drawing of data.footprints) keep('footprint', drawing);
        return data;
      },
      (error: unknown) => {
        this.basicsLoad = null;
        throw error;
      },
    );
    return this.basicsLoad;
  }

  /** The user's own symbols, footprints and components. A kind the user holds no right of answers 404, and has none. */
  async myParts(): Promise<MyParts> {
    const hrefs = new Map<string, string>();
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
        versions = await this.componentVersions();
        for (let skip = 0; ; skip += TAKE) {
          const page = await this.spark.executeQuery('my-components', { skip, take: TAKE });
          items.push(...(page.items ?? []));
          if ((page.items?.length ?? 0) < TAKE) break;
        }
      } catch {
        return [];
      }
      const text = (item: QueryResultItem, key: string) => (rowValue(item, key) as string | null | undefined) ?? null;
      for (const item of items) if (item.href) hrefs.set(item.id, item.href);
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
    const rows = await Promise.all([drawings('PcbSymbol', 'symbol'), drawings('PcbFootprint', 'footprint'), components()]);
    return { rows: rows.flat(), hrefs };
  }

  /** How many parts the user has, and may have. */
  usage(): Promise<PcbUsage> {
    return firstValueFrom(this.http.get<PcbUsage>('/api/mercator/library/pcb-usage'));
  }

  /** The built-in version each of the user's copied components stands at (#903), by its id. One without a stamp is not in it. */
  async componentVersions(): Promise<ReadonlyMap<string, string>> {
    const { versions } = await firstValueFrom(this.http.get<{ versions: { id: string; version: string }[] }>('/api/mercator/library/component-versions'));
    return new Map(versions.map(({ id, version }) => [id, version] as const));
  }

  /** A built-in row's part, as its library file has it, with the file. */
  async builtIn(row: PartRow): Promise<{ file: PackFile; symbol?: PackSymbol; footprint?: PackFootprint; component?: PackComponent }> {
    const index = await this.index();
    const file = fileOf(index.files, row.source, row.library);
    if (file === undefined) throw new Error(this.missing(row.library, row.name));
    const library = await this.library(file);
    const found =
      row.kind === 'symbol'
        ? { symbol: library.symbols.find((part) => part.name === row.name) }
        : row.kind === 'footprint'
          ? { footprint: library.footprints.find((part) => part.name === row.name) }
          : { component: library.components.find((part) => part.name === row.name) };
    if (Object.values(found)[0] === undefined) throw new Error(this.missing(row.library, row.name));
    return { file, ...found };
  }

  /**
   * Makes a built-in part the user's own, or answers the copy they have (`copies`). A component's copy also copies the symbols and
   * footprints it names that the user has no copy of.
   */
  async copy(row: PartRow, copies: MyCopies, variant = 0): Promise<CopyOutcome> {
    const upstream = upstreamOf(row.source, row.library, row.name);
    const had = (row.kind === 'symbol' ? copies.symbols : row.kind === 'footprint' ? copies.footprints : copies.components).get(upstream);
    if (had !== undefined) return { id: had, made: false };
    const { file, symbol, footprint, component } = await this.builtIn(row);
    const version = await this.versionOf(row.kind, row.source, row.library, row.name);
    if (component === undefined) {
      // The footprint's model first (#876): one still being downloaded refuses the copy before anything is made.
      const models = await this.fetchModels(footprint ? [footprint] : []);
      await this.ensureRoom({ symbols: symbol ? 1 : 0, footprints: footprint ? 1 : 0, components: 0 });
      const origin = { source: file.source, licence: file.licence, upstream, library: row.library, upstreamVersion: version };
      const made = symbol
        ? await this.uploads.makePcbPart(row.name, { kind: 'PcbSymbol', symbol }, {}, origin)
        : await this.uploads.makePcbPart(row.name, { kind: 'PcbFootprint', footprint: footprint! }, {}, origin, models.files.get(footprint!) ?? null);
      return { id: made.key, made: true, ...this.noticeOf(models) };
    }
    if (component.footprints.length === 0) {
      // A KiCad component that names no footprint takes the one the user picked among those offered (D15, #901); none, as it is.
      const offered = (await this.fittingVariants(row))[variant];
      const fitted = offered === undefined ? component : await this.withOfferedFootprint(row.source, component, offered.footprint);
      return this.copyComponent(row, upstream, fitted, copies, version);
    }
    // The one variant the user chose (D14): the component's other footprint choices are not copied.
    return this.copyComponent(row, upstream, withVariant(component, variant), copies, version);
  }

  /**
   * The user's own copy of a built-in component with the footprint it is offered with (command UI PRD D44), made when they have none. `copy`
   * looks at the component alone; here a resistor for through holes is not the 0805 one copied before, though both are KiCad's `R`. A second
   * copy of one component has its footprint in its name.
   */
  async ownComponent(shipped: ShippedComponent, mine: readonly PartRow[]): Promise<CopyOutcome> {
    const { source, library, component, version } = shipped;
    const upstream = upstreamOf(source, library, component.name);
    const copies = copiesOf(mine);
    const reference = component.footprints[0]?.footprint;
    const wanted = reference === undefined ? null : splitRef(reference);
    const same = mine.filter((row) => row.kind === 'component' && row.upstream === upstream && row.id !== null);
    // The user may have several copies of that footprint: any of them is it.
    const footprints = new Set(
      mine.filter((row) => row.kind === 'footprint' && wanted !== null && row.upstream === upstreamOf(source, wanted.library, wanted.name)).map((row) => row.id!),
    );
    for (const row of same) {
      const first = packagesOf(await this.spark.get('pcbcomponent', row.id!))[0]?.footprint ?? null;
      if (first === null ? reference === undefined : footprints.has(partKey(first))) return { id: row.id!, made: false };
    }
    const name = same.length === 0 || wanted === null ? component.name : `${component.name} (${wanted.name})`;
    return this.copyComponent({ source, library }, upstream, { ...component, name } as PackComponent, copies, version);
  }

  /** A built-in component of the index with the chosen footprint, for {@link ownComponent}: one of its own, or one its filters offer (D15). */
  async shipped(row: PartRow, variant = 0): Promise<ShippedComponent> {
    const { component } = await this.builtIn(row);
    if (component === undefined) throw new Error(this.missing(row.library, row.name));
    const version = await this.versionOf('component', row.source, row.library, row.name);
    if (component.footprints.length > 0) return { source: row.source, library: row.library, version, component: withVariant(component, variant) };
    const offered = (await this.fittingVariants(row))[variant];
    return { source: row.source, library: row.library, version, component: offered === undefined ? component : await this.withOfferedFootprint(row.source, component, offered.footprint) };
  }

  /** A built-in component's pictures: its first gate's symbol, and the footprint chosen for it, each null when it has none. */
  async drawingsOf({ source, component }: ShippedComponent): Promise<{ symbol: PackSymbol | null; footprint: PackFootprint | null }> {
    const gate = component.gates[0]?.symbol;
    const footprint = component.footprints[0]?.footprint;
    return {
      symbol: gate === undefined ? null : (await this.find(source, gate, 'symbol')).part,
      footprint: footprint === undefined ? null : (await this.find(source, footprint, 'footprint')).part,
    };
  }

  private readonly fitting = new Map<string, Promise<ComponentVariant[]>>();

  /**
   * The footprints a built-in component that names none offers (D15, #901): those its KiCad `ki_fp_filters` match whose pad count is
   * its symbols' pin count. When none fits, those the filters match by name, marked `fits: false` (S8: 21% of the filtered symbols
   * fit none, mostly as their supply pins are not placed in the symbol). Empty for a component with footprints, or with no filters.
   * The index is matched by name first, so only the libraries a filter names are read.
   */
  fittingVariants(row: PartRow): Promise<ComponentVariant[]> {
    const key = `${row.source}/${row.library}:${row.name}`;
    let load = this.fitting.get(key);
    if (load === undefined) {
      load = this.findFitting(row).catch((error: unknown) => {
        this.fitting.delete(key);
        throw error;
      });
      this.fitting.set(key, load);
    }
    return load;
  }

  private async findFitting(row: PartRow): Promise<ComponentVariant[]> {
    const { component } = await this.builtIn(row);
    if (component === undefined || component.footprints.length > 0) return [];
    const { footprintFilterGlobs, matchesFootprintFilters, padCount } = await import('@mintplayer/mercator-pcb');
    if (footprintFilterGlobs(component.fpFilters).length === 0) return [];
    const symbols = await Promise.all(component.gates.map((gate) => this.find(row.source, gate.symbol, 'symbol')));
    const pins = new Set(symbols.flatMap((found) => found.part.pins.map((pin) => pin.number)).filter((number) => number !== '')).size;
    const index = await this.index();
    const named = index.entries.filter(
      (entry) => entry.kind === 'footprint' && entry.source === row.source && matchesFootprintFilters(component.fpFilters, entry.library, entry.name),
    );
    const offered: { footprint: string; fits: boolean }[] = [];
    for (const library of new Set(named.map((entry) => entry.library))) {
      const file = fileOf(index.files, row.source, library);
      if (file === undefined) continue;
      const read = await this.library(file);
      const names = new Set(named.filter((entry) => entry.library === library).map((entry) => entry.name));
      for (const footprint of read.footprints) {
        if (names.has(footprint.name)) offered.push({ footprint: `${library}:${footprint.name}`, fits: padCount(footprint.pads) === pins });
      }
    }
    const fitting = offered.filter((choice) => choice.fits);
    return (fitting.length > 0 ? fitting : offered).map((choice, index) => ({
      index,
      footprint: choice.footprint,
      device: '',
      label: splitRef(choice.footprint)?.name ?? choice.footprint,
      fits: choice.fits,
    }));
  }

  /** `component` with the offered `footprint` as its one choice, each pin on the pad of its number (D15). */
  private async withOfferedFootprint(source: string, component: PackComponent, footprint: string): Promise<PackComponent> {
    const symbols = new Map<string, PackSymbol>();
    for (const gate of component.gates) symbols.set(gate.symbol, (await this.find(source, gate.symbol, 'symbol')).part);
    return withFootprint(component, footprint, symbols);
  }

  /** The pack's version of a part: its entry's hash in the index, or null when the index has none (#903, D28). */
  async versionOf(kind: string, source: string, library: string, name: string): Promise<string | null> {
    const { entries } = await this.index();
    return entries.find((entry) => entry.kind === kind && entry.source === source && entry.library === library && entry.name === name)?.hash || null;
  }

  /**
   * The 3D models of the footprints about to be copied, from the mirror (#876, D11, D29). A model being downloaded is waited for; one that
   * takes too long throws the sentence that says so, so the copy is never made without it silently; one the mirror cannot get is left out and `unavailable`
   * says so, for the copy to carry its generated body and tell the user.
   */
  private async fetchModels(footprints: readonly PackFootprint[]): Promise<{ files: Map<PackFootprint, PartModel>; unavailable: boolean }> {
    const files = new Map<PackFootprint, PartModel>();
    let unavailable = false;
    for (const footprint of footprints) {
      const got = await awaitModel(footprint.model);
      if (got.state === 'downloading') throw new Error(this.lang.t('app.pcbModelDownloading'));
      if (got.state === 'ready') files.set(footprint, { file: got.file, model: got.model });
      else if (got.state === 'unavailable') unavailable = true;
    }
    return { files, unavailable };
  }

  private noticeOf(models: { unavailable: boolean }): { notice?: string } {
    return models.unavailable ? { notice: this.lang.t('app.pcbModelUnavailable') } : {};
  }

  /**
   * "Update from the pack" (#903, D28), one level up from a design's Update from library: the user's copy takes the pack's current
   * part, and keeps its name, its id, its library and its folder. Nothing is changed until the user asks for it; a copy that is
   * open for editing, or whose snapshot cannot be made, is left as it is.
   * - A symbol or footprint's drawing content is replaced (a snapshot first), and re-stamped.
   * - A component keeps its name, library and the parts it points at; its prefix, description, datasheet, gates, packages, pin map and
   *   parameters are the pack's, with every symbol and footprint it names found among the user's copies (copied when there is none).
   */
  async update(row: PartRow): Promise<void> {
    if (row.source !== MINE || row.id === null || row.upstream === null) throw new Error(this.missing(row.library, row.name));
    const origin = splitUpstream(row.upstream);
    if (origin === null) throw new Error(this.missing(row.library, row.name));
    const version = await this.versionOf(row.kind, origin.source, origin.library, origin.name);
    const found = await this.builtIn({ ...row, source: origin.source, library: origin.library, name: origin.name });
    if (row.kind === 'component') {
      await this.updateComponent(row, origin, found.component!, version);
      return;
    }
    const part = found.symbol
      ? ({ kind: 'PcbSymbol', symbol: found.symbol } as const)
      : ({ kind: 'PcbFootprint', footprint: found.footprint! } as const);
    await this.uploads.replacePcbPart(row.id, row.name, part, { source: found.file.source, licence: found.file.licence, upstream: row.upstream, library: origin.library });
    await this.uploads.setUpstreamVersion(row.id, version);
  }

  private async updateComponent(row: PartRow, origin: { source: string; library: string; name: string }, component: PackComponent, version: string | null): Promise<void> {
    const copies = await this.copiesNow();
    const made: string[] = [];
    try {
      const { ids } = await this.ownParts(origin.source, component, copies, made, 0);
      const types = await this.spark.getEntityTypes();
      const componentType = types.find((type) => type.name === 'PcbComponent');
      if (componentType === undefined) throw new Error('The model has no PcbComponent.');
      const stored = await this.spark.get(componentType.id, row.id!);
      const values = componentValues(component, origin.library, row.upstream!, ids, version);
      const fresh = dictToNestedPo(values, componentType, rowTypeResolver(componentType, types));
      // The user's own Name, Library and Upstream stay; everything else the pack says.
      const kept = new Set(['Name', 'Library', 'Upstream']);
      await this.spark.update(componentType.id, row.id!, {
        id: stored.id,
        etag: stored.etag,
        name: stored.name,
        objectTypeId: stored.objectTypeId,
        attributes: fresh.attributes.filter((attribute) => !kept.has(attribute.name)),
      });
    } catch (error) {
      for (const key of made) await this.uploads.discard(key);
      throw error;
    }
  }

  /** The user's copies as they are stored now (a second update in one visit must not copy a part twice). */
  private async copiesNow(): Promise<MyCopies> {
    const listed = async (kind: 'PcbSymbol' | 'PcbFootprint') =>
      new Map(
        (await firstValueFrom(this.http.get<{ drawings: { key: string; upstream: string | null }[] }>(`/api/mercator/drawings?kind=${kind}`))).drawings
          .filter((drawing) => drawing.upstream !== null)
          .map((drawing) => [drawing.upstream!, drawing.key] as const),
      );
    return { symbols: await listed('PcbSymbol'), footprints: await listed('PcbFootprint'), components: new Map() };
  }

  private async copyComponent(row: Pick<PartRow, 'source' | 'library'>, upstream: string, component: PackComponent, copies: MyCopies, version: string | null): Promise<CopyOutcome> {
    const made: string[] = [];
    try {
      const { ids, unavailable } = await this.ownParts(row.source, component, copies, made);
      const types = await this.spark.getEntityTypes();
      const componentType = types.find((type) => type.name === 'PcbComponent');
      if (componentType === undefined) throw new Error('The model has no PcbComponent.');
      const po = dictToNestedPo(componentValues(component, row.library, upstream, ids, version), componentType, rowTypeResolver(componentType, types));
      const created = await this.spark.create(componentType.id, po);
      if (created === null) throw new Error(this.lang.t('app.pcbNewCancelled'));
      return { id: created.id ?? '', made: true, href: created.href, ...this.noticeOf({ unavailable }) };
    } catch (error) {
      for (const key of made) await this.uploads.discard(key);
      throw error;
    }
  }

  /**
   * The drawing id of the user's copy of each symbol and footprint `component` names (by `library:name`), copying the ones the user
   * has no copy of (each pushed to `made`, for the caller to delete when it fails after). Every part is found first and the quota
   * asked before anything is made: a part the packs do not have refuses the whole. A new component counts against its quota only
   * when `copies.components` is not the stored one being updated. The models of the footprints it copies come first too (#876): one
   * still downloading refuses the whole, and `unavailable` says one could not be had (that copy keeps its generated body).
   */
  private async ownParts(
    source: string,
    component: PackComponent,
    copies: MyCopies,
    made: string[],
    newComponents = 1,
  ): Promise<{ ids: Map<string, string>; unavailable: boolean }> {
    const symbols = new Map<string, FoundPart<PackSymbol>>();
    for (const gate of component.gates) {
      const found = await this.find(source, gate.symbol, 'symbol');
      symbols.set(gate.symbol, found);
    }
    const footprints = new Map<string, FoundPart<PackFootprint>>();
    for (const choice of component.footprints) footprints.set(choice.footprint, await this.find(source, choice.footprint, 'footprint'));
    const newSymbols = new Set([...symbols.values()].map((found) => found.upstream).filter((id) => !copies.symbols.has(id)));
    const newFootprints = new Set([...footprints.values()].map((found) => found.upstream).filter((id) => !copies.footprints.has(id)));
    const models = await this.fetchModels([...footprints.values()].filter((found) => newFootprints.has(found.upstream)).map((found) => found.part));
    await this.ensureRoom({ symbols: newSymbols.size, footprints: newFootprints.size, components: newComponents });

    const keys = new Map<string, string>();
    const own = async <T extends PackSymbol | PackFootprint>(found: FoundPart<T>, have: ReadonlyMap<string, string>, kind: 'PcbSymbol' | 'PcbFootprint'): Promise<string> => {
      const known = have.get(found.upstream) ?? keys.get(`${kind} ${found.upstream}`);
      if (known !== undefined) return known;
      const origin = { source: found.file.source, licence: found.file.licence, upstream: found.upstream, library: found.library, upstreamVersion: found.version };
      const part = kind === 'PcbSymbol' ? { kind, symbol: found.part as PackSymbol } : { kind, footprint: found.part as PackFootprint };
      const model = kind === 'PcbFootprint' ? (models.files.get(found.part as PackFootprint) ?? null) : null;
      const drawing = await this.uploads.makePcbPart(found.part.name, part as Parameters<DrawingUploadService['makePcbPart']>[1], {}, origin, model);
      made.push(drawing.key);
      keys.set(`${kind} ${found.upstream}`, drawing.key);
      return drawing.key;
    };
    // Made as one batch, not one at a time (D14). A part two references share (two gates of one symbol) is made once.
    const ids = new Map<string, string>();
    const batch = new Map<string, Promise<string>>();
    const wanted = [
      ...[...symbols].map(([ref, found]) => ({ ref, found: found as FoundPart<PackSymbol | PackFootprint>, have: copies.symbols, kind: 'PcbSymbol' as const })),
      ...[...footprints].map(([ref, found]) => ({ ref, found: found as FoundPart<PackSymbol | PackFootprint>, have: copies.footprints, kind: 'PcbFootprint' as const })),
    ];
    const settled = await Promise.allSettled(
      wanted.map(async ({ ref, found, have, kind }) => {
        const unique = `${kind} ${found.upstream}`;
        let load = batch.get(unique);
        if (load === undefined) {
          load = own(found, have, kind);
          batch.set(unique, load);
        }
        ids.set(ref, partId(await load));
      }),
    );
    const failure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure !== undefined) throw failure.reason;
    return { ids, unavailable: models.unavailable };
  }

  /** A component's symbol or footprint, `library:name`, in the same source's packs. */
  private async find<K extends 'symbol' | 'footprint'>(source: string, ref: string, kind: K): Promise<FoundPart<K extends 'symbol' ? PackSymbol : PackFootprint>> {
    const basic = this.known.get(`${kind} ${source} ${ref}`);
    if (basic !== undefined) return basic as FoundPart<K extends 'symbol' ? PackSymbol : PackFootprint>;
    const split = splitRef(ref);
    const index = await this.index();
    const file = split === null ? undefined : fileOf(index.files, source, split.library);
    if (split === null || file === undefined) throw new Error(this.missing(split?.library ?? '', split?.name ?? ref));
    const library = await this.library(file);
    const parts: readonly (PackSymbol | PackFootprint)[] = kind === 'symbol' ? library.symbols : library.footprints;
    const part = parts.find((candidate) => candidate.name === split.name);
    if (part === undefined) throw new Error(this.missing(split.library, split.name));
    const version = await this.versionOf(kind, source, split.library, split.name);
    return { part: part as K extends 'symbol' ? PackSymbol : PackFootprint, file, library: split.library, upstream: upstreamOf(source, split.library, split.name), version };
  }

  /**
   * "Import parts…" (§5.4 L8, §5.11 I6): KiCad's symbol libraries (`.kicad_sym`) and footprints (`.kicad_mod`, from a `.pretty` folder
   * or not), read by L3, EAGLE's libraries (`.lbr`, I3: their symbols and packages) and EasyEDA Standard's symbol and footprint files
   * (`.json`, I4) become the user's own parts, under their library's name. What the files hold that a part cannot keep is named; an
   * EasyEDA design is sent to "Import a design…".
   *
   * A KiCad symbol whose `Sim.*` fields give a simulation model (simulation PRD D17) also becomes a component that has it, with the
   * footprint it names when that was imported too. A model file (`.lib`, `.sub`, `.cir`) picked with the symbols gives the text of
   * the models that name it.
   */
  async importParts(files: readonly File[]): Promise<ImportOutcome> {
    const { easyedaKind, readEagleLibrary, readEasyedaPart, readKicadFootprint, readKicadSymbols } = await import('@mintplayer/mercator-pcb');
    const symbols: { library: string; symbol: PackSymbol }[] = [];
    const footprints: { library: string | null; footprint: PackFootprint }[] = [];
    const skipped: string[] = [];
    const simulated: SimulatedSymbol[] = [];
    const modelFiles: { name: string; text: string }[] = [];
    const withSymbols = files.some((file) => file.name.toLowerCase().endsWith('.kicad_sym'));
    for (const file of files) {
      const name = file.name.toLowerCase();
      const text = await file.text();
      if (name.endsWith('.kicad_sym')) {
        const library = file.name.slice(0, -'.kicad_sym'.length);
        const read = readKicadSymbols(text, library);
        symbols.push(...read.library.symbols.map((symbol) => ({ library, symbol })));
        skipped.push(...read.skipped.map((skip) => `${skip.library}:${skip.name}: ${skip.reason}`));
        for (const { name: of, fields } of read.simulations) {
          const component = read.library.components.find((one) => one.name === of);
          if (component !== undefined) simulated.push({ library, component, fields, symbols: read.library.symbols });
        }
      } else if (withSymbols && /\.(lib|sub|cir)$/.test(name)) {
        modelFiles.push({ name: file.name, text });
      } else if (name.endsWith('.kicad_mod')) {
        // A footprint's library is its `.pretty` folder, when the files were picked with it.
        const folder = (file.webkitRelativePath ?? '').split('/').slice(-2, -1)[0] ?? '';
        const library = folder.toLowerCase().endsWith('.pretty') ? folder.slice(0, -'.pretty'.length) : null;
        const read = readKicadFootprint(text, library ?? '');
        footprints.push(...read.library.footprints.map((footprint) => ({ library, footprint })));
        skipped.push(...read.skipped.map((skip) => `${file.name}: ${skip.reason}`));
      } else if (name.endsWith('.lbr')) {
        // An EAGLE library's device sets name a symbol and a package: the parts are those two, as a KiCad library's are.
        const library = file.name.slice(0, -'.lbr'.length);
        const read = readEagleLibrary(text, library);
        symbols.push(...read.library.symbols.map((symbol) => ({ library, symbol })));
        footprints.push(...read.library.footprints.map((footprint) => ({ library: library as string | null, footprint })));
        skipped.push(...read.skipped.map((skip) => (skip.name === '' ? `${file.name}: ${skip.reason}` : `${skip.library}:${skip.name}: ${skip.reason}`)));
      } else if (name.endsWith('.json') && ['symbol', 'footprint'].includes(easyedaKind(text))) {
        // EasyEDA Standard's source of one symbol or one footprint (§5.11 I4), in the library named by its file.
        const library = file.name.slice(0, -'.json'.length);
        const read = readEasyedaPart(text, library);
        symbols.push(...read.library.symbols.map((symbol) => ({ library, symbol })));
        footprints.push(...read.library.footprints.map((footprint) => ({ library: library as string | null, footprint })));
        skipped.push(...read.skipped.map((skip) => (skip.name === '' ? `${file.name}: ${skip.reason}` : `${file.name}: ${skip.name}: ${skip.reason}`)));
      } else if (name.endsWith('.json') && ['schematic', 'board'].includes(easyedaKind(text))) {
        skipped.push(fillText(this.lang.t('app.pcbPartsEasyedaDesign'), file.name));
      } else {
        skipped.push(fillText(this.lang.t('app.pcbPartsNotKicad'), file.name));
      }
    }
    if (symbols.length + footprints.length === 0) return { made: 0, kind: null, libraries: [], skipped };
    await this.ensureRoom({ symbols: symbols.length, footprints: footprints.length, components: 0 });
    const made: string[] = [];
    // The drawing made of each symbol and footprint, by `library:name`, for the components that name them.
    const ids = new Map<string, string>();
    try {
      for (const { library, symbol } of symbols) {
        const { key } = await this.uploads.makePcbPart(symbol.name, { kind: 'PcbSymbol', symbol }, {}, { library });
        made.push(key);
        ids.set(`${library}:${symbol.name}`, partId(key));
      }
      for (const { library, footprint } of footprints) {
        const { key } = await this.uploads.makePcbPart(footprint.name, { kind: 'PcbFootprint', footprint }, {}, { library });
        made.push(key);
        ids.set(`${library ?? ''}:${footprint.name}`, partId(key));
      }
    } catch (error) {
      for (const key of made) await this.uploads.discard(key);
      throw error;
    }
    await this.importSimulated(simulated, modelFiles, ids, skipped);
    const shown = symbols.length > 0 ? symbols : footprints;
    return {
      made: made.length,
      kind: symbols.length > 0 ? 'symbol' : 'footprint',
      libraries: [...new Set(shown.map((part) => part.library ?? ''))],
      skipped,
    };
  }

  /**
   * A component for each imported symbol whose `Sim.*` fields give a model, which the component then has. The parts are made by now,
   * so a component that cannot be made is named in `skipped` and fails nothing; so is a model file that no symbol took.
   */
  private async importSimulated(
    simulated: readonly SimulatedSymbol[],
    modelFiles: readonly { name: string; text: string }[],
    ids: ReadonlyMap<string, string>,
    skipped: string[],
  ): Promise<void> {
    const used = new Set<string>();
    if (simulated.length > 0) {
      const { kicadSimulation } = await import('@mintplayer/mercator-snap');
      for (const { library, component, fields, symbols } of simulated) {
        const gates = component.gates.map((gate) => ({ name: gate.name, pins: symbols.find((symbol) => `${library}:${symbol.name}` === gate.symbol)?.pins ?? [] }));
        const found = kicadSimulation({ ...component, gates }, fields, modelFiles);
        if (found === null) continue;
        if (found.file !== null) used.add(found.file);
        // The footprint the symbol names, when it came too: from a `.pretty` folder by library and name, else by name.
        const own = new Map(ids);
        const footprints = component.footprints.filter(({ footprint }) => {
          const id = ids.get(footprint) ?? ids.get(`:${splitRef(footprint)?.name ?? footprint}`);
          if (id !== undefined) own.set(footprint, id);
          return id !== undefined;
        });
        const parameters = component.parameters.filter(({ name }) => !name.startsWith('Sim.'));
        try {
          const types = await this.spark.getEntityTypes();
          const type = types.find((candidate) => candidate.name === 'PcbComponent');
          if (type === undefined) throw new Error('The model has no PcbComponent.');
          const values = componentValues({ ...component, footprints, parameters } as PackComponent, library, '', own);
          const po = dictToNestedPo({ ...values, Upstream: null, Simulation: simulationValue(found.source) }, type, rowTypeResolver(type, types));
          if ((await this.spark.create(type.id, po)) === null) throw new Error(this.lang.t('app.pcbNewCancelled'));
        } catch (error) {
          skipped.push(`${library}:${component.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    for (const { name } of modelFiles) if (!used.has(name)) skipped.push(fillText(this.lang.t('app.pcbPartsNotKicad'), name));
  }

  /** Refuses what does not fit the quota, before anything is made (D24). */
  private async ensureRoom(needed: PartsNeeded): Promise<void> {
    const over = overQuota(await this.usage(), needed);
    if (over === null) return;
    const kinds = { symbols: 'app.pcbPartsKindSymbols', footprints: 'app.pcbPartsKindFootprints', components: 'app.pcbPartsKindComponents' };
    throw new Error(fillText(this.lang.t('app.pcbPartsOverQuota'), over.needed, this.lang.t(kinds[over.kind]), over.room));
  }

  private missing(library: string, name: string): string {
    return fillText(this.lang.t('app.pcbPartsMissing'), library === '' ? name : `${library}:${name}`);
  }
}
