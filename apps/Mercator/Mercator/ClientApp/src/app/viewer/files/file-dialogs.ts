import type { ImageFileAnswer, ImageFileData, ImageManagerAnswer, ImageResidualsAnswer, ImageUse, PdfFileAnswer, PdfFileData } from '@mintplayer/mercator-snap';

// The data and the answers of the file dialogs, by the names the command library expects (`io.dialog({ dialog: 'imageFile' | 'imageResiduals' |
// 'imageManager' | 'pdfFile' | 'pdfLayers' })`, libs/mercator/snap/src/image-commands.ts, sheet-dialogs.ts). Each dialog is a component with
// `open` (a model), the inputs below and an output that emits its answer once, or null when the user gave up.

export type { ImageFileAnswer, ImageFileData, ImageManagerAnswer, ImageResidualsAnswer, ImageUse, PdfFileAnswer, PdfFileData };

/** One point of a placement by points as the library's fit gives it. `ImageResidualsData` of the snap library types them as plain numbers; the fit gives these. */
export interface FitResidual {
  readonly name: string;
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
}

/**
 * What the PDF dialog answers beyond the page itself (`PdfFileAnswer`): the scale of a plan drawn at 1:n that the user typed, and the
 * layers the user switched off. The command may use them as the defaults of its own questions.
 */
export interface PdfFileChoice extends PdfFileAnswer {
  /** The n of 1:n, or null when the user left it. */
  readonly scale: number | null;
  /** The names of the layers switched off. */
  readonly layersOff: readonly string[];
}

/** The `pdfLayers` dialog: the layers of the underlay's PDF and which are off now. Answers the names that are off, or null. */
export interface PdfLayersData {
  readonly layers: readonly string[];
  readonly off: readonly string[];
}
export type PdfLayersAnswer = readonly string[];

/** The `imageManager` dialog needs the drawing's images (`imageList(document)`) and, for the PDFs, how often each file is used. */
export interface ImageManagerInput {
  readonly images: readonly ImageUse[];
  /** File id to the number of underlays that show it. */
  readonly pdfUses: Readonly<Record<string, number>>;
}
