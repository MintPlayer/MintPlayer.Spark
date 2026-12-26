import type { PlotNotes } from '@mintplayer/mercator-plot/settings';
import type { ImageExport, ImageExportRow, ImageZone } from './image-setup';

// What the image export, the page and the drawing's worker say to each other (docs/mercator_image_icon_export_PRD.md D7, D11, D18,
// D19). Nothing here knows Angular or the DOM, so the page and the worker share it. The page sends the export as the user set it up,
// the zones its rows point at and the pictures of its cameras; the worker reads the drawing itself, as the plot does.

/** A camera's picture that an export needs. */
export interface CameraPictureAsk {
  /** The id of the camera, or of the view. */
  readonly camera: string;
  /** It is a view's (3D views PRD D38). */
  readonly view?: true;
  /** The picture is this much smaller than what it stands for, as in a preview: so is a view's scale. */
  readonly shrunk?: number;
  readonly width: number;
  readonly height: number;
  /** With the room round it that a launcher cuts off (D11). */
  readonly maskable: boolean;
}

export interface CameraPicture extends CameraPictureAsk {
  /** Red, green, blue and alpha a pixel, from the top left. */
  readonly data: Uint8ClampedArray<ArrayBuffer>;
}

/** A clip of the drawing, as the dialog lists it. */
export interface ClipInfo {
  readonly name: string;
  readonly durationS: number;
  readonly loops: boolean;
}

/** Everything an export or a preview needs, besides the drawing. */
export interface ImageExportJob {
  readonly export: ImageExport;
  /** The zones of the drawing: the worker finds each row's zone here, and reports a row whose zone is not. */
  readonly zones: readonly ImageZone[];
  /** The cameras there are, by their names. */
  readonly cameras: readonly { readonly id: string; readonly name: string }[];
  /** The views there are, by their names. */
  readonly views?: readonly { readonly id: string; readonly name: string }[];
  /** The pictures of the rows that are made by a camera or of a view: `cameraPicturesOf` says which. */
  readonly pictures: readonly CameraPicture[];
  /** The base of the file names. */
  readonly stem: string;
  /** Where `webp_enc.wasm` is served from, for a browser that cannot encode WebP; null leaves WebP to the browser. */
  readonly wasmUrl: string | null;
}

/** A file an export made. */
export interface ImageExportFile {
  readonly name: string;
  readonly blob: Blob;
}

/** Why an export cannot be made, so that the page words it. */
export type ImageExportFailure = 'missingZone' | 'missingCamera' | 'missingView' | 'cameraStill' | 'noRows' | 'noClip' | 'tooLarge' | 'webp' | 'other';

/** One row of a preview: the picture at its own size (`previewSizeOf`), and for a clip the frames in order. */
export interface ImagePreviewRow extends Pick<ImageExportRow, 'width' | 'height' | 'source'> {
  readonly frames: readonly Blob[];
}

// ------------------------------------------------------------------------------------------------ page to worker

export type ImageExportRequest =
  /** Asks for the drawing's clips. */
  | { type: 'imageClips' }
  | { type: 'imagePreview'; id: number; job: ImageExportJob }
  | { type: 'imageExport'; id: number; job: ImageExportJob }
  | { type: 'imageCancel'; id: number };

// ------------------------------------------------------------------------------------------------ worker to page

export type ImageExportResponse =
  | { type: 'imageClipList'; clips: readonly ClipInfo[] }
  | { type: 'imageProgress'; id: number; fraction: number; done: number; total: number }
  | { type: 'imagePreviewed'; id: number; rows: readonly ImagePreviewRow[]; fps: number | null }
  | { type: 'imageDone'; id: number; files: readonly ImageExportFile[]; snippet: string | null; notes: PlotNotes }
  | { type: 'imageFailed'; id: number; cancelled: boolean; reason: ImageExportFailure; message: string };

export const IMAGE_REQUEST_TYPES: ReadonlySet<string> = new Set(['imageClips', 'imagePreview', 'imageExport', 'imageCancel']);

export const isImageExportRequest = (message: { type: string }): message is ImageExportRequest => IMAGE_REQUEST_TYPES.has(message.type);
