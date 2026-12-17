import { CAP_HEIGHT_UNITS } from './metrics';
import { createStrokeFont } from './newstroke';
import { sha256Hex } from './sha256';
import { createShxFont, readShx } from './shx';
import { STROKE_TEXT } from './stroke-text';
import { createTrueTypeFont, ownCapHeight } from './truetype-font';
import type { Font, FontRequest, FontSet, ReplacedFont } from './types';

/** Gives the bytes of a font file by its id: `liberation/LiberationSans-Bold.ttf`, relative to the app's `fonts` folder. */
export type FontLoader = (id: string) => Promise<Uint8Array>;

/** A font the user loaded: the file's name (`verdana.ttf`, `txt.shx`) and its bytes. */
export interface UserFont {
  name: string;
  bytes: Uint8Array;
}

type Family = 'sans' | 'serif' | 'mono' | 'carlito';

interface FamilyInfo {
  display: string;
  standIn: string;
  folder: string;
  file: string;
  /** The cap height of the font that this family stands in for by default. */
  cap: number;
}

const FAMILIES: Record<Family, FamilyInfo> = {
  sans: { display: 'Liberation Sans', standIn: 'liberation-sans', folder: 'liberation', file: 'LiberationSans', cap: CAP_HEIGHT_UNITS.arial },
  serif: { display: 'Liberation Serif', standIn: 'liberation-serif', folder: 'liberation', file: 'LiberationSerif', cap: CAP_HEIGHT_UNITS.timesNewRoman },
  mono: { display: 'Liberation Mono', standIn: 'liberation-mono', folder: 'liberation', file: 'LiberationMono', cap: CAP_HEIGHT_UNITS.courierNew },
  carlito: { display: 'Carlito', standIn: 'carlito', folder: 'carlito', file: 'Carlito', cap: CAP_HEIGHT_UNITS.calibri },
};

/** A typeface with the same widths as a free font, and the cap height that a text in it is measured by. */
interface KnownTypeface {
  family: Family;
  display: string;
  cap: number;
  /** Typeface names, and the stems of its files in the order regular, bold, italic, bold italic. */
  names: string[];
  files: [string, string, string, string];
}

const SAME_WIDTHS: KnownTypeface[] = [
  { family: 'sans', display: 'Arial', cap: CAP_HEIGHT_UNITS.arial, names: ['arial', 'arialmt', 'helvetica'], files: ['arial', 'arialbd', 'ariali', 'arialbi'] },
  { family: 'serif', display: 'Times New Roman', cap: CAP_HEIGHT_UNITS.timesNewRoman, names: ['timesnewroman', 'timesnewromanps', 'timesnewromanpsmt', 'times'], files: ['times', 'timesbd', 'timesi', 'timesbi'] },
  { family: 'mono', display: 'Courier New', cap: CAP_HEIGHT_UNITS.courierNew, names: ['couriernew', 'couriernewps', 'couriernewpsmt', 'courier'], files: ['cour', 'courbd', 'couri', 'courbi'] },
  { family: 'carlito', display: 'Calibri', cap: CAP_HEIGHT_UNITS.calibri, names: ['calibri'], files: ['calibri', 'calibrib', 'calibrii', 'calibriz'] },
];

/** Typefaces without a free font of the same widths: Liberation Sans stands in, at their own cap height. */
const OTHER_CAPS: Record<string, number> = {
  verdana: CAP_HEIGHT_UNITS.verdana,
  tahoma: CAP_HEIGHT_UNITS.tahoma,
};

/** The names of AutoCAD's own shape fonts without their extension: these are stroke fonts, whatever else they look like. */
const SHX_NAMES = new Set([
  'txt', 'simplex', 'romans', 'romanc', 'romand', 'romant', 'monotxt', 'complex', 'italic', 'italicc', 'italict', 'iso', 'iso3098', 'isocp', 'isocp2', 'isocp3',
  'isocpeur', 'isocpeur-i', 'isoct', 'isoct2', 'isoct3', 'scripts', 'scriptc', 'greeks', 'greekc', 'gothice', 'gothicg', 'gothici', 'syastro', 'symap', 'symath',
  'symeteo', 'symusic', 'sasf', 'gdt', 'ltypeshp', 'whgdtxt', 'vertical', 'bigfont', 'gbcbig', 'extfont', 'extfont2', 'unifont',
]);

/** The font name (a text style's file) that asks for Newstroke itself, as KiCad's own text uses it (#883, followups PRD D16). */
export const NEWSTROKE_FONT = 'Newstroke';
const NEWSTROKE_NAME = 'newstroke';

const LEANING_SHX = new Set(['italic', 'italicc', 'italict']);

/** Lower case, no folders, no extension, no spaces or dashes. */
function stemOf(name: string): { stem: string; extension: string } {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  const extension = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  const bare = dot > 0 && /^[a-z0-9]{2,4}$/i.test(extension) ? base.slice(0, dot) : base;
  return { stem: bare.toLowerCase().replace(/[\s_-]+/g, ''), extension: dot > 0 && /^[a-z0-9]{2,4}$/i.test(extension) ? extension : '' };
}

