import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, Injector } from '@angular/core';
import type { CadDocument, Layer } from '@mintplayer/mercator-cad';
import type { JobPoints } from '@mintplayer/mercator-formats';
import type { PackFootprint, PackModel, PackSymbol } from '@mintplayer/mercator-pcb';
import { SparkProgress } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { ImagePlace, StyleItemSeed } from '@mintplayer/mercator-snap';
import { firstValueFrom } from 'rxjs';
import type { CodeLibrary } from '../codes/code-rows';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import type { StatedDesign } from '../viewer/annotate/annotation.protocol';
import type { LeaseAnswer } from '../viewer/part-leases';
import { DrawingImportService, type ImportOptions } from './drawing-import.service';
import { fillText } from '../fill-text';
import { describeRefusal, type Say } from './refusal';
import { NEVER_COPIED } from '../viewer/links/never-copied';
import { headOf, isDrawingContent, isDrawingFile, latin1 } from './file-kind';
import type { SurveyUploadService } from './survey-upload';
import { drawingNamed, sumSummaries, type LibraryChoice, type LibraryQuestion, type LibrarySummary, type ListedStyleDrawing, type ReplacedLibrary } from './library-replace';

/**
 * What one file's upload made: its drawings' keys, and the folder a library of several groups made (D7), else null. A library
 * also says what it did to the items (`library`), also when it replaced style drawings (library update PRD D8): their keys are
 * among `keys`. A survey says what the surveyor has to know of it (survey upload PRD D7), a line each: none when all is well; and
 * which code library its lines were drawn with, null for none.
 */
export interface UploadOutcome {
  keys: string[];
  folderId: string | null;
  library?: LibrarySummary;
  notes?: readonly string[];
  codes?: CodeLibrary | null;
  /** A survey: what was read of it, a job's scans and stations too (docs/mercator_field_scans_PRD.md D28). */
  survey?: JobPoints;
  /** A survey's source, which its drawing's points name (docs/mercator_field_notes_PRD.md D42): a cloud of its scans names it too. */
  source?: string;
}

/** Makes a folder named `name`, or the first free " (n)" after it, in `parentId`, and answers its id (D7). */
export type MakeFolder = (name: string, parentId: string | null) => Promise<string>;

/** One style drawing of a library: its group's name, its items, and the DXF of them, written when it is made. */
export interface LibraryGroup {
  name: string;
  /** The items as the file holds them, not laid out yet: a replacement lays them out itself. */
  seeds: readonly StyleItemSeed[];
  /** The new-drawing template with the items added: the DXF, how many items it got, and those it could not name. */
  build(): { blob: Blob; added: number; unnamed: readonly string[] };
}

/** A library file read: its groups, and the items Mercator refused (`group/name`). */
export interface LibraryFile {
  groups: LibraryGroup[];
  refused: string[];
}

export interface UploadOptions {
  /** Aborting it stops the import under way and deletes its drawing. */
  signal: AbortSignal;
  /** Called with each new set of phases: the import's, or a library's groups. */
  progress(progress: SparkProgress): void;
  makeFolder: MakeFolder;
  /**
   * Asked once per library file when a group has the name of a style drawing the user has (D8). Without it nothing is
   * asked, and such a group gets a free name beside the old one.
   */
  ask?(question: LibraryQuestion): Promise<LibraryChoice>;
  /** The code files that were given with it, as libraries: a survey is drawn with them (field data PRD D2). */
  libraries?: readonly CodeLibrary[];
  /** A job's scans go with it into the project that is made of it (field scans PRD D28); else its notes say where they go. */
  withScans?: boolean;
}

/** A drawing that is made on the page (`makeDrawing`). */
export interface NewDrawing {
  /** The system its coordinates are in. */
  readonly crs?: string;
  readonly picture?: { readonly file: Blob; readonly name: string };
  /** Puts everything in it. `place` puts its picture in: on this layer, by the matrix from its pixels to the drawing. Null when it has none. */
  fill(document: CadDocument, place: ((layer: Layer, matrix: ImagePlace['matrix']) => void) | null): void;
}

/** The error a cancelled upload fails with: the view shows it as cancelled, not as a failure. */
export const uploadCancelled = (): DOMException => new DOMException('The upload was cancelled.', 'AbortError');

/** How often a replacement renews the editing lease it holds on a drawing, as the editor does (D4). */
const LEASE_RENEW_MS = 30_000;

