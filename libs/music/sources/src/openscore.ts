import { ask } from './ask';

// OpenScore: songs and string quartets of the 19th century, typed in by volunteers and given away under CC0. The catalogue is made by
// tools/openscore-catalogue.mjs from the two repositories, at one commit of each; the scores are read from GitHub, at that same commit.

export type Collection = 'Lieder' | 'StringQuartets';

export interface Catalogue {
  readonly collections: readonly { readonly repository: Collection; readonly commit: string; /** `Composer/Set/Title/file`, without "scores/" and ".mxl". */ readonly scores: readonly string[] }[];
}

export interface FoundScore {
  readonly collection: Collection;
  readonly composer: string;
  readonly title: string;
  /** The cycle or opus that it is a part of. */
  readonly set: string | null;
  /** The page of the score on GitHub. */
  readonly page: string;
  readonly file: string;
}

export const OPENSCORE_LICENCE = 'CC0 1.0';
const MOST_BYTES = 8 * 1024 * 1024;

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (part: string): string => part.replace(/_/g, ' ').trim();
const addressOf = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

/** "Schubert, Franz" as it is written over a score. */
function nameOf(part: string): string {
  const [last, ...first] = words(part).split(', ');
  return [...first, last].join(' ');
}

function scoreOf(repository: Collection, commit: string, path: string): FoundScore {
  const parts = path.split('/');
  const set = parts.length > 3 ? words(parts[1]) : '';
  return {
    collection: repository,
    composer: nameOf(parts[0]),
    // Within a set, the titles are numbered.
    title: words(parts[parts.length - 2]),
    set: set === '' ? null : set,
    page: `https://github.com/OpenScore/${repository}/tree/${commit}/scores/${addressOf(parts.slice(0, -1).join('/'))}`,
    file: `https://raw.githubusercontent.com/OpenScore/${repository}/${commit}/scores/${addressOf(path)}.mxl`,
  };
}

/** The scores that have every word in their composer, set or title, whatever the accents; not more than `most`, with the number of all of them. */
export function searchScores(catalogue: Catalogue, text: string, most = 50): { readonly scores: readonly FoundScore[]; readonly total: number } {
  const wanted = plain(text).split(/[\s,]+/).filter((word) => word !== '');
  if (wanted.length === 0) return { scores: [], total: 0 };
  const found = catalogue.collections.flatMap(({ repository, commit, scores }) =>
    scores.filter((path) => {
      const all = plain(words(path.slice(0, path.lastIndexOf('/'))));
      return wanted.every((word) => all.includes(word));
    }).map((path) => ({ repository, commit, path })),
  );
  return { scores: found.slice(0, most).map((score) => scoreOf(score.repository, score.commit, score.path)), total: found.length };
}

/** The score as compressed MusicXML. */
export const readScore = (score: FoundScore, fetcher?: typeof fetch): Promise<Uint8Array<ArrayBuffer>> => ask(score.file, MOST_BYTES, fetcher);
