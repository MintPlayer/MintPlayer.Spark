// What Mercator's server says about the pictures and PDFs of a drawing and about the account's own fonts and pen tables
// (annotation PRD D17, D25, D26, D27; `Endpoints/MercatorEndpoints.cs`, `DrawingFileService.cs`, `TileService.cs`).

/**
 * A file of a drawing: a picture, a PDF, a footprint's 3D model (PCB PRD §5.10 T5), or the Trimble job its points were read from, kept
 * without its login and properties (docs/mercator_field_scans_PRD.md D32), or the JobXML they were read from, kept without what could be
 * personal (docs/mercator_field_notes_PRD.md D53). The server reads the kind from the bytes.
 */
export type DrawingFileKind = 'image' | 'pdf' | 'model' | 'job' | 'jobxml';

export interface DrawingFileInfo {
  /** The file's key in the drawing (32 hex characters); the drawing refers to it by this (`MERCATOR_FILE`'s `fileId`). */
  readonly id: string;
  readonly name: string;
  readonly kind: DrawingFileKind;
  readonly contentType: string;
  readonly bytes: number;
  readonly sha256: string;
  /** The pixels of a picture; a PDF has none here (its page sizes are read from the file). */
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
  /**
   * The source it is a version of (docs/mercator_field_notes_PRD.md D42): a kept job, and the photographs of its folder. Null for a file of
   * no source. A drawing's points name their job by it, never by its name.
   */
  readonly source: string | null;
  /** The URL the stored file is downloaded from, byte for byte as it was sent (D25). */
  readonly download: string;
}

export interface DrawingFileList {
  readonly files: readonly DrawingFileInfo[];
  /** What all the account's drawings and files take, and the most they may. */
  readonly storageBytes: number;
  readonly maxStorageBytes: number;
}

/** The states of a page's tiles on the server (`TileStates`). */
export type TileState = 'none' | 'queued' | 'running' | 'ready' | 'failed' | 'unsupported' | 'toolarge' | 'notapicture' | 'small' | 'nospace' | 'nosuchpage';

/** One level of the server's pyramid: `scale` is 1 for the full size, 2 for half, 4 for a quarter. */
export interface TileLevelInfo {
  readonly level: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
}

/** Where the picture of a scanned PDF page lies on the page, in the page's own units (points). */
export interface PdfPicturePlacement {
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly rotation: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TileManifest {
  readonly state: TileState;
  readonly reason: string | null;
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly format: string;
  readonly levels: readonly TileLevelInfo[];
  /** 0 to 1, how far the server is with making them. */
  readonly progress: number;
  readonly rowsRead: number;
  readonly rows: number;
  readonly tilesWritten: number;
  readonly tilesTotal: number;
  /** EXIF orientation 1 to 8 of the picture, as the tiles are stored. */
  readonly orientation: number;
  readonly placement: PdfPicturePlacement | null;
  readonly pages: number | null;
  /** The URL of a tile, with `{level}`, `{x}` and `{y}` to fill in. */
  readonly tileUrl: string;
}

/** What the server keeps of the account's own: a font, an SHX font, or a CTB or STB pen table. */
export type AssetKind = 'font' | 'shx' | 'ctb' | 'stb';

export interface AccountAsset {
  readonly id: string;
  readonly name: string;
  readonly kind: AssetKind;
  readonly bytes: number;
  readonly sha256: string;
  readonly createdAt: string;
  readonly download: string;
}

export interface AccountAssetList {
  readonly assets: readonly AccountAsset[];
  readonly storageBytes: number;
  readonly maxStorageBytes: number;
}

/** A picture's pixels above which the server's tiles are used and below which the browser cuts it (D27: "about 10 megapixels"). */
export const LOCAL_CUT_PIXELS = 10_000_000;

/** The URL of the API of one drawing's files. */
export const filesUrl = (drawingKey: string): string => `/api/mercator/drawings/${encodeURIComponent(drawingKey)}/files`;

/** A call of the files API that failed: `message` is the sentence in the user's language, `code` the server's code (`tiles.disk`, `quota.storage`) when it gave one. */
export class FileError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'FileError';
  }
}
