import { computed, signal } from '@angular/core';
import {
  chooseFolder,
  downloadFile,
  folderKey,
  folderSupported,
  FolderPermissionError,
  indexedDbHandleStore,
  saveIntoFolder,
  zipOf,
  type DirectoryLike,
  type HandleStore,
} from './image-export-delivery';
import { cameraPicturesOf, DEFAULT_FPS, exportFileNames, exportProblems, safeStem, takesClip, hotspotFraction, insideZone, onlyZones, type ExportProblem } from './image-export-plan';
import type { CameraPicture, CameraPictureAsk, ClipInfo, ImageExportFailure, ImageExportFile, ImageExportJob, ImageExportRequest, ImageExportResponse, ImagePreviewRow } from './image-export-types';
import { ImageJobError, imageFailureOf } from './image-files';
import {
  defaultImageFormat,
  IMAGE_EXPORT_FORMATS,
  imageKey,
  isCursorFormat,
  isSizedFormat,
  isSquareFormat,
  maxSizeOf,
  missingRows,
  rowOf,
  rowsForPreset,
  type ImageExport,
  type ImageExportFormat,
  type ImageExportRow,
  type ImagePoint,
  type ImagePreset,
  type ImageSource,
  type ImageZone,
  type RowImageFormat,
  CAMERA_FRAMES,
  isIn3d,
} from './image-setup';
import type { ImageSetupStore } from './image-setup.store';
import { WEBP_WASM_URL } from './webp-encoders';

// The image export's state and its talk with the drawing's worker (docs/mercator_image_icon_export_PRD.md D3, D7, D11, D12, D18, D19). A plain
// class over signals, like the plot's controller: the viewer makes one beside its worker and gives it to the plot dialog. Every change to an
// export goes through the `ImageSetupStore`, which saves it with the drawing; this keeps only what is not part of the drawing (the choice
// of export, the preview, the run). The pictures of cameras are made here in the page, and go to the worker with the job
// (docs/mercator_3d_views_PRD.md D8).

export interface PreviewRowState extends Omit<ImagePreviewRow, 'frames'> {
  /** Object URLs of the frames: one for a still, the clip's frames for an animated export. */
  readonly urls: readonly string[];
}

export interface ImagePreviewState {
  readonly state: 'idle' | 'busy' | 'ready' | 'failed';
  readonly rows: readonly PreviewRowState[];
  /** The frames per second the preview plays at, when it plays. */
  readonly fps: number | null;
  readonly reason: ImageExportFailure | null;
  readonly message: string | null;
}

export interface ImageRunState {
  readonly state: 'idle' | 'running' | 'done' | 'failed';
  readonly fraction: number;
  readonly reason: ImageExportFailure | null;
  readonly message: string | null;
}

export interface ImageResult {
  readonly files: readonly ImageExportFile[];
  readonly snippet: string | null;
  /** Where the files went: a zip or the file download, or a folder by its name. */
  readonly delivered: 'download' | 'zip' | 'folder' | null;
  readonly folder: string | null;
}

const IDLE_PREVIEW: ImagePreviewState = { state: 'idle', rows: [], fps: null, reason: null, message: null };
const IDLE_RUN: ImageRunState = { state: 'idle', fraction: 0, reason: null, message: null };

export const IMAGE_PREVIEW_DELAY_MS = 350;
/** The most memory the pictures of an export's cameras may take together: one of the largest there is (8192 by 8192), and some beside it. */
export const MAX_PICTURE_BYTES = 400 * 1024 * 1024;

/** The part of the store the export uses, so that a spec gives its own. */
export type ImageSetupSource = Pick<ImageSetupStore, 'zones' | 'cameras' | 'views' | 'exports' | 'zone' | 'camera' | 'export' | 'addExport' | 'changeExport' | 'removeExport'>;

