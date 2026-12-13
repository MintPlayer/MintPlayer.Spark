// Uploading a library that is already there (docs/mercator_library_update_PRD.md D8): what the upload asks, what the answer
// can be, and what the result says. The pure parts; the service does the work and the dialog (library/) asks.

/** A style drawing the file would replace: its name, and the items it holds that the file does not. */
export interface ReplacedLibrary {
  readonly key: string;
  readonly name: string;
  /** The names of the items the file does not hold: they stay, or go with the tick. */
  readonly absent: readonly string[];
  /** Another style drawing of the user's has the name too: this one is the newest (the dialog says so). */
  readonly duplicates: boolean;
}

/** The question of one file: asked once, naming every library the file would replace. */
export interface LibraryQuestion {
  readonly file: string;
  readonly libraries: readonly ReplacedLibrary[];
}

/** Replace the libraries, keep both (the new ones get a free name), or stop. */
export type LibraryChoice = { readonly action: 'replace'; readonly remove: boolean } | { readonly action: 'both' } | { readonly action: 'cancel' };

/** What a library's upload did to the items: the result the user is told. */
export interface LibrarySummary {
  readonly renewed: number;
  readonly added: number;
  readonly kept: number;
  readonly removed: number;
  /** The items of the file Mercator refused (`group/name`), and those it could not name. */
  readonly refused: readonly string[];
}

/** The summaries of the groups of a file, added up. */
export function sumSummaries(parts: readonly LibrarySummary[]): LibrarySummary {
  return {
    renewed: parts.reduce((sum, part) => sum + part.renewed, 0),
    added: parts.reduce((sum, part) => sum + part.added, 0),
    kept: parts.reduce((sum, part) => sum + part.kept, 0),
    removed: parts.reduce((sum, part) => sum + part.removed, 0),
    refused: parts.flatMap((part) => part.refused),
  };
}

/** A style drawing as the list answers it. */
export interface ListedStyleDrawing {
  readonly key: string;
  readonly name: string;
  readonly modifiedAt?: string;
}

/** The style drawing a group's name finds among the user's: the same name, ignoring case; the newest of several. Null for none. */
export function drawingNamed(name: string, drawings: readonly ListedStyleDrawing[]): { drawing: ListedStyleDrawing; duplicates: boolean } | null {
  const wanted = name.trim().toLowerCase();
  const same = drawings.filter((drawing) => typeof drawing.name === 'string' && drawing.name.trim().toLowerCase() === wanted);
  if (same.length === 0) return null;
  const newest = same.reduce((best, drawing) => ((drawing.modifiedAt ?? '') > (best.modifiedAt ?? '') ? drawing : best));
  return { drawing: newest, duplicates: same.length > 1 };
}