/** A drawing's name from its file's: without the extension, or the whole name when that leaves nothing. */
export function drawingNameOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const name = (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
  return name === '' ? fileName : name;
}

/** A style drawing made of items: its key, the name it got, and the name each item got (null for one without). */
export interface StyleDrawingMade {
  key: string;
  name: string;
  itemNames: readonly (string | null)[];
}

/**
 * Where a PCB part drawing comes from (docs/mercator_pcb_PRD.md §5.4 L8, D8): a built-in part's copy names its source, licence and
 * the part it copies (`source/library:name`); an import names its library. Each is left out when not known.
 */
export interface PartOrigin {
  readonly source?: string;
  readonly licence?: string;
  readonly upstream?: string | null;
  readonly library?: string | null;
  /** The origin's version the copy is made from: the pack's hash of the part (#903, D28). Stored beside `upstream`, not in the part info. */
  readonly upstreamVersion?: string | null;
}

/** A library footprint's 3D model as "Copy to my parts" fetched it (#876): the STEP bytes and how the library places them. */
export interface PartModel {
  readonly file: Blob;
  readonly model: PackModel;
}

/** `name`, or the first " (n)" after it that is not `taken`, ignoring case. */
export function freeName(name: string, taken: readonly string[]): string {
  const names = new Set(taken.map((other) => other.toLowerCase()));
  let free = name;
  for (let n = 2; names.has(free.toLowerCase()); n++) free = `${name} (${n})`;
  return free;
}

/**
 * The reason Mercator's API gives for a refusal (`{ code, args, message }`), in the user's language (D19): the page has the
 * text of the code, and the numbers come from the server. Without a text for the code, the server's English message, else
 * the error's own message.
 */
export function apiRefusal(error: unknown, say: Say): string {
  return describeRefusal(error, say);
}

/** Whether a file is a Pythagoras symbol library: by its name, because its content has nothing to tell it by. */
export const isLibrary = (fileName: string): boolean => /\.lib$/i.test(fileName);

/**
 * Upload on My drawings (docs/mercator_drawing_folders_PRD.md D16; it was a dialog, docs/mercator_PRD.md §5.26). A DWG,
 * DXF or PYT becomes a drawing named after the file, and so does a survey, a `.job`, a JobXML or a list of points, with its points
 * and the lines of their codes (docs/mercator_survey_upload_PRD.md, docs/mercator_field_data_PRD.md); a Pythagoras library becomes a style drawing per group (styles PRD D48). The
 * browser does the work: the API's create makes each drawing under the quotas, in the open folder, then the import fills
 * it. A failed or cancelled import deletes its drawing again. The import needs workers and OPFS.
 */
@Injectable({ providedIn: 'root' })
export class DrawingUploadService {
  private readonly http = inject(HttpClient);
  private readonly imports = inject(DrawingImportService);
  private readonly lang = inject(SparkLanguageService);
  private readonly files = inject(DrawingFilesService);
  private readonly injector = inject(Injector);

  /** Whether this browser can import: workers and OPFS. */
  supported(): boolean {
    return typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;
  }

  /**
   * Uploads `file` into `folderId`, or at the top level when it is null. What it is, its content says before its name does (survey
   * upload PRD D3), and a file Mercator doesn't read is refused before a drawing is made for it.
   */
  async upload(file: File, folderId: string | null, options: UploadOptions): Promise<UploadOutcome> {
    if (isLibrary(file.name)) return this.uploadLibrary(file, folderId, options);
    const head = await headOf(file);
    if (isDrawingContent(latin1(head))) return this.uploadDrawing(file, folderId, options);
    // Loaded on demand: the readers of surveys are not in the app's first bundle.
    const [{ isSurveyFile }, { SurveyUploadService }] = await Promise.all([import('../viewer/points/survey-file'), import('./survey-upload')]);
    const surveys = this.injector.get(SurveyUploadService);
    if (isSurveyFile(head)) return this.uploadSurvey(file, folderId, options, surveys);
    if (isDrawingFile(file.name, '')) return this.uploadDrawing(file, folderId, options);
    const reason = await surveys.whyNot(file.name, head);
    if (reason !== null) throw new Error(reason);
    // Any other text can be a list of points.
    return this.uploadSurvey(file, folderId, options, surveys);
  }