/** What a request resolves to, before anything is loaded. */
type Plan =
  | { kind: 'stroke'; key: string; stroke: 'txt' | 'italic'; asked: string }
  /** Newstroke asked for by its own name (#883): the font itself, so nothing is replaced and nothing is reported. */
  | { kind: 'newstroke'; key: string; asked: string }
  | { kind: 'standin'; key: string; family: Family; bold: boolean; italic: boolean; cap: number; asked: string; sameWidths: boolean };

const styleSuffix = (bold: boolean, italic: boolean): string => (bold && italic ? 'BoldItalic' : bold ? 'Bold' : italic ? 'Italic' : 'Regular');

const guessFamily = (stem: string): Family => {
  if (/mono|consol|courier|console|typewriter|lucidaconsole/.test(stem)) return 'mono';
  if (/serif/.test(stem) && !/sans/.test(stem)) return 'serif';
  if (/georgia|cambria|garamond|palatino|bookman|century|minion|baskerville|didot|constantia|rockwell/.test(stem)) return 'serif';
  return 'sans';
};

/** Works out what a request means; nothing is loaded here. */
function plan(request: FontRequest): Plan {
  const { stem: rawStem, extension } = stemOf(request.name);
  let bold = request.bold === true;
  let italic = request.italic === true;
  const shxLike = extension === 'shx' || (request.bigFont !== undefined && request.bigFont !== '') || (extension === '' && SHX_NAMES.has(rawStem));
  if (rawStem === NEWSTROKE_NAME && !shxLike) return { kind: 'newstroke', key: 'newstroke', asked: request.name };
  if (rawStem === '' || shxLike) {
    // A style without a font is AutoCAD's own `txt`.
    const stroke = LEANING_SHX.has(rawStem) ? 'italic' : 'txt';
    return { kind: 'stroke', key: `shx|${rawStem}|${request.bigFont ?? ''}`, stroke, asked: request.name === '' ? 'txt' : request.name };
  }
  let stem = rawStem;
  // `Arial Bold`, `Arial-BoldItalic`: the style is part of the name.
  if (/bolditalic|boldoblique/.test(stem)) {
    bold = true;
    italic = true;
    stem = stem.replace(/bolditalic|boldoblique/, '');
  } else {
    if (/bold$/.test(stem)) {
      bold = true;
      stem = stem.slice(0, -4);
    }
    if (/(italic|oblique)$/.test(stem)) {
      italic = true;
      stem = stem.replace(/(italic|oblique)$/, '');
    }
  }
  for (const known of SAME_WIDTHS) {
    const fileIndex = known.files.indexOf(stem);
    if (fileIndex >= 0) {
      bold = bold || fileIndex === 1 || fileIndex === 3;
      italic = italic || fileIndex === 2 || fileIndex === 3;
      return { kind: 'standin', key: `${known.family}|${bold}|${italic}|${known.cap}`, family: known.family, bold, italic, cap: known.cap, asked: request.name, sameWidths: true };
    }
    if (known.names.includes(stem)) {
      return { kind: 'standin', key: `${known.family}|${bold}|${italic}|${known.cap}`, family: known.family, bold, italic, cap: known.cap, asked: request.name, sameWidths: true };
    }
  }
  // Every other typeface: its letters will not have its widths.
  const family = guessFamily(stem);
  const cap = OTHER_CAPS[stem.replace(/(bd|b|i|z|bi)$/, '')] ?? OTHER_CAPS[stem] ?? FAMILIES[family].cap;
  return { kind: 'standin', key: `${family}|${bold}|${italic}|${cap}`, family, bold, italic, cap, asked: request.name, sameWidths: false };
}

/** The stems under which a user's file may be named for a request: `verdana`, then `verdanabd` for bold, and so on. */
function userStems(request: FontRequest): string[] {
  const { stem } = stemOf(request.name);
  const bold = request.bold === true;
  const italic = request.italic === true;
  if (bold && italic) return [`${stem}bi`, `${stem}z`, `${stem}bolditalic`, stem];
  if (bold) return [`${stem}bd`, `${stem}b`, `${stem}bold`, stem];
  if (italic) return [`${stem}i`, `${stem}italic`, stem];
  return [stem];
}

/**
 * The fonts of a drawing (annotation PRD D2): a font the user loaded, else a free font with the asked one's widths, else a stroke
 * font. `loader` gives the free fonts' files (the library fetches nothing), `userFonts` are files the user loaded. Works in a
 * worker and in Node.
 */
