// Page geometry shared by lines, classify and placing (Stage 4 PRD D26).

/** x' = a·x + c·y + e, y' = b·x + d·y + f: the same six numbers as the CAD's `Similarity`. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export type PageRotation = 0 | 90 | 180 | 270;

export interface PdfPageInfo {
  /** 0-based. */
  readonly index: number;
  /** The visible box in user space (the CropBox cut by the MediaBox): [x0, y0, x1, y1]. pdf.js shows no other box. */
  readonly box: readonly [number, number, number, number];
  /** The page's /Rotate, clockwise. */
  readonly rotation: PageRotation;
  /** The page's size after the rotation, in page units (1/72 inch times `userUnit`). */
  readonly width: number;
  readonly height: number;
  /** The page's /UserUnit: 1 unit is `userUnit` / 72 inch. */
  readonly userUnit: number;
}

/** The matrix from the page's user space, moved so that the box's corner is (0, 0), to the page as it is shown (rotation applied), y up. */
export function userToUpright(info: Pick<PdfPageInfo, 'box' | 'rotation'>): Matrix {
  const w = info.box[2] - info.box[0];
  const h = info.box[3] - info.box[1];
  switch (info.rotation) {
    case 90:
      // (x, y) -> (y, w - x)
      return [0, -1, 1, 0, 0, w];
    case 180:
      return [-1, 0, 0, -1, w, h];
    case 270:
      // (x, y) -> (h - y, x)
      return [0, 1, -1, 0, h, 0];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

export function multiply(m: Matrix, n: Matrix): Matrix {
  // m applied after n.
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
