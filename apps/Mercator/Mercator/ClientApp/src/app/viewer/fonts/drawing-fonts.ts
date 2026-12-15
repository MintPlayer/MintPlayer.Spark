import { createFontSet, createTextEngine, type FontRequest, type FontSet, type ReplacedFont, type TextEngine, type UserFont } from '@mintplayer/mercator-text';
import { relayoutOnFonts } from '@mintplayer/mercator-render';

// The fonts of a drawing in a worker (annotation PRD D2, M2): the library's font set over a loader that fetches the app's own
// font files, and the text engine that lays texts out with it. Nothing is fetched until a text asks for a font (D2: "downloaded
// only when a drawing needs them"), and a text drawn with a stand-in is drawn again when its font arrives.

/** Where the users' own fonts come from. Empty for now: the server's endpoints for them are being built. */
export interface UserFontSource {
  list(): Promise<readonly UserFont[]>;
}

/** The source of this version: no user fonts. */
export const NO_USER_FONTS: UserFontSource = { list: async () => [] };

/** The folder the fonts are served from (`public/fonts`, below the app's base). */
export const FONTS_URL = '/fonts';

/**
 * Fetches a font file by the id the library gives (`liberation/LiberationSans-Bold.ttf`). The browser's HTTP cache keeps it between
 * visits: the files are static and versioned by the app's build, so they do not go through the drawing's own cache, which is
 * emptied for every generation of a drawing.
 */
export async function fetchFont(id: string, fetcher: typeof fetch = fetch): Promise<Uint8Array> {
  const response = await fetcher(`${FONTS_URL}/${id.split('/').map(encodeURIComponent).join('/')}`);
  if (!response.ok) throw new Error(`The font ${id} answered ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The fonts a worker draws with, and what waits for them. */
export interface DrawingFonts {
  readonly set: FontSet;
  readonly engine: TextEngine;
  /** What the drawing asked for and got another font for. */
  replaced(): readonly ReplacedFont[];
  /** Resolves when no font is loading any more; a plot or a raster waits for this before it draws (D2). */
  settled(): Promise<void>;
  /** How many fonts have arrived so far: a number that moves when texts must be laid out again. */
  readonly arrived: number;
  /** Calls `listener` once after the changes of a tick when fonts arrived. Returns how to stop. */
  onArrived(listener: () => void): () => void;
  /** Asks the font set to load what these requests need, and waits for it. */
  ready(requests: Iterable<FontRequest>): Promise<void>;
}

/** The fonts of one drawing. `load` is how a file is fetched (the tests give their own). */
export function createDrawingFonts(userFonts: readonly UserFont[] = [], load: (id: string) => Promise<Uint8Array> = fetchFont): DrawingFonts {
  let loading = 0;
  let arrived = 0;
  const waiting: (() => void)[] = [];
  const loader = async (id: string): Promise<Uint8Array> => {
    loading++;
    try {
      return await load(id);
    } finally {
      loading--;
      if (loading === 0) for (const done of waiting.splice(0)) done();
    }
  };
  const set = createFontSet(loader, userFonts);
  const stop = set.onChange(() => arrived++);
  void stop;
  return {
    set,
    engine: createTextEngine(set),
    replaced: () => set.replaced,
    settled: () =>
      new Promise<void>((resolve) => {
        // A load that starts in the same tick is part of the wait: look again after one.
        queueMicrotask(() => (loading === 0 ? resolve() : waiting.push(resolve)));
      }),
    get arrived() {
      return arrived;
    },
    onArrived: (listener) => relayoutOnFonts(set, listener),
    ready: (requests) => set.ready(requests),
  };
}

// The worker's one set: a worker holds one drawing at a time, and the places that draw, measure or snap texts take the engine from here.
let shared: DrawingFonts | null = null;

/** Starts the fonts of the drawing that is being opened. The old set is dropped: what it replaced belongs to the old drawing. */
export function openDrawingFonts(userFonts: readonly UserFont[] = []): DrawingFonts {
  shared = createDrawingFonts(userFonts);
  return shared;
}

/** The worker's fonts; one is made without user fonts when no drawing opened any. */
export function workerFonts(): DrawingFonts {
  shared ??= createDrawingFonts();
  return shared;
}

/** The options every place that draws, measures or snaps texts is given (`DrawContext`, `buildScene`, `CellSceneBuilder`). */
export const textOptions = (): { readonly text: TextEngine } => ({ text: workerFonts().engine });