export interface ImageExportControllerOptions {
  /** Sends to the worker; what is in `transfer` moves there instead of being copied. */
  post(request: ImageExportRequest, transfer?: Transferable[]): void;
  readonly store: ImageSetupSource;
  /** The key of the drawing or the project, which a remembered folder is kept by. */
  readonly drawingKey: () => string;
  /** False for a project: it has cameras alone, no lines and no clips. */
  readonly drawing?: boolean;
  /** Makes the pictures of cameras. */
  readonly pictures?: (asks: readonly CameraPictureAsk[], signal: AbortSignal) => Promise<readonly CameraPicture[]>;
  /** The name of a new export, `n` counting from 1. */
  readonly newName?: (n: number) => string;
  readonly previewDelayMs?: number;
  readonly handles?: HandleStore;
  readonly chooseFolder?: () => Promise<DirectoryLike>;
  readonly folderSupported?: boolean;
  readonly download?: (file: Blob, name: string) => void;
  /** The viewer arms a click on the drawing for the hot spot (D7); the point comes back through `hotspotPicked`. */
  readonly pickHotspot?: () => void;
}

export class ImageExportController {
  /** The drawing's clips, as the worker listed them. */
  readonly clips = signal<readonly ClipInfo[]>([]);
  /** The export being edited; null picks the first. */
  readonly selectedId = signal<string | null>(null);
  readonly preview = signal<ImagePreviewState>(IDLE_PREVIEW);
  /** Which frame of a clip the preview shows. */
  readonly frame = signal(0);
  readonly run = signal<ImageRunState>(IDLE_RUN);
  readonly result = signal<ImageResult | null>(null);
  /** The rule a change broke, as the store worded it. */
  readonly error = signal<string | null>(null);
  /** The viewer waits for a click on the drawing. */
  readonly pickingHotspot = signal(false);
  /** The name of the folder this export is remembered to save into. */
  readonly folderName = signal<string | null>(null);

  readonly foldersSupported: boolean;
  /** Whether there is a drawing, with image zones and clips. */
  readonly hasDrawing: boolean;
  /** The formats there can be: without a drawing, not those that take its lines or a clip. */
  readonly formats: readonly ImageExportFormat[];

  private readonly options: ImageExportControllerOptions;
  private readonly handles: HandleStore;
  private previewId = 0;
  private runId = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private player: ReturnType<typeof setInterval> | null = null;
  private opened = false;
  /** The pictures of cameras that are being made, for the preview and for the export. */
  private readonly making: Record<'imagePreview' | 'imageExport', AbortController | null> = { imagePreview: null, imageExport: null };

  constructor(options: ImageExportControllerOptions) {
    this.options = options;
    this.handles = options.handles ?? indexedDbHandleStore();
    this.foldersSupported = options.folderSupported ?? folderSupported();
    this.hasDrawing = options.drawing ?? true;
    this.formats = this.hasDrawing ? IMAGE_EXPORT_FORMATS : IMAGE_EXPORT_FORMATS.filter((format) => !onlyZones(format));
  }

  // ------------------------------------------------------------------------------------------------ what the choices make

  readonly exports = computed(() => this.options.store.exports());
  readonly zones = computed(() => this.options.store.zones());
  readonly cameras = computed(() => this.options.store.cameras());
  readonly views = computed(() => this.options.store.views());

  readonly selected = computed<ImageExport | null>(() => {
    const exports = this.exports();
    const id = this.selectedId();
    return exports.find((exp) => exp.id === id) ?? exports[0] ?? null;
  });

  readonly problems = computed<ExportProblem[]>(() => {
    const exp = this.selected();
    return exp === null ? [] : exportProblems(exp, { zones: this.zones(), cameras: this.cameras(), views: this.views() }, this.clips());
  });

  readonly missingRows = computed<ImageExportRow[]>(() => {
    const exp = this.selected();
    return exp === null ? [] : missingRows(exp, { zones: this.zones(), cameras: this.cameras(), views: this.views() });
  });

  readonly fileNames = computed<string[]>(() => {
    const exp = this.selected();
    return exp === null ? [] : exportFileNames(exp, exp.name, new Map([...this.zones(), ...this.cameras(), ...this.views()].map(({ id, name }) => [id, name])));
  });

