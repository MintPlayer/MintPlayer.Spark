// What the worker tells the page about the pictures of a drawing (annotation PRD D17, D26, M8, M9). The worker reads the entities and
// says where each picture lies and how it looks; the page owns the files and the GPU, so it finds the file, opens it and draws it
// (`picture-layer.ts`). Nothing here knows Angular, so the worker and the page share it.

/** The matrix of an affine map: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type PictureMatrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** One IMAGE or PDFUNDERLAY of the drawing, as the drawing code (`drawEntity`) places it. */
export interface PictureItem {
  readonly handle: string;
  /** The cell the entity is saved in, null for one in the session's edit layer. */
  readonly cell: number | null;
  readonly kind: 'image' | 'underlay';
  /** The place among the pictures of its cell or edit layer (the order of the shapes). */
  readonly order: number;
  /** Its own layer and the top-level one (its INSERT's), as the drawing code gives them; both must show for the picture to show. -1 for none. */
  readonly layer: number;
  readonly top: number;
  /** An image: the unit square onto the world, (0, 0) the lower left of the picture. An underlay: the page's units onto the world. */
  readonly matrix: PictureMatrix;
  /** The visible area as flat world x, y pairs, null for the whole picture. */
  readonly clip: readonly number[] | null;
  /** AutoCAD's 0 to 100: 50 and 50 leave an image as it is, fade 0 too. */
  readonly brightness: number;
  readonly contrast: number;
  readonly fade: number;
  /** An image whose paper colour is see-through; a page in one grey scale; a page that adapts to a dark background (the display flags). */
  readonly seeThrough?: boolean;
  readonly monochrome?: boolean;
  readonly adaptToBackground?: boolean;
  /** The drawing's own name for the file: the definition's path (an image) or its file (an underlay). */
  readonly fileName: string;
  /** The file's id in the drawing's files, when Mercator wrote one (`MERCATOR_FILE`); a drawing imported from a DWG has none. */
  readonly fileId: string | null;
  /** An underlay's page, 1-based; 1 for an image. */
  readonly page: number;
  /** An image's size in pixels as the drawing says. */
  readonly pixelsWide: number;
  readonly pixelsHigh: number;
  /** An underlay's page size in page units, when the drawing has it (`MERCATOR_FILE`). */
  readonly pageWidth: number | null;
  readonly pageHeight: number | null;
  /** The names of the PDF layers switched off (`PDFLAYERS`). */
  readonly layersOff: readonly string[];
}

/**
 * The pictures of one cell, or of one layout's edit layer, as the worker last drew them: they replace what the page had of the same
 * scope. A cell that is drawn again and holds none says so with an empty list.
 */
export interface PicturesResponse {
  readonly type: 'pictures';
  /** `c<number>` for a cell, `e<owner>` for an edit layer. */
  readonly scope: string;
  /** The layout's block record (its handle): a sheet's own pictures and model space's are told apart by it. */
  readonly owner: string;
  readonly items: readonly PictureItem[];
}