  /** The text of a refusal's key in the user's language (D19). */
  private readonly refusalText: Say = (key, fallback) => this.lang.t(key, fallback);

  /**
   * The groups of a Pythagoras library, items without a group under the file's name: each the new-drawing template with
   * the group's items (D23: a style drawing's name is its group).
   */
  async readLibrary(file: File): Promise<LibraryFile> {
    // Loaded on demand: the CAD libraries are not in the app's first bundle.
    const [{ readCadFile, writeDocumentDxf }, { addStyleItems, importPythagorasLib, layoutSeeds, seedsByGroup }] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-snap'),
    ]);
    const { seeds, refused } = importPythagorasLib(new Uint8Array(await file.arrayBuffer()));
    if (seeds.length === 0) return { groups: [], refused: refused.map((item) => item.name) };
    const response = await fetch('/templates/new-drawing.dxf');
    if (!response.ok) throw new Error(`The new-drawing template answered ${response.status}.`);
    const template = new Uint8Array(await response.arrayBuffer());
    const groups = [...seedsByGroup(seeds, drawingNameOf(file.name))].map(([name, items]) => ({
      name,
      seeds: items,
      build: () => {
        const document = readCadFile(template).document;
        const { added, unnamed } = addStyleItems(document, layoutSeeds(items));
        return { blob: new Blob([writeDocumentDxf(document).data as BlobPart]), added, unnamed };
      },
    }));
    return { groups, refused: refused.map((item) => item.name) };
  }

  /**
   * A library: one style drawing per group, imported as a DXF. Several groups go into a new folder named after the file,
   * made in `folderId`; one group goes into `folderId` itself (D7). A group whose import fails is deleted again; the
   * groups made before it stay, together.
   */
  private async uploadLibrary(file: File, folderId: string | null, { signal, progress, makeFolder, ask }: UploadOptions): Promise<UploadOutcome> {
    const { groups, refused } = await this.readLibrary(file);
    if (groups.length === 0) throw new Error(this.lang.t('app.uploadLibraryEmpty'));
    signal.throwIfAborted();

    // D8: a group named like a style drawing of the user's (never the starter) asks, once for the whole file.
    const listed = await firstValueFrom(this.http.get<{ drawings: ListedStyleDrawing[]; drawingCount?: number; maxDrawings?: number }>('/api/mercator/drawings?kind=StyleDrawing'));
    const found = groups.map((group) => drawingNamed(group.name, listed.drawings));
    let choice: LibraryChoice = { action: 'both' };
    if (found.some((match) => match !== null) && ask !== undefined) {
      const libraries: ReplacedLibrary[] = [];
      for (const [i, match] of found.entries()) {
        if (match === null) continue;
        const { document } = await this.stored(match.drawing.key);
        const { styleReplacement, layoutSeeds } = await import('@mintplayer/mercator-snap');
        const absent = styleReplacement(document, layoutSeeds(groups[i].seeds)).absent.map((item) => item.name);
        libraries.push({ key: match.drawing.key, name: match.drawing.name, absent, duplicates: match.duplicates });
      }
      choice = await ask({ file: file.name, libraries });
      signal.throwIfAborted();
    }
    if (choice.action === 'cancel') throw uploadCancelled();

    const replacing = choice.action === 'replace';
    const plan = groups.map((group, i) => ({ group, existing: replacing ? (found[i]?.drawing ?? null) : null, clash: found[i] !== null }));
    // D18: every group that makes a drawing must fit the quota before the first is made, so a file is made whole or not at all.
    const needed = plan.filter((item) => item.existing === null).length;
    if (listed.drawingCount !== undefined && listed.maxDrawings !== undefined) {
      const free = Math.max(0, listed.maxDrawings - listed.drawingCount);
      if (needed > free) throw new Error(fillText(this.lang.t('app.uploadLibraryNoRoom'), needed, free));
    }
    const origin = `upload-${crypto.randomUUID()}`;
    const held: string[] = [];
    const renewing = setInterval(() => held.forEach((key) => void this.lease(key, origin, 'lease').catch(() => undefined)), LEASE_RENEW_MS);
    try {
      // Every drawing to be replaced is taken first, so one that is open for editing stops the upload before anything changed.
      for (const { existing } of plan) {
        if (existing !== null) await this.hold(existing, origin, held);
      }
      const fresh = plan.filter((item) => item.existing === null).length;
      const folder = fresh > 1 ? await makeFolder(drawingNameOf(file.name), folderId) : null;
      const shown = new SparkProgress([{ key: 'groups', label: this.lang.t('app.uploadLibraryGroups'), unit: 'items', total: groups.length }]);
      progress(shown);
      const taken = listed.drawings.map((drawing) => drawing.name);
      const keys: string[] = [];
      const done: string[] = [];
      const summaries: LibrarySummary[] = [];
      for (const { group, existing, clash } of plan) {
        signal.throwIfAborted();
        try {
          if (existing !== null) {
            summaries.push(await this.replaceGroup(existing, group, choice.action === 'replace' && choice.remove, origin, signal));
            keys.push(existing.key);
          } else {
            // Keep both: a clashing name gets the first free " (n)".
            const name = clash ? freeName(group.name, taken) : group.name;
            taken.push(name);
            const { blob, added, unnamed } = group.build();
            const created = await this.createDrawing({ name, kind: 'StyleDrawing', folderId: folder ?? folderId });
            await this.importOrDelete(created, blob, { signal });
            summaries.push({ renewed: 0, added, kept: 0, removed: 0, refused: unnamed });
            keys.push(created.key);
          }
        } catch (error) {
          throw this.partly(error, done);
        }
        done.push(existing?.name ?? group.name);
        shown.report('groups', done.length, groups.length);
      }
      shown.finish('groups');
      const library = sumSummaries(summaries);
      return { keys, folderId: folder, library: { ...library, refused: [...refused, ...library.refused] } };
    } finally {
      clearInterval(renewing);
      await Promise.all(held.map((key) => this.lease(key, origin, 'lease/release').catch(() => undefined)));
    }
  }

  /** A style drawing of the user's as it is stored now: its records read into a document, and the version they stand at. */
  private async stored(key: string): Promise<{ document: CadDocument; version: number }> {
    const [{ fromRecords }, { recordsOfDrawing }] = await Promise.all([import('@mintplayer/mercator-cad'), import('./drawing-records')]);
    const { records, version } = await recordsOfDrawing(key);
    return { document: fromRecords(records), version: Number(version) };
  }

  /**
   * Replaces what a library file holds in the style drawing it is named like (D8): a snapshot first, as Convert coordinates
   * makes one; then the items are matched by name and kind in the drawing as it is stored, and imported at its current version.
   * Nothing of the drawing is changed before the snapshot is there.
   */
  private async replaceGroup(existing: ListedStyleDrawing, group: LibraryGroup, remove: boolean, origin: string, signal: AbortSignal): Promise<LibrarySummary> {
    await this.snapshot(existing, origin);
    signal.throwIfAborted();
    const [{ writeDocumentDxf }, { layoutSeeds, replaceStyleItems }] = await Promise.all([import('@mintplayer/mercator-cad'), import('@mintplayer/mercator-snap')]);
    const { document, version } = await this.stored(existing.key);
    const done = replaceStyleItems(document, layoutSeeds(group.seeds), { remove });
    await this.imports.import(existing.key, version, new Blob([writeDocumentDxf(document).data as BlobPart]), { signal });
    return { renewed: done.renewed, added: done.added, kept: done.kept, removed: done.removed, refused: done.unnamed };
  }

  /** The snapshot a replacement keeps the drawing's old content in; the refusal is said as Convert coordinates says it. */
  private async snapshot(existing: ListedStyleDrawing, origin: string, labelKey = 'app.uploadLibrarySnapshot'): Promise<void> {
    const name = fillText(this.lang.t(labelKey), existing.name);
    try {
      await firstValueFrom(this.http.post(`/api/mercator/drawings/${encodeURIComponent(existing.key)}/snapshots`, { name, origin }));
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? (error.error as { code?: string } | null)?.code : undefined;
      const reason = this.lang.t(code === 'quota.snapshots' ? 'app.snapshotsErrorCap' : code === 'quota.storage' ? 'app.snapshotsErrorStorage' : code === 'lease' ? 'app.snapshotsErrorLease' : 'app.convertNoSnapshot');
      throw new Error(fillText(this.lang.t('app.uploadLibraryNoSnapshot'), existing.name, reason));
    }
  }

  /**
   * Takes the editing lease of a drawing for this upload. While another tab or device edits it, a replacement would swap the
   * content under that tab's unsaved work; the lease also keeps any other tab from saving into the drawing meanwhile.
   */
  private async hold(existing: ListedStyleDrawing, origin: string, held: string[]): Promise<void> {
    let answer: LeaseAnswer;
    try {
      answer = (await this.lease(existing.key, origin, 'lease')) as LeaseAnswer;
    } catch (error) {
      throw new Error(apiRefusal(error, this.refusalText));
    }
    if (answer.held.length === 0) throw new Error(fillText(this.lang.t('app.uploadLibraryOpen'), existing.name));
    held.push(existing.key);
  }

  private lease(key: string, origin: string, action: 'lease' | 'lease/release'): Promise<unknown> {
    return firstValueFrom(this.http.post(`/api/mercator/drawings/${encodeURIComponent(key)}/${action}`, { origin }));
  }

  /** A failure half way: the groups finished stay as they are, and the message says which. A cancel stays a cancel. */
  private partly(error: unknown, done: readonly string[]): unknown {
    if (done.length === 0 || (error instanceof DOMException && error.name === 'AbortError')) return error;
    return new Error(fillText(this.lang.t('app.uploadLibraryPartial'), error instanceof Error ? error.message : String(error), done.join(', ')));
  }

  /**
   * A new style drawing of `seeds` at the top level, for a code library (docs/mercator_surveying_PRD.md D14). An item's key
   * is its drawing's name with its own, so the drawing gets `name`, or the first free " (n)" after it.
   */
  async makeStyleDrawing(name: string, seeds: readonly StyleItemSeed[], { signal, progress }: ImportOptions): Promise<StyleDrawingMade> {
    const [{ writeDocumentDxf }, { addStyleItems, layoutSeeds }, { newDrawingTemplate }, listed] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-snap'),
      import('./new-drawing-template'),
      firstValueFrom(this.http.get<{ drawings: { name: string }[]; starter: { name: string } | null }>('/api/mercator/drawings?kind=StyleDrawing')),
    ]);
    signal?.throwIfAborted();
    const free = freeName(name, [...listed.drawings, ...(listed.starter === null ? [] : [listed.starter])].map((drawing) => drawing.name));
    const document = await newDrawingTemplate();
    const { names } = addStyleItems(document, layoutSeeds(seeds));
    const created = await this.createDrawing({ name: free, kind: 'StyleDrawing', folderId: null });
    await this.importOrDelete(created, new Blob([writeDocumentDxf(document).data as BlobPart]), { signal, progress });
    return { key: created.key, name: free, itemNames: names };
  }

  /**
   * A new symbol or footprint drawing of `part`, at the top level (PCB PRD §5.4 L7, "New component"): its template (`partTemplate`)
   * with the part in it, under `name`, or the first free " (n)" after it among the user's parts of the kind. It is always a new
   * drawing, so a part the user edited is never written over. A failed import deletes the drawing it made.
   *
   * `origin` (§5.4 L8): a built-in part's copy names where it comes from, and an import its library. The drawing's part info keeps
   * them as made, and the drawing's own Library and Upstream, which the parts page lists by, are set with it.
   */
  async makePcbPart(
    name: string,
    part: { readonly kind: 'PcbSymbol'; readonly symbol: PackSymbol } | { readonly kind: 'PcbFootprint'; readonly footprint: PackFootprint },
    { signal, progress }: ImportOptions = {},
    origin: PartOrigin = {},
    model: PartModel | null = null,
  ): Promise<{ key: string; name: string }> {
    const [{ writeDocumentDxf }, pcb, snap, { newDrawingTemplate }, { modelBody, modelFileName }, listed] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-pcb'),
      import('@mintplayer/mercator-snap'),
      import('./new-drawing-template'),
      import('../pcb/pcb-model-fetch'),
      firstValueFrom(this.http.get<{ drawings: { name: string }[] }>(`/api/mercator/drawings?kind=${part.kind}`)),
    ]);
    signal?.throwIfAborted();
    const free = freeName(name, listed.drawings.map((drawing) => drawing.name));
    const template = await newDrawingTemplate();
    const { upstreamVersion, ...described } = origin;
    const info: Record<string, unknown> = Object.fromEntries(Object.entries(described).filter(([, value]) => typeof value === 'string' && value !== ''));
    const created = await this.createDrawing({
      name: free,
      kind: part.kind,
      folderId: null,
      library: origin.library || null,
      upstream: origin.upstream || null,
      upstreamVersion: origin.upstream ? upstreamVersion || null : null,
    });
    if (part.kind === 'PcbFootprint' && model !== null) {
      // The library's model becomes a file of the copy, and the copy's body names it (#876, D11): the copy needs nothing from the pack.
      try {
        const stored = await this.files.upload(created.key, model.file, modelFileName(part.footprint.name), { signal });
        if (stored.kind !== 'model') throw new Error(this.lang.t('app.pcbBody3dNotModel'));
        info['body'] = snap.storedBody3d(modelBody(model.model, created.key, stored.id));
      } catch (error) {
        await this.discard(created.key);
        throw error;
      }
    }
    const document =
      part.kind === 'PcbSymbol'
        ? pcb.symbolToDrawing(pcb.partTemplate(template, 'Symbol'), part.symbol, info)
        : pcb.footprintToDrawing(pcb.partTemplate(template, 'Footprint'), part.footprint, info);
    await this.importOrDelete(created, new Blob([writeDocumentDxf(document).data as BlobPart]), { signal, progress });
    return { key: created.key, name: free };
  }

  /**
   * Replaces the content of a copy of the user's with the pack's newer part (#903, D28): the same drawing, so its key, name, library and
   * folder stay. The drawing is taken for editing first (one open elsewhere is refused), a snapshot is made (a failure stops here, with
   * nothing changed), and the new content is imported at the version the drawing stands at.
   */
  async replacePcbPart(
    key: string,
    name: string,
    part: { readonly kind: 'PcbSymbol'; readonly symbol: PackSymbol } | { readonly kind: 'PcbFootprint'; readonly footprint: PackFootprint },
    origin: PartOrigin,
  ): Promise<void> {
    const [{ writeDocumentDxf }, pcb, { newDrawingTemplate }] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-pcb'),
      import('./new-drawing-template'),
    ]);
    const lease = `update-${crypto.randomUUID()}`;
    const held: string[] = [];
    const existing = { key, name };
    await this.hold(existing, lease, held);
    try {
      await this.snapshot(existing, lease, 'app.pcbPartsSnapshot');
      const { version } = await this.stored(key);
      const { upstreamVersion: _version, ...described } = origin;
      const info = Object.fromEntries(Object.entries(described).filter(([, value]) => typeof value === 'string' && value !== ''));
      const template = await newDrawingTemplate();
      const document =
        part.kind === 'PcbSymbol'
          ? pcb.symbolToDrawing(pcb.partTemplate(template, 'Symbol'), part.symbol, info)
          : pcb.footprintToDrawing(pcb.partTemplate(template, 'Footprint'), part.footprint, info);
      await this.imports.import(key, version, new Blob([writeDocumentDxf(document).data as BlobPart]), {});
    } finally {
      await Promise.all(held.map((held) => this.lease(held, lease, 'lease/release').catch(() => undefined)));
    }
  }

  /** Says which version of its origin a copy stands at, after an update from the pack (#903, D28). */
  async setUpstreamVersion(key: string, upstreamVersion: string | null): Promise<void> {
    await firstValueFrom(this.http.put(`/api/mercator/drawings/${encodeURIComponent(key)}/meta`, { upstreamVersion: upstreamVersion ?? '' }));
  }

  /**
   * A new PCB design of `build`'s drawing at the top level (PCB PRD §5.11 I6, an imported design): under `name`, or the first free
   * " (n)" after it among the user's designs. `build` gets the empty drawing template and returns the design made in it. A failed
   * import deletes the drawing it made.
   */
  async makePcbDesign(name: string, build: (template: CadDocument) => CadDocument, options: ImportOptions = {}): Promise<{ key: string; name: string }> {
    const { key, name: free } = await this.storeDesign(name, build, options);
    return { key, name: free };
  }

  private async storeDesign(
    name: string,
    build: (template: CadDocument) => CadDocument,
    { signal, progress }: ImportOptions,
  ): Promise<{ key: string; name: string; version: number; document: CadDocument }> {
    const [{ writeDocumentDxf }, { newDrawingTemplate }, listed] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('./new-drawing-template'),
      firstValueFrom(this.http.get<{ drawings: { name: string }[] }>('/api/mercator/drawings?kind=PcbDesign')),
    ]);
    signal?.throwIfAborted();
    const free = freeName(name, listed.drawings.map((drawing) => drawing.name));
    const document = build(await newDrawingTemplate());
    const created = await this.createDrawing({ name: free, kind: 'PcbDesign', folderId: null });
    const version = await this.importOrDelete(created, new Blob([writeDocumentDxf(document).data as BlobPart]), { signal, progress });
    return { key: created.key, name: free, version, document };
  }

  /**
   * A new PCB design with so many boards (multi-board PRD D29), as "New PCB design" and "New board" would make it. It states its boards at once: its project's
   * page shows them before an editor opened it. The answer has the boards' ids.
   */
  async makeNewDesign(name: string, boards: number): Promise<{ key: string; name: string; boards: readonly number[] }> {
    const { newDesignOf, stateOfNewDesign } = await import('./pcb-part-template');
    const { key, name: free, version, document } = await this.storeDesign(name, await newDesignOf((text) => this.lang.t(text), boards), {});
    const design = stateOfNewDesign(document);
    await this.state(key, { version, design });
    return { key, name: free, boards: design.boards.map(({ id }) => id) };
  }

  /** What a drawing that was just made holds, as its editor states it with a save. One that can't say it is deleted again. */
  private async state(key: string, content: { readonly version: number; readonly links?: readonly unknown[]; readonly design?: StatedDesign }): Promise<void> {
    try {
      await firstValueFrom(this.http.patch(`/api/mercator/drawings/${encodeURIComponent(key)}/content`, content));
    } catch (error) {
      await this.discard(key);
      throw new Error(apiRefusal(error, this.refusalText));
    }
  }

  /**
   * A new drawing for the enclosure of a design (command UI PRD D56): empty, in millimetres at full size, under `name` or the first free " (n)" after it, and
   * in the design's project. A project that takes no more leaves it out of it, which is no reason to have none.
   * It states at once that it shows the design's `boards` (multi-board PRD D29), as copies that were never taken: the editor puts them there when it opens. None
   * of them names the design alone, and then it is the boards of its first implementation.
   */
  async makeEnclosure(name: string, { id: design, boards }: { readonly id: string; readonly boards: readonly number[] }): Promise<{ key: string }> {
    const [{ writeDocumentDxf }, { millimetreDrawing }, { newDrawingTemplate }, listed] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-pcb'),
      import('./new-drawing-template'),
      firstValueFrom(this.http.get<{ drawings: { name: string }[] }>('/api/mercator/drawings?kind=Drawing')),
    ]);
    const document = millimetreDrawing(await newDrawingTemplate());
    const created = await this.createDrawing({ name: freeName(name, listed.drawings.map((drawing) => drawing.name)), folderId: null });
    const version = await this.importOrDelete(created, new Blob([writeDocumentDxf(document).data as BlobPart]), {});
    const link = { sourceId: design, kind: 'reference', sourceModified: new Date(NEVER_COPIED).toISOString(), frozen: false, conflicts: 0 };
    await this.state(created.key, { version, links: boards.length === 0 ? [link] : boards.map((board) => ({ ...link, board })) });
    await firstValueFrom(this.http.post('/api/mercator/projects/beside', { drawing: `drawings/${created.key}`, beside: design })).catch(() => undefined);
    return { key: created.key };
  }

  /** A new drawing at the top level, made on the page, under `name` or the first free " (n)" after it. All of it or nothing. */
  async makeDrawing(name: string, drawing: NewDrawing, options: ImportOptions = {}): Promise<{ key: string; name: string }> {
    const [{ newDrawingTemplate }, listed] = await Promise.all([
      import('./new-drawing-template'),
      firstValueFrom(this.http.get<{ drawings: { name: string }[] }>('/api/mercator/drawings')),
    ]);
    const free = freeName(name, listed.drawings.map((one) => one.name));
    const document = await newDrawingTemplate();
    const created = await this.createDrawing({ name: free, crs: drawing.crs, folderId: null });
    let content: Blob;
    try {
      content = await this.filled(created.key, document, drawing, options.signal);
    } catch (error) {
      await this.discard(created.key);
      throw error;
    }
    await this.importOrDelete(created, content, options);
    return { key: created.key, name: free };
  }

  /** Makes a part of a drawing again: it is taken for editing first, and a snapshot keeps how it was. One that is open elsewhere is refused. */
  async remakeDrawing(existing: { readonly key: string; readonly name: string }, drawing: NewDrawing, snapshot: string, options: ImportOptions = {}): Promise<void> {
    const lease = `remake-${crypto.randomUUID()}`;
    const held: string[] = [];
    await this.hold(existing, lease, held);
    const renewing = setInterval(() => void this.lease(existing.key, lease, 'lease').catch(() => undefined), LEASE_RENEW_MS);
    try {
      await this.snapshot(existing, lease, snapshot);
      options.signal?.throwIfAborted();
      const { document, version } = await this.stored(existing.key);
      await this.imports.import(existing.key, version, await this.filled(existing.key, document, drawing, options.signal), options);
    } finally {
      clearInterval(renewing);
      await Promise.all(held.map((key) => this.lease(key, lease, 'lease/release').catch(() => undefined)));
    }
  }

  private async filled(key: string, document: CadDocument, { picture, fill }: NewDrawing, signal: AbortSignal | undefined): Promise<Blob> {
    const [{ writeDocumentDxf }, { placeImagePlan }] = await Promise.all([import('@mintplayer/mercator-cad'), import('@mintplayer/mercator-snap')]);
    const stored = picture === undefined ? null : await this.files.upload(key, picture.file, picture.name, { signal });
    fill(
      document,
      stored === null
        ? null
        : (layer, matrix) => {
            const file = { id: stored.id, name: stored.name, pixelsWide: stored.width, pixelsHigh: stored.height };
            const placed = placeImagePlan(document, file, { matrix }, document.modelSpace(), (image) => void (image.layer = layer));
            if ('refused' in placed) throw new Error(this.lang.t('app.messageImportFailed'));
          },
    );
    return new Blob([writeDocumentDxf(document).data as BlobPart]);
  }

  /** Deletes a drawing this upload made, when what it was made for failed. */
  async discard(key: string): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/mercator/drawings/${encodeURIComponent(key)}`)).catch(() => undefined);
  }

  private async uploadDrawing(file: File, folderId: string | null, { signal, progress }: UploadOptions): Promise<UploadOutcome> {
    const created = await this.createDrawing({ name: drawingNameOf(file.name), folderId });
    await this.importOrDelete(created, file, { signal, progress });
    return { keys: [created.key], folderId: null };
  }

  /** A survey: its points are read here and put into a new drawing, so one that can't be read leaves no drawing behind (D1). */
  private async uploadSurvey(file: File, folderId: string | null, { signal, progress, libraries, withScans }: UploadOptions, surveys: SurveyUploadService): Promise<UploadOutcome> {
    // The drawing is made in a worker before anything is uploaded: a long list takes seconds, which the row shows.
    const drawing = new SparkProgress([{ key: 'drawing', label: this.lang.t('app.uploadSurveyDrawing'), unit: 'none' }]);
    drawing.start('drawing');
    progress(drawing);
    const { blob, crs, notes, codes, survey, source } = await surveys.drawingOf(file, libraries ?? [], signal, withScans !== true);
    drawing.finish('drawing');
    signal.throwIfAborted();
    const created = await this.createDrawing({ name: drawingNameOf(file.name), crs, folderId });
    await this.importOrDelete(created, blob, { signal, progress });
    // A job goes with its drawing, without its login (field scans PRD D32); the drawing stands when that fails, and the notes say so.
    const notKept = await surveys.keepJob(created.key, file, source);
    return { keys: [created.key], folderId: null, notes: notKept === null ? notes : [...notes, notKept], codes, survey, ...(source === null ? {} : { source }) };
  }

  private async importOrDelete(created: { key: string; version: number }, content: Blob, options: ImportOptions): Promise<number> {
    try {
      return (await this.imports.import(created.key, created.version, content, options)).version;
    } catch (error) {
      await this.discard(created.key);
      throw error;
    }
  }

  /** A new drawing of the caller's, or the API's refusal (a quota, a folder that is gone) as the error's message. */
  private async createDrawing(body: {
    name: string;
    crs?: string;
    kind?: 'StyleDrawing' | 'PcbSymbol' | 'PcbFootprint' | 'PcbDesign';
    folderId?: string | null;
    library?: string | null;
    upstream?: string | null;
    upstreamVersion?: string | null;
  }): Promise<{ key: string; version: number }> {
    try {
      return await firstValueFrom(this.http.post<{ key: string; version: number }>('/api/mercator/drawings', body));
    } catch (error) {
      throw new Error(apiRefusal(error, this.refusalText));
    }
  }
}