  /** The animated formats need a clip to play. */
  readonly clipsAvailable = computed(() => this.clips().length > 0);

  readonly canExport = computed(() => this.selected() !== null && this.problems().length === 0 && this.run().state !== 'running');

  /** The zone a cursor's hot spot is picked in: its largest image's. A camera's picture isn't on the drawing to pick in. */
  hotspotZone(): ImageZone | null {
    const exp = this.selected();
    if (exp === null || !isCursorFormat(exp.format)) return null;
    const row = [...exp.rows].sort((a, b) => b.width - a.width)[0];
    return row?.source.kind === 'zone' ? (this.options.store.zone(row.source.id) ?? null) : null;
  }

  /** What a new export of `format` is made from: the first zone, or else the first camera or view where the format can be made from one. */
  firstSource(format: ImageExportFormat): ImageSource | null {
    const [zone] = this.zones();
    if (zone !== undefined) return { kind: 'zone', id: zone.id };
    if (onlyZones(format)) return null;
    const [[camera], [view]] = [this.cameras(), this.views()];
    if (camera !== undefined) return { kind: 'camera', id: camera.id };
    return view === undefined ? null : { kind: 'view', id: view.id };
  }

  /** One image from `source`, at the size that suits it: a camera's own frame, or a size that fits the format. */
  private rowFrom(format: ImageExportFormat, source: ImageSource): ImageExportRow {
    const camera = source.kind === 'camera' ? this.options.store.camera(source.id) : undefined;
    if (camera !== undefined && !isSquareFormat(format)) return rowOf(format, source, camera.width, camera.height);
    // A view has no frame of its own: it starts with that of a new camera.
    if (source.kind === 'view' && !isSquareFormat(format)) return rowOf(format, source, CAMERA_FRAMES[0].width, CAMERA_FRAMES[0].height);
    return rowOf(format, source, isSizedFormat(format) ? 32 : 256);
  }

  // ------------------------------------------------------------------------------------------------ opening

  /** The dialog opens on the image export: the clips are asked for, the preview made. */
  open(): void {
    this.opened = true;
    this.options.post({ type: 'imageClips' });
    this.run.set(IDLE_RUN);
    void this.loadFolder();
    this.schedulePreview(0);
  }

  close(): void {
    this.opened = false;
    this.cancel();
    this.making.imagePreview?.abort();
    this.clearTimer();
    this.stopPlayer();
    this.setPreview(IDLE_PREVIEW);
    this.pickingHotspot.set(false);
  }

  // ------------------------------------------------------------------------------------------------ exports

  select(id: string): void {
    this.selectedId.set(id);
    this.result.set(null);
    this.error.set(null);
    void this.loadFolder();
    this.schedulePreview(0);
  }

  /**
   * The clip a format starts with: the drawing's first, for every format that plays one. An SVG and a WebP are a still without
   * one, but their names in the list say "animated with a clip", so they start with it too; "None (still image)" makes the still.
   */
  private defaultClip(format: ImageExportFormat): string | null {
    return takesClip(format) ? (this.clips()[0]?.name ?? null) : null;
  }

  /** A new export of `format` from `source`, with `preset`'s sizes when given. Answers false when there is nothing to make it from. */
  create(format: ImageExportFormat, preset?: ImagePreset, source: ImageSource | null = this.firstSource(format)): boolean {
    if (source === null) return false;
    const n = this.exports().length + 1;
    const sizes = preset?.format === format ? rowsForPreset(preset, source) : [this.rowFrom(format, source)];
    const clip = source.kind === 'zone' ? this.defaultClip(format) : null;
    const added = this.options.store.addExport({
      name: this.options.newName?.(n) ?? `Export ${n}`,
      format,
      rows: sizes,
      ...(clip === null ? {} : { clip }),
      ...(isCursorFormat(format) ? { hotspot: { x: 0, y: 0 } } : {}),
    });
    if (typeof added === 'string') {
      this.error.set(added);
      return false;
    }
    this.error.set(null);
    this.select(added.id);
    return true;
  }

