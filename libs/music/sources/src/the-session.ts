import { ask, SourceError } from './ask';

// thesession.org: tens of thousands of tunes, most of them traditional Irish ones, written down by its members. Its API is public and read-only, and a
// browser may call it (https://thesession.org/api). The data's terms forbid that a language model processes the tunes: no test of ours has one.

const SITE = 'https://thesession.org/';
const MOST_BYTES = 4 * 1024 * 1024;

export interface FoundTune {
  readonly id: number;
  readonly name: string;
  /** What it was found by, when that isn't its name. */
  readonly alias: string | null;
  /** "reel", "jig" and so on. */
  readonly type: string;
}

export interface TunePage {
  readonly tunes: readonly FoundTune[];
  readonly page: number;
  readonly pages: number;
  readonly total: number;
}

/** One way in which a tune was written down. */
export interface Setting {
  readonly id: number;
  readonly url: string;
  readonly key: string;
  readonly by: string;
  readonly abc: string;
}

export interface Tune {
  readonly id: number;
  readonly name: string;
  readonly type: string;
  readonly composer: string;
  readonly settings: readonly Setting[];
}

type Json = Readonly<Record<string, unknown>>;

const objectOf = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const listOf = (value: unknown): readonly Json[] => (Array.isArray(value) ? value.map(objectOf) : []);
/** One line, without control characters. */
const textOf = (value: unknown, most = 200): string => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, most) : '');
const countOf = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);

async function json(path: string, fetcher?: typeof fetch): Promise<Json> {
  const bytes = await ask(SITE + path, MOST_BYTES, fetcher);
  try {
    return objectOf(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw new SourceError('unreadable');
  }
}

export async function searchTunes(words: string, page = 1, fetcher?: typeof fetch): Promise<TunePage> {
  const query = new URLSearchParams({ q: words.trim().slice(0, 100), page: String(page), format: 'json' });
  const answer = await json(`tunes/search?${query}`, fetcher);
  const tunes = listOf(answer['tunes']).flatMap((tune) => {
    const [id, name] = [countOf(tune['id']), textOf(tune['name'])];
    return id === 0 || name === '' ? [] : [{ id, name, alias: textOf(tune['alias']) || null, type: textOf(tune['type'], 30) }];
  });
  return { tunes, page: countOf(answer['page']) || page, pages: countOf(answer['pages']), total: countOf(answer['total']) };
}

export async function readTune(id: number, fetcher?: typeof fetch): Promise<Tune> {
  const answer = await json(`tunes/${id}?format=json`, fetcher);
  const settings = listOf(answer['settings']).flatMap((setting): Setting[] => {
    const abc = setting['abc'];
    if (typeof abc !== 'string' || abc.trim() === '') return [];
    const own = countOf(setting['id']);
    return [{ id: own, url: `${SITE}tunes/${id}#setting${own}`, key: textOf(setting['key'], 20), by: textOf(objectOf(setting['member'])['name'], 60), abc }];
  });
  if (settings.length === 0) throw new SourceError('notFound');
  return { id, name: textOf(answer['name']), type: textOf(answer['type'], 30), composer: textOf(answer['composer']), settings };
}

/** The time signature of each kind of tune, and about how fast it is played for dancing. */
const TYPES: Readonly<Record<string, readonly [meter: string, tempo: string]>> = {
  barndance: ['4/4', '1/2=85'],
  hornpipe: ['4/4', '1/2=80'],
  jig: ['6/8', '3/8=110'],
  march: ['4/4', '1/2=80'],
  mazurka: ['3/4', '1/4=130'],
  polka: ['2/4', '1/4=130'],
  reel: ['4/4', '1/2=100'],
  slide: ['12/8', '3/8=125'],
  'slip jig': ['9/8', '3/8=110'],
  strathspey: ['4/4', '1/4=130'],
  'three-two': ['3/2', '1/2=130'],
  waltz: ['3/4', '1/4=130'],
};

/** The decorations of ABC. The site has an exclamation mark at the end of each line too, which is how ABC was once written. */
const DECORATION = /!(?:trill|lowermordent|uppermordent|mordent|pralltriller|roll|turn|accent|emphasis|fermata|tenuto|wedge|slide|open|snap|plus|upbow|downbow|breath|segno|coda|fine|[0-5]|p{1,4}|f{1,4}|m[pf]|sfz|D\.[CS]\.|[<>][()]?)!/gi;

/** A setting as a whole ABC tune: the site gives the notes only, and says the rest beside them. */
export function abcOf(tune: Tune, setting: Setting): string {
  const [meter, tempo] = TYPES[tune.type.toLowerCase()] ?? ['4/4', '1/4=120'];
  const head = ['X:1', `T:${tune.name}`, ...(tune.composer === '' ? [] : [`C:${tune.composer}`]), `R:${tune.type}`, `M:${meter}`, 'L:1/8', `Q:${tempo}`, `K:${setting.key}`];
  const kept: string[] = [];
  const notes = setting.abc
    .replace(DECORATION, (mark) => `\u0001${kept.push(mark) - 1}\u0002`)
    .replace(/!/g, '\n')
    .replace(/\u0001(\d+)\u0002/g, (_, i: string) => kept[Number(i)])
    .split(/\r?\n/)
    .map((line) => line.trim())
    // An empty line would end the tune.
    .filter((line) => line !== '');
  return [...head, ...notes].join('\n') + '\n';
}