export function createFontSet(loader: FontLoader, userFonts: readonly UserFont[] = []): FontSet {
  const listeners = new Set<() => void>();
  const replaced: ReplacedFont[] = [];
  const noteReplaced = (r: ReplacedFont): void => {
    if (!replaced.some((x) => x.asked === r.asked && x.used === r.used)) replaced.push(r);
  };
  const strokeFonts = new Map<string, Font>();
  const strokeFont = (kind: 'txt' | 'italic'): Font => {
    let f = strokeFonts.get(kind);
    if (f === undefined) {
      const look = STROKE_TEXT[kind];
      f = createStrokeFont({ id: `newstroke-${kind}`, name: 'Newstroke', widthFactor: look.widthFactor, numberFactor: look.numberFactor, oblique: look.oblique });
      strokeFonts.set(kind, f);
    }
    return f;
  };

  let own: Font | undefined;
  /** Newstroke as it is, at its own widths: not tuned to a program's `txt`. */
  const newstrokeFont = (): Font => (own ??= createStrokeFont({ id: 'newstroke', name: 'Newstroke', widthFactor: 1, oblique: 0 }));

  const users = new Map<string, UserFont>();
  for (const u of userFonts) users.set(stemOf(u.name).stem, u);
  const userCache = new Map<UserFont, Font | null>();
  const userFontFor = (request: FontRequest): Font | undefined => {
    for (const stem of userStems(request)) {
      const user = users.get(stem);
      if (user === undefined) continue;
      let font = userCache.get(user);
      if (font === undefined) {
        try {
          const id = `user:${sha256Hex(user.bytes)}`;
          font = /\.shx$/i.test(user.name)
            ? createShxFont(readShx(user.bytes), { id, name: user.name })
            : createTrueTypeFont(user.bytes, { id, name: user.name.replace(/\.[^.]+$/, '') });
        } catch {
          font = null;
        }
        userCache.set(user, font);
      }
      if (font !== null) return font;
    }
    return undefined;
  };

  // The free fonts: one load per file, one Font per file and cap height.
  const bytesOf = new Map<string, Promise<Uint8Array>>();
  const standIns = new Map<string, Font | null>();
  const loading = new Map<string, Promise<void>>();
  const fileOf = (p: Extract<Plan, { kind: 'standin' }>): string => {
    const f = FAMILIES[p.family];
    return `${f.folder}/${f.file}-${styleSuffix(p.bold, p.italic)}.ttf`;
  };
  const fontId = (p: Extract<Plan, { kind: 'standin' }>): string => {
    const f = FAMILIES[p.family];
    const style = p.bold && p.italic ? 'bold-italic' : p.bold ? 'bold' : p.italic ? 'italic' : 'regular';
    return `${f.standIn}-${style}${p.cap === f.cap ? '' : `@${p.cap}`}`;
  };
  const load = (p: Extract<Plan, { kind: 'standin' }>): Promise<void> => {
    let pending = loading.get(p.key);
    if (pending !== undefined) return pending;
    const file = fileOf(p);
    let bytes = bytesOf.get(file);
    if (bytes === undefined) {
      bytes = Promise.resolve().then(() => loader(file));
      bytesOf.set(file, bytes);
    }
    pending = bytes.then(
      (data) => {
        try {
          const f = FAMILIES[p.family];
          standIns.set(p.key, createTrueTypeFont(data, { id: fontId(p), name: `${f.display}${p.bold || p.italic ? ' ' + styleSuffix(p.bold, p.italic).replace('BoldItalic', 'Bold Italic') : ''}`, capHeightUnits: p.cap }));
        } catch {
          standIns.set(p.key, null);
        }
      },
      () => {
        standIns.set(p.key, null);
      },
    ).then(() => {
      for (const l of [...listeners]) l();
    });
    loading.set(p.key, pending);
    return pending;
  };

  const resolve = (request: FontRequest): Font => {
    const user = userFontFor(request);
    if (user !== undefined) return user;
    const p = plan(request);
    if (p.kind === 'newstroke') return newstrokeFont();
    if (p.kind === 'stroke') {
      noteReplaced({ asked: p.asked, used: 'Newstroke', sameWidths: false });
      return strokeFont(p.stroke);
    }
    const ready = standIns.get(p.key);
    if (ready !== undefined) noteReplaced({ asked: p.asked, used: ready?.name ?? 'Newstroke', sameWidths: ready !== null && p.sameWidths });
    if (ready !== undefined && ready !== null) return ready;
    // Not there yet, or never: the stroke font stands in until the file is, and for good when it can't be loaded.
    if (ready === undefined) void load(p);
    return strokeFont('txt');
  };

  return {
    font: resolve,
    async ready(requests) {
      const waits: Promise<void>[] = [];
      const again: FontRequest[] = [];
      for (const request of requests) {
        if (userFontFor(request) !== undefined) continue;
        const p = plan(request);
        if (p.kind === 'standin') waits.push(load(p));
        again.push(request);
      }
      await Promise.all(waits);
      for (const request of again) resolve(request);
    },
    get replaced() {
      return replaced;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The cap height of a font file's own capital, for a user font. */
export { ownCapHeight };