  rename(name: string): void {
    this.change({ name: name.trim() === '' ? (this.selected()?.name ?? 'Export') : name.trim() });
  }

  remove(): void {
    const exp = this.selected();
    if (exp === null) return;
    const refusal = this.options.store.removeExport(exp.id);
    if (refusal !== null) this.error.set(refusal);
    else {
      this.selectedId.set(null);
      this.result.set(null);
    }
    this.schedulePreview(0);
  }

  /** Changes the export's format: its rows keep what they are made from and take the sizes and image formats the new one allows. */
  setFormat(format: ImageExportFormat): void {
    const exp = this.selected();
    if (exp === null || exp.format === format) return;
    const cap = maxSizeOf(format);
    const rows = uniqueRows(
      format,
      exp.rows.map(({ source, width, height }) => {
        const side = Math.min(Math.max(width, height), cap);
        return isSquareFormat(format) ? rowOf(format, source, side) : rowOf(format, source, width, height);
      }),
    );
    const wantsClip = takesClip(format) && !rows.some(({ source }) => isIn3d(source));
    this.change({
      format,
      rows,
      clip: wantsClip ? (exp.clip ?? this.defaultClip(format)) : null,
      fps: wantsClip ? exp.fps : null,
      loop: wantsClip ? exp.loop : null,
      matte: format === 'gif' || format === 'jpeg' ? exp.matte : null,
      hotspot: isCursorFormat(format) ? (exp.hotspot ?? { x: 0, y: 0 }) : null,
    });
  }

  /** Replaces the rows with a preset's sizes, all from `source`. */
  applyPreset(preset: ImagePreset, source: ImageSource): void {
    const exp = this.selected();
    if (exp === null) return;
    const cap = maxSizeOf(exp.format);
    this.change({ rows: uniqueRows(exp.format, rowsForPreset(preset, source).map(({ width, height }) => rowOf(exp.format, source, Math.min(width, cap), Math.min(height, cap)))) });
  }

  /** Adds a row from the last row's source: at the first of the usual sizes that isn't there yet, or, after a picture that isn't square, half or twice as large. */
  addRow(): void {
    const exp = this.selected();
    if (exp === null) return;
    const last = exp.rows.at(-1);
    const source = last?.source ?? this.firstSource(exp.format);
    if (source === null) return;
    const cap = maxSizeOf(exp.format);
    const taken = new Set(exp.rows.map((row) => imageKey(exp.format, row)));
    const sizes: (readonly [number, number])[] =
      last === undefined || last.width === last.height
        ? [16, 24, 32, 48, 64, 128, 256, 512, 1024, 2048, 4096].map((side) => [side, side])
        : [1 / 2, 2, 1 / 4, 4, 1 / 8, 8].map((times) => [Math.round(last.width * times), Math.round(last.height * times)]);
    const added = sizes.filter((sides) => Math.min(...sides) >= 1 && Math.max(...sides) <= cap).map(([width, height]) => rowOf(exp.format, source, width, height)).find((row) => !taken.has(imageKey(exp.format, row)));
    if (added !== undefined) this.change({ rows: [...exp.rows, added] });
  }

