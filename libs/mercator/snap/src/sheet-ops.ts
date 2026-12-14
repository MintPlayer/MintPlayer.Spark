import type { GeoTiffTags, PickedPoint } from '@mintplayer/mercator-underlay';
import type { ImageChange, ImagePlace, UploadedFile } from './image-plans';
import type { PageSetup } from './sheet-plans';
import type { SheetTemplate, TemplateTick } from './sheet-template';
import type { UnderlayChange, UnderlayPlace, UploadedPdf } from './underlay-plans';
import type { ViewChange, ViewPlace, ViewShows, ViewTurn } from './view-plans';

// What the sheet, view, image and underlay commands ask the worker to do (annotation PRD D9, D10, D17, D24, D26; milestones M5, M8,
// M9), as `Modification`'s `sheet`, `view`, `image` and `underlay` kinds. Each is one undoable command. The worker loads what the
// plan names (`SHEET_NEEDS`, `VIEW_NEEDS`, `IMAGE_NEEDS`, `UNDERLAY_NEEDS`) into a `CadDocument`, runs the plan of the same name
// (`sheet-plans.ts`, `view-plans.ts`, `image-plans.ts`, `underlay-plans.ts`) and stores the command it returns.

/** A change of the sheets. A sheet is named by its name. */
export type SheetOp =
  | { readonly op: 'new'; readonly name: string; readonly setup: PageSetup }
  /** A new sheet from a template (D24): its page setup and views at `scale` (1:n; null keeps each view's own); the template's `payload` is pasted into the new paper block. */
  | { readonly op: 'fromTemplate'; readonly template: SheetTemplate; readonly name: string; readonly scale: number | null }
  | { readonly op: 'rename'; readonly name: string; readonly to: string }
  /** A copy with everything on it: the worker calls `copySheetWithContents` once, stores its command and pastes its payload into its `paperBlock`. */
  | { readonly op: 'copy'; readonly name: string; readonly to: string }
  | { readonly op: 'move'; readonly name: string; readonly index: number }
  /** Never the last sheet. */
  | { readonly op: 'delete'; readonly name: string }
  | { readonly op: 'setup'; readonly name: string; readonly changes: Partial<PageSetup> }
  /** The sheet is kept as a template in the style library (D24), without the client's data: the worker calls `sheetTemplateOf` with the lines the user ticked. */
  | { readonly op: 'saveTemplate'; readonly name: string; readonly templateName: string; readonly ticked: readonly TemplateTick[] };

/** A change of the views of a sheet. The views a change is about are the modification's entities (viewports), each on the sheet that holds it; `sheet` is the sheet a new one goes on (null: the current one). */
export type ViewOp =
  | { readonly op: 'add'; readonly sheet: string | null; readonly place: ViewPlace; readonly shows: ViewShows; readonly turn: ViewTurn }
  | { readonly op: 'change'; readonly change: ViewChange }
  | { readonly op: 'delete' }
  /** The frame moves on the paper, its clip shape with it (`moveViewPlan`). */
  | { readonly op: 'move'; readonly by: readonly [number, number] }
  /** A corner dragged: the new frame and the paper point that stays (`resizeViewPlan`); the clip shape is scaled with the frame. */
  | { readonly op: 'resize'; readonly box: readonly [number, number, number, number]; readonly anchor: readonly [number, number] }
  /** A pan or zoom done through the view (`viewThroughPlan`). */
  | { readonly op: 'through'; readonly through: { readonly kind: 'pan'; readonly dx: number; readonly dy: number } | { readonly kind: 'zoom'; readonly factor: number; readonly about: readonly [number, number] } };

/** A way to place an image the app resolved: the matrix, and for a fit the residuals the user saw. */
export interface ImagePlaceAnswer {
  readonly place: ImagePlace;
}

/** A change of images. Changes are about the modification's entities (images). */
export type ImageOp =
  | { readonly op: 'place'; readonly file: UploadedFile; readonly place: ImagePlace }
  | { readonly op: 'change'; readonly change: ImageChange }
  /** The frame round all images, for the drawing. */
  | { readonly op: 'frame'; readonly shown: boolean }
  /** The entities go to the back of their block's order. */
  | { readonly op: 'toBack' };

export type UnderlayOp = { readonly op: 'place'; readonly pdf: UploadedPdf; readonly place: UnderlayPlace } | { readonly op: 'change'; readonly change: UnderlayChange };

export type SheetChange =
  | { readonly kind: 'sheet'; readonly op: SheetOp }
  | { readonly kind: 'view'; readonly op: ViewOp }
  | { readonly kind: 'image'; readonly op: ImageOp }
  | { readonly kind: 'underlay'; readonly op: UnderlayOp };

/** What the image form answers: the uploaded file with what the page found beside it (a world file's text, the GeoTIFF's tags). */
export interface ImageFileAnswer {
  readonly file: UploadedFile;
  readonly worldFile: string | null;
  readonly geoTiff: GeoTiffTags | null;
}

/** What the PDF form answers: the page chosen. */
/** What the PDF form answers: the page chosen, and what else the form asked (the n of a plan drawn at 1:n, the layers switched off). */
export type PdfFileAnswer = UploadedPdf & { readonly scale?: number | null };

/** One point of a fit, as the page returns it (the point picked on the picture, and where it is in the world). */
export type FitPoint = PickedPoint;
