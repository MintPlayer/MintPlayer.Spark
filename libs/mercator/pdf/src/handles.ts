// The small objects a caller holds on to: a layer, an image, a form, a pattern. They are only numbers and facts;
// the writer owns the PDF objects behind them.

/** A layer (an optional content group). Create it with `PdfWriter.addLayer`. */
export class PdfLayer {
  public constructor(
    /** The PDF object number. */
    public readonly num: number,
    public readonly name: string,
    /** Whether the layer is on when the file opens. */
    public readonly visible: boolean,
    /** Whether the layer is printed. */
    public readonly printable: boolean,
    /** Whether a viewer lets the user switch it (Acrobat's lock). */
    public readonly locked: boolean,
    /** A layer this one is shown under in the layers panel; it does not change what is visible. */
    public readonly parent: PdfLayer | null,
    /** A layer that came from another PDF file: its object is written with the imported ones, not by us. */
    public readonly imported: boolean,
  ) {}
}

/** An image that was added to the file once and can be drawn many times. */
export interface PdfImage {
  readonly num: number;
  readonly width: number;
  readonly height: number;
  /** A one-bit stencil painted in the current fill colour. */
  readonly stencil: boolean;
}

/** A form XObject (a drawing made once and placed many times, or a page of another PDF file). */
export interface PdfFormRef {
  readonly num: number;
  /** Size in the units of its own space: the width and the height of its box. */
  readonly width: number;
  readonly height: number;
}

/** A tiling pattern (a hatch, or any cell that repeats). */
export interface PdfPatternRef {
  readonly num: number;
  /** A coloured pattern brings its own colours. An uncoloured one is painted in the colour given when it is selected. */
  readonly coloured: boolean;
}

/** An RGB colour as three numbers from 0 to 255, or a grey as one number from 0 to 255. */
export type Color = readonly [number, number, number] | number;