  changeRow(index: number, patch: Partial<ImageExportRow>): void {
    const exp = this.selected();
    if (exp === null) return;
    this.change({ rows: exp.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  }

  /** A new size for a row: its image format follows the default for the size unless the user chose one (a BMP at 256 is valid, so it stays). */
  setRowSize(index: number, width: number, height = width): void {
    const exp = this.selected();
    const row = exp?.rows[index];
    if (exp === undefined || exp === null || row === undefined || !Number.isFinite(width) || !Number.isFinite(height)) return;
    const wasDefault = row.imageFormat === defaultImageFormat(exp.format, row.width);
    this.changeRow(index, { width: Math.round(width), height: Math.round(height), ...(wasDefault ? { imageFormat: defaultImageFormat(exp.format, Math.round(width)) } : {}) });
  }

  /** Another zone or camera for a row. A camera brings the size of its own frame, and stands still, so a clip that isn't needed goes. */
  setRowSource(index: number, source: ImageSource): void {
    const exp = this.selected();
    const row = exp?.rows[index];
    if (exp === undefined || exp === null || row === undefined) return;
    const camera = source.kind === 'camera' ? this.options.store.camera(source.id) : undefined;
    const size = camera === undefined || isSquareFormat(exp.format) ? {} : { width: camera.width, height: camera.height };
    this.change({
      rows: exp.rows.map((one, i) => (i === index ? { ...one, source, ...size } : one)),
      ...(isIn3d(source) && !onlyZones(exp.format) ? { clip: null } : {}),
    });
  }

  setRowFormat(index: number, imageFormat: RowImageFormat): void {
    this.changeRow(index, { imageFormat });
  }

  removeRow(index: number): void {
    const exp = this.selected();
    if (exp === null) return;
    this.change({ rows: exp.rows.filter((_, i) => i !== index) });
  }

  setClip(clip: string | null): void {
    this.change({ clip });
  }

  setFps(fps: number | null): void {
    this.change({ fps });
  }

  setLoop(loop: boolean | null): void {
    this.change({ loop });
  }

  setMatte(matte: string | null): void {
    this.change({ matte });
  }

  setHotspot(hotspot: ImagePoint | null): void {
    this.change({ hotspot });
  }

  /** The viewer's click on the drawing: the point becomes the hot spot, as a fraction of the zone (D7). A click outside the zone is refused. */
  hotspotPicked(world: ImagePoint | null): void {
    this.pickingHotspot.set(false);
    const zone = this.hotspotZone();
    if (world === null || zone === null) return;
    if (!insideZone(zone, world)) {
      this.error.set('outside');
      return;
    }
    this.error.set(null);
    this.setHotspot(hotspotFraction(zone, world));
  }

  /** Asks the viewer for the click. */
  pickHotspot(): void {
    if (this.hotspotZone() === null || this.options.pickHotspot === undefined) return;
    this.pickingHotspot.set(true);
    this.options.pickHotspot();
  }

  private change(patch: Partial<Omit<ImageExport, 'id'>>): void {
    const exp = this.selected();
    if (exp === null) return;
    const refusal = this.options.store.changeExport(exp.id, patch);
    this.error.set(refusal);
    if (refusal === null) {
      this.result.set(null);
      this.schedulePreview();
    }
  }

  // ------------------------------------------------------------------------------------------------ the preview

  private jobOf(exp: ImageExport, pictures: readonly CameraPicture[]): ImageExportJob {
    return { export: exp, zones: this.zones(), cameras: this.cameras().map(({ id, name }) => ({ id, name })), views: this.views().map(({ id, name }) => ({ id, name })), pictures, stem: safeStem(exp.name), wasmUrl: WEBP_WASM_URL };
  }

  /** Has the pictures of the export's cameras made, when it has any, and sends the job to the worker. */
  private ask(type: 'imagePreview' | 'imageExport', id: number, exp: ImageExport): void {
    this.making[type]?.abort();
    this.making[type] = null;
    const asks = cameraPicturesOf(exp, type === 'imagePreview');
    if (asks.length === 0) {
      this.options.post({ type, id, job: this.jobOf(exp, []) });
      return;
    }
    const stop = (this.making[type] = new AbortController());
    void this.picturesOf(asks, stop.signal).then(
      (pictures) => {
        if (stop.signal.aborted) return;
        // The pictures move to the worker: a large one is not in the memory twice.
        this.options.post({ type, id, job: this.jobOf(exp, pictures) }, pictures.map(({ data }) => data.buffer));
      },
      (error: unknown) => this.handle({ type: 'imageFailed', id, ...imageFailureOf(error, stop.signal) }),
    );
  }

  private async picturesOf(asks: readonly CameraPictureAsk[], signal: AbortSignal): Promise<readonly CameraPicture[]> {
    const bytes = asks.reduce((sum, { width, height }) => sum + width * height * 4, 0);
    if (bytes > MAX_PICTURE_BYTES) throw new ImageJobError('tooLarge', `The pictures of the cameras take ${Math.round(bytes / 1024 / 1024)} MB together.`);
    if (this.options.pictures === undefined) throw new Error('There is nothing here to make a picture in 3D with.');
    return this.options.pictures(asks, signal);
  }

  schedulePreview(delay = this.options.previewDelayMs ?? IMAGE_PREVIEW_DELAY_MS): void {
    this.clearTimer();
    if (!this.opened) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.requestPreview();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The worker stopped: nothing that was asked of it will come. */
  broken(message: string): void {
    const failure = { type: 'imageFailed', cancelled: false, reason: 'other', message } as const;
    if (this.run().state === 'running') this.handle({ ...failure, id: this.runId });
    if (this.preview().state === 'busy') this.preview.update((p) => ({ ...p, state: 'failed', reason: failure.reason, message }));
  }

  /** Asks the worker for every row at 100 %; the worker stops an older preview that is still being made. */
  requestPreview(): void {
    const exp = this.selected();
    if (exp === null || this.problems().length > 0) {
      this.setPreview(IDLE_PREVIEW);
      return;
    }
    const id = ++this.previewId;
    this.preview.update((p) => ({ ...p, state: 'busy', reason: null, message: null }));
    this.ask('imagePreview', id, exp);
  }

  private setPreview(next: ImagePreviewState): void {
    const old = this.preview();
    if (old.rows !== next.rows) for (const row of old.rows) for (const url of row.urls) URL.revokeObjectURL(url);
    this.stopPlayer();
    this.frame.set(0);
    this.preview.set(next);
    if (next.fps !== null && next.rows.some((row) => row.urls.length > 1)) this.startPlayer(next.fps);
  }

  private startPlayer(fps: number): void {
    this.player = setInterval(() => this.frame.update((n) => n + 1), Math.max(16, Math.round(1000 / fps)));
  }

  private stopPlayer(): void {
    if (this.player !== null) clearInterval(this.player);
    this.player = null;
  }

  // ------------------------------------------------------------------------------------------------ the export

  start(): void {
    const exp = this.selected();
    if (exp === null || !this.canExport()) return;
    const id = ++this.runId;
    this.result.set(null);
    this.run.set({ state: 'running', fraction: 0, reason: null, message: null });
    // A preview that is still being made would only slow the export down.
    this.clearTimer();
    if (this.preview().state === 'busy') {
      this.making.imagePreview?.abort();
      this.options.post({ type: 'imageCancel', id: this.previewId });
    }
    this.ask('imageExport', id, exp);
  }

  cancel(): void {
    if (this.run().state !== 'running') return;
    this.making.imageExport?.abort();
    this.options.post({ type: 'imageCancel', id: this.runId });
    this.run.set(IDLE_RUN);
  }

  // ------------------------------------------------------------------------------------------------ the worker's answers

  handle(response: ImageExportResponse): boolean {
    switch (response.type) {
      case 'imageClipList':
        this.clips.set(response.clips);
        this.schedulePreview(0);
        return true;
      case 'imageProgress':
        if (response.id === this.runId && this.run().state === 'running') this.run.update((r) => ({ ...r, fraction: response.fraction }));
        return true;
      case 'imagePreviewed': {
        if (response.id !== this.previewId) return true;
        const rows = response.rows.map(({ frames, ...row }) => ({ ...row, urls: frames.map((blob) => URL.createObjectURL(blob)) }));
        this.setPreview({ state: 'ready', rows, fps: response.fps, reason: null, message: null });
        return true;
      }
      case 'imageDone':
        if (response.id !== this.runId) return true;
        this.run.set({ ...IDLE_RUN, state: 'done', fraction: 1 });
        void this.deliver(response.files, response.snippet);
        return true;
      case 'imageFailed':
        if (response.id === this.runId && this.run().state === 'running') {
          this.run.set(response.cancelled ? IDLE_RUN : { ...IDLE_RUN, state: 'failed', reason: response.reason, message: response.message });
        } else if (response.id === this.previewId && !response.cancelled) {
          this.preview.update((p) => ({ ...p, state: 'failed', reason: response.reason, message: response.message }));
        }
        return true;
    }
  }

  // ------------------------------------------------------------------------------------------------ delivery (D19)

  private key(): string | null {
    const exp = this.selected();
    return exp === null ? null : folderKey(this.options.drawingKey(), exp.id);
  }

  private async loadFolder(): Promise<void> {
    const key = this.key();
    this.folderName.set(null);
    if (key === null || !this.foldersSupported) return;
    const folder = await this.handles.get(key);
    if (this.key() === key) this.folderName.set(folder?.name ?? null);
  }

  /**
   * The files are made: into the remembered folder when the browser still lets it be written to without asking, else as one zip (one file is
   * downloaded as it is). Asking again needs the user's click, and the export ended long after it, so the button is there for that.
   */
  private async deliver(files: readonly ImageExportFile[], snippet: string | null): Promise<void> {
    const exp = this.selected();
    const key = this.key();
    let delivered: ImageResult['delivered'] = null;
    let folderLabel: string | null = null;
    if (key !== null && this.foldersSupported) {
      const folder = await this.handles.get(key);
      if (folder !== null && folder.queryPermission !== undefined && (await folder.queryPermission({ mode: 'readwrite' })) === 'granted') {
        try {
          await saveIntoFolder(folder, files);
          delivered = 'folder';
          folderLabel = folder.name;
        } catch {
          delivered = null;
        }
      }
    }
    if (delivered === null) {
      const download = this.options.download ?? downloadFile;
      if (files.length === 1) {
        download(files[0].blob, files[0].name);
        delivered = 'download';
      } else {
        download(await zipOf(files), `${safeStem(exp?.name ?? 'icons')}.zip`);
        delivered = 'zip';
      }
    }
    this.result.set({ files, snippet, delivered, folder: folderLabel });
  }

  /** One file on its own, from the list of results. */
  downloadOne(file: ImageExportFile): void {
    (this.options.download ?? downloadFile)(file.blob, file.name);
  }

  async downloadZip(): Promise<void> {
    const result = this.result();
    if (result === null) return;
    (this.options.download ?? downloadFile)(await zipOf(result.files), `${safeStem(this.selected()?.name ?? 'icons')}.zip`);
  }

  /** "Save into a folder": the remembered one, or the one the user picks (and it is remembered). */
  async saveToFolder(pick = false): Promise<void> {
    const result = this.result();
    const key = this.key();
    if (result === null || key === null || !this.foldersSupported) return;
    try {
      let folder = pick ? null : await this.handles.get(key);
      if (folder === null) {
        folder = await (this.options.chooseFolder ?? chooseFolder)();
        await this.handles.set(key, folder);
      }
      await saveIntoFolder(folder, result.files);
      this.folderName.set(folder.name);
      this.error.set(null);
      this.result.set({ ...result, delivered: 'folder', folder: folder.name });
    } catch (error) {
      // The picker closed: nothing to say.
      if (error instanceof Error && error.name === 'AbortError') return;
      this.error.set(error instanceof FolderPermissionError ? 'permission' : error instanceof Error ? error.message : String(error));
    }
  }

  async forgetFolder(): Promise<void> {
    const key = this.key();
    if (key === null) return;
    await this.handles.delete(key);
    this.folderName.set(null);
  }

  /** The sizes the clip's frame rate shows in the dialog: the export's, else the default. */
  fpsOf(exp: ImageExport): number {
    return exp.fps ?? DEFAULT_FPS;
  }
}

/** The rows with each image once: the first of two that are the same in `format`. */
function uniqueRows(format: ImageExportFormat, rows: readonly ImageExportRow[]): ImageExportRow[] {
  const taken = new Set<string>();
  return rows.filter((row) => !taken.has(imageKey(format, row)) && taken.add(imageKey(format, row)));
}
