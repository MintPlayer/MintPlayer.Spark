// Scan or drawn? (Stage 4 PRD F6, D26, D27). A page that is one large picture is not drawn by pdf.js: the app asks the server for
// the picture's tiles, which it cuts from the PDF itself. This reads the operator list, so it looks at no pixel.
//
// pdf.js builds the operator list in its own worker and starts decoding each image there, without waiting for it. This function
// decodes nothing and the main thread never sees the pixels, but the worker's decode of a very large scan is not stopped: open
// the document, classify, and destroy it, or let the server classify (it reads the same PDF).
import type { OperatorListLike, OpsTable } from './lines';
import { applyMatrix, multiply as mul, type Matrix, type PdfPageInfo } from './page-geometry';

export interface ClassifyOptions {
  /** The picture must cover this part of the page. Default 0.85. */
  readonly minCoverage?: number;
  /** At most this many painted paths besides the picture (frames, stamps). Default 20. */
  readonly maxOtherPaths?: number;
  /** Other pictures may cover this part of the page together. Default 0.05. */
  readonly maxOtherImages?: number;
}

export interface ScanPicture {
  /** The picture's unit square to the page's user space (box corner = 0, 0, not rotated): where the image is. */
  readonly matrix: Matrix;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  /** 'stencil' is a 1-bit mask painted in the fill colour (a black and white scan); 'image' is any other. The codec is not in the operator list. */
  readonly kind: 'image' | 'stencil';
  /** The part of the page's box that the picture covers, 0 to 1. */
  readonly coverage: number;
}

export type PageClass =
  | { readonly kind: 'scan'; readonly picture: ScanPicture; readonly otherPaths: number }
  | { readonly kind: 'drawn'; readonly reason: 'no-picture' | 'small-picture' | 'other-content' };

/** Classifies a page from its operator list. */
export function classifyOperatorList(
  list: OperatorListLike,
  ops: OpsTable,
  info: Pick<PdfPageInfo, 'box'>,
  options: ClassifyOptions = {},
): PageClass {
  const minCoverage = options.minCoverage ?? 0.85;
  const maxOtherPaths = options.maxOtherPaths ?? 20;
  const maxOtherImages = options.maxOtherImages ?? 0.05;
  const [bx0, by0, bx1, by1] = info.box;
  const pageArea = Math.max(1e-9, (bx1 - bx0) * (by1 - by0));

  const imageOps = new Set([ops['paintImageXObject'], ops['paintInlineImageXObject'], ops['paintJpegXObject']]);
  const maskOps = new Set([ops['paintImageMaskXObject'], ops['paintSolidColorImageMask']]);
  const OP = {
    save: ops['save'],
    restore: ops['restore'],
    transform: ops['transform'],
    path: ops['constructPath'],
    formBegin: ops['paintFormXObjectBegin'],
    formEnd: ops['paintFormXObjectEnd'],
  };

  let ctm: Matrix = [1, 0, 0, 1, -bx0, -by0];
  const stack: Matrix[] = [];
  let best: ScanPicture | null = null;
  let bestArea = 0;
  let otherImageArea = 0;
  let paths = 0;

  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i];
    if (op === OP.save || op === OP.formBegin) {
      stack.push(ctm);
      if (op === OP.formBegin) {
        const m = (list.argsArray[i] as [ArrayLike<number> | null] | null)?.[0];
        if (m) ctm = mul(ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
      }
    } else if (op === OP.restore || op === OP.formEnd) {
      ctm = stack.pop() ?? ctm;
    } else if (op === OP.transform) {
      const m = list.argsArray[i] as ArrayLike<number>;
      ctm = mul(ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
    } else if (op === OP.path) {
      const paintOp = (list.argsArray[i] as [number])[0];
      // 20 to 27 paint; 28 is the end of a path (a clip).
      if (paintOp >= 20 && paintOp <= 27) paths++;
    } else if (imageOps.has(op) || maskOps.has(op)) {
      const args = list.argsArray[i] as unknown[];
      const first = args?.[0];
      let width = 0;
      let height = 0;
      if (imageOps.has(op)) {
        width = Number(args?.[1] ?? (first as { width?: number } | null)?.width ?? 0);
        height = Number(args?.[2] ?? (first as { height?: number } | null)?.height ?? 0);
      } else if (first && typeof first === 'object') {
        width = (first as { width?: number }).width ?? 0;
        height = (first as { height?: number }).height ?? 0;
      }
      const corners = [applyMatrix(ctm, 0, 0), applyMatrix(ctm, 1, 0), applyMatrix(ctm, 1, 1), applyMatrix(ctm, 0, 1)];
      const xs = corners.map((p) => p[0]);
      const ys = corners.map((p) => p[1]);
      const w = bx1 - bx0;
      const h = by1 - by0;
      const ix = Math.max(0, Math.min(w, Math.max(...xs)) - Math.max(0, Math.min(...xs)));
      const iy = Math.max(0, Math.min(h, Math.max(...ys)) - Math.max(0, Math.min(...ys)));
      // The picture's own area: the parallelogram of its matrix, cut to the page by its box.
      const area = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
      const covered = Math.min(area, ix * iy);
      if (covered > bestArea) {
        if (best) otherImageArea += bestArea;
        bestArea = covered;
        best = {
          matrix: ctm,
          pixelWidth: width,
          pixelHeight: height,
          kind: maskOps.has(op) ? 'stencil' : 'image',
          coverage: Math.min(1, covered / pageArea),
        };
      } else {
        otherImageArea += covered;
      }
    }
  }

  if (!best) return { kind: 'drawn', reason: 'no-picture' };
  if (best.coverage < minCoverage) return { kind: 'drawn', reason: 'small-picture' };
  if (paths > maxOtherPaths || otherImageArea / pageArea > maxOtherImages) return { kind: 'drawn', reason: 'other-content' };
  return { kind: 'scan', picture: best, otherPaths: paths };
}
