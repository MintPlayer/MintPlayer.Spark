import { HttpErrorResponse } from '@angular/common/http';
import type { PackFootprint, PackSymbol } from '@mintplayer/mercator-pcb';
import { describeSparkError, type SparkLanguageService } from '@mintplayer/ng-spark/services';
import { recordsOfDrawing } from '../import/drawing-records';
import { refusalText, type Refusal } from '../import/refusal';

// A user's symbols and footprints as the component editor reads them (docs/mercator_pcb_PRD.md §5.4 L7): a drawing's records, read
// into a document, and the part read back from it (`drawingToSymbol`, `drawingToFootprint`). The CAD and PCB libraries load on the
// first part: they are not in the app's first bundle.

/**
 * A failure as the user reads it, in their language: Mercator's own refusal (`{ code, args, message }`, D19), Spark's envelope
 * (`describeSparkError`), or the error's own message. An HTTP error is not an `Error`, so it read "[object Object]" (found by hand,
 * PCB PRD §5.4 L7, 2026-12-17).
 */
export function failureText(error: unknown, lang: SparkLanguageService): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as { message?: unknown } | null;
    if (body !== null && typeof body === 'object' && typeof body.message === 'string' && body.message !== '') return refusalText(body as Refusal, (key, fallback) => lang.t(key, fallback));
    return describeSparkError(error, lang, error.message);
  }
  return error instanceof Error ? error.message : String(error);
}

/** A symbol or footprint drawing of the user's, as the drawing list gives it. */
export interface ListedPart {
  readonly key: string;
  readonly name: string;
  /** When the drawing was last changed (ISO 8601): a later one than a design's copy is a newer library version (PCB PRD §5.5 C9). */
  readonly modifiedAt?: string;
}

/** A part drawing's kind, as the server's drawing kind says it. */
export type PartDrawingKind = 'PcbSymbol' | 'PcbFootprint';

/**
 * The drawing key of a reference to a drawing. A component names its parts by the drawing's document id, `Drawings/<key>`, and
 * the drawing API by its key.
 */
export const partKey = (id: string): string => id.slice(id.lastIndexOf('/') + 1);

/** The document id a component's reference names a part drawing by. */
export const partId = (key: string): string => `Drawings/${key}`;

/** The user's parts of a kind, by name. */
export async function listParts(kind: PartDrawingKind): Promise<ListedPart[]> {
  const response = await fetch(`/api/mercator/drawings?kind=${kind}`);
  if (!response.ok) throw new Error(`The ${kind} list answered ${response.status}.`);
  const { drawings } = (await response.json()) as { drawings: ListedPart[] };
  return [...drawings].sort((a, b) => a.name.localeCompare(b.name));
}

/** The symbol a symbol drawing holds. */
export async function readSymbol(id: string, name: string): Promise<PackSymbol> {
  const [{ fromRecords }, { drawingToSymbol }, { records }] = await Promise.all([import('@mintplayer/mercator-cad'), import('@mintplayer/mercator-pcb'), recordsOfDrawing(partKey(id))]);
  return drawingToSymbol(fromRecords(records), name).symbol;
}

/** The footprint a footprint drawing holds. */
export async function readFootprint(id: string, name: string): Promise<PackFootprint> {
  const [{ fromRecords }, { drawingToFootprint }, { records }] = await Promise.all([import('@mintplayer/mercator-cad'), import('@mintplayer/mercator-pcb'), recordsOfDrawing(partKey(id))]);
  return drawingToFootprint(fromRecords(records), name).footprint;
}
