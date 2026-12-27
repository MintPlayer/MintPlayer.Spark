import { readFileSync } from 'node:fs';
import { ask, SourceError } from './ask';
import { readScore, searchScores, type Catalogue } from './openscore';
import { abcOf, readTune, searchTunes, type Setting, type Tune } from './the-session';

/** A server that gives one answer and remembers what it was asked. */
function answering(body: unknown, status = 200) {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { asked, fetcher };
}

const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SourceError) return error.code;
    throw error;
  }
  return 'none';
};

describe('ask', () => {
  it('sends no cookies and not the address of the page', async () => {
    const { asked, fetcher } = answering('x');
    await ask('https://example.org/a', 10, fetcher);
    expect(asked[0].init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('says why there is nothing', async () => {
    expect(await codeOf(ask('https://example.org', 10, answering('', 404).fetcher))).toBe('notFound');
    expect(await codeOf(ask('https://example.org', 10, answering('', 410).fetcher))).toBe('notFound');
    expect(await codeOf(ask('https://example.org', 10, answering('', 500).fetcher))).toBe('refused');
    expect(await codeOf(ask('https://example.org', 10, answering('more than ten').fetcher))).toBe('tooLarge');
    expect(await codeOf(ask('https://example.org', 10, (() => Promise.reject(new TypeError('no network'))) as typeof fetch))).toBe('offline');
  });
});

describe('The Session', () => {
  // Our own notes, not a tune of the site.
  const setting: Setting = { id: 7, url: 'https://thesession.org/tunes/3#setting7', key: 'Gmajor', by: 'Somebody', abc: 'GABc dedB|!trill!d2 g2 d2 B2|! GABc dedB|\r\n\r\nG8|]' };
  const tune: Tune = { id: 3, name: 'Test Reel', type: 'reel', composer: '', settings: [setting] };

  it('searches with the words as they are typed', async () => {
    const { asked, fetcher } = answering({
      page: 2, pages: 5, total: 47,
      tunes: [{ id: 3, name: 'Test\nReel', alias: 'Trial', type: 'reel' }, { id: 'x', name: 'No number' }, { id: 4, name: 'Other', type: 'jig' }],
    });
    const found = await searchTunes(' a & b?', 2, fetcher);
    expect(asked[0].url).toBe('https://thesession.org/tunes/search?q=a+%26+b%3F&page=2&format=json');
    expect(found).toEqual({
      page: 2, pages: 5, total: 47,
      tunes: [{ id: 3, name: 'Test Reel', alias: 'Trial', type: 'reel' }, { id: 4, name: 'Other', alias: null, type: 'jig' }],
    });
  });

  it('reads a tune with its settings', async () => {
    const { fetcher } = answering({ id: 3, name: 'Test Reel', type: 'reel', settings: [{ id: 7, key: 'Gmajor', abc: setting.abc, member: { name: 'Somebody' } }, { id: 8, abc: '' }] });
    expect(await readTune(3, fetcher)).toEqual(tune);
  });

  it('refuses an answer that is no tune', async () => {
    expect(await codeOf(readTune(3, answering('<html>').fetcher))).toBe('unreadable');
    expect(await codeOf(readTune(3, answering({}).fetcher))).toBe('notFound');
  });

  it('makes a whole ABC tune: a head, a line for each line, and the decorations as they were', () => {
    expect(abcOf(tune, setting).split('\n')).toEqual([
      'X:1', 'T:Test Reel', 'R:reel', 'M:4/4', 'L:1/8', 'Q:1/2=100', 'K:Gmajor', 'GABc dedB|!trill!d2 g2 d2 B2|', 'GABc dedB|', 'G8|]', '',
    ]);
    expect(abcOf({ ...tune, type: 'slip jig', composer: 'Me' }, setting)).toContain('C:Me\nR:slip jig\nM:9/8\n');
  });
});

describe('OpenScore', () => {
  const catalogue: Catalogue = {
    collections: [
      { repository: 'Lieder', commit: 'abc', scores: ['Schubert,_Franz/Schwanengesang,_D.957/04_Ständchen/lc1', 'Holmès,_Augusta/_/Noël/lc2'] },
      { repository: 'StringQuartets', commit: 'def', scores: ['Schubert,_Franz/String_Quartet_No.14/sq3'] },
    ],
  };

  it('finds every word, whatever the accents and the order', () => {
    const { scores, total } = searchScores(catalogue, 'standchen SCHUBERT');
    expect(total).toBe(1);
    expect(scores[0]).toEqual({
      collection: 'Lieder',
      composer: 'Franz Schubert',
      title: '04 Ständchen',
      set: 'Schwanengesang, D.957',
      page: 'https://github.com/OpenScore/Lieder/tree/abc/scores/Schubert%2C_Franz/Schwanengesang%2C_D.957/04_St%C3%A4ndchen',
      file: 'https://raw.githubusercontent.com/OpenScore/Lieder/abc/scores/Schubert%2C_Franz/Schwanengesang%2C_D.957/04_St%C3%A4ndchen/lc1.mxl',
    });
    expect(searchScores(catalogue, 'noel').scores[0]).toMatchObject({ composer: 'Augusta Holmès', title: 'Noël', set: null });
    expect(searchScores(catalogue, 'schubert').scores[1]).toMatchObject({ collection: 'StringQuartets', title: 'String Quartet No.14', set: null });
  });

  it('gives a few and counts them all, and nothing for nothing', () => {
    expect(searchScores(catalogue, 'schubert', 1)).toMatchObject({ total: 2, scores: [{ title: '04 Ständchen' }] });
    expect(searchScores(catalogue, ' , ')).toEqual({ scores: [], total: 0 });
  });

  it('reads a score from GitHub at the commit of the catalogue', async () => {
    const { asked, fetcher } = answering('PK');
    await readScore(searchScores(catalogue, 'noel').scores[0], fetcher);
    expect(asked[0].url).toContain('/OpenScore/Lieder/abc/scores/');
  });

  it('has a catalogue in which every score has a composer, a title and a file', () => {
    const real = JSON.parse(readFileSync(new URL('../assets/openscore.json', import.meta.url), 'utf8')) as Catalogue;
    expect(real.collections.map(({ repository }) => repository)).toEqual(['Lieder', 'StringQuartets']);
    for (const { commit, scores } of real.collections) {
      expect(commit).toMatch(/^[0-9a-f]{40}$/);
      expect(scores.filter((path) => !/^[^/]+(\/[^/]+)?\/[^/]+\/(lc|sq)\d+$/.test(path))).toEqual([]);
    }
  });
});
