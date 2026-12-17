import { toRecords } from '@mintplayer/mercator-cad';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { line, styleDocument, symbol } from './library.testing';
import { StyleLibraryService } from './style-library.service';

// The library of the user's style drawings on the page (docs/mercator_library_update_PRD.md D4, D9): what is listed and read, and
// what stays when that fails, against a server that has some.

interface Listed {
  readonly key: string;
  readonly name: string;
  readonly folder: string | null;
  readonly modifiedAt: string;
}

const listed = (key: string, modifiedAt = '1', folder: string | null = null, name = 'Survey'): Listed => ({ key, name, folder, modifiedAt });

/** The server's list; null when it answers an error. The drawings it can't answer; and those that were asked. */
let list: Listed[] | null;
let broken: Set<string>;
let asked: string[];

/** A drawing as the server answers it, with everything in its head: a small one has no cells. */
function indexOf(key: string): object {
  const { schema, document, records } = toRecords(styleDocument({ North: symbol([line(0, 0, 0, 1)]) }));
  return { key, name: 'Survey', version: 1, generation: 'g', head: { schema, document }, chunks: { all: Object.fromEntries(records) }, cells: [], rasters: [] };
}

beforeEach(() => {
  [list, broken, asked] = [[], new Set(), []];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('?kind=')) return list === null ? new Response('', { status: 500 }) : Response.json({ drawings: list, starter: null });
    const key = decodeURIComponent(url.split('/').at(-1)!);
    asked.push(key);
    return broken.has(key) ? new Response('', { status: 500 }) : Response.json(indexOf(key));
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the style library', () => {
  it('tells two libraries of the same name apart: by the id of their items, and by their folder', async () => {
    list = [listed('styles/2', '2', 'Roads'), listed('styles/1')];
    const library = new StyleLibraryService();
    await library.refresh();
    expect(library.symbols().map(({ key, drawing }) => [key, drawing.data.id, drawing.folder])).toEqual([
      ['Survey$North', 'styles/2', 'Roads'],
      ['Survey$North', 'styles/1', null],
    ]);
    const [newest, oldest] = library.symbols();
    expect(library.entry(oldest.id)).toBe(oldest);
    // A code library keeps the name alone: the library changed last has it.
    expect(library.entry('Survey$North')).toBe(newest);
    expect(library.usesOf([oldest.id]).library.map(({ drawing }) => drawing.id)).toEqual(['styles/1']);
    expect(library.symbolChoice(oldest, 500).item).toBe(oldest.id);
  });

  it('says nothing about a read the page aborted, and still logs one that failed (#888)', async () => {
    list = [listed('styles/1')];
    const library = new StyleLibraryService();
    const page = new AbortController();
    page.abort();
    vi.stubGlobal('fetch', async () => {
      throw new DOMException('The operation was aborted.', 'AbortError');
    });
    await library.refresh(page.signal);
    expect(console.error).not.toHaveBeenCalled();

    // The next page starts a run of its own, though the aborted one was the last to start.
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    await library.refresh(new AbortController().signal);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('keeps what it had when the list cannot be read, and says the list is not complete (D4)', async () => {
    list = [listed('styles/1')];
    const library = new StyleLibraryService();
    expect(library.library().complete).toBe(false);
    await library.refresh();
    expect(library.library().complete).toBe(true);
    list = null;
    await library.refresh();
    expect(library.symbols()).toHaveLength(1);
    expect(library.library().complete).toBe(false);
    list = [listed('styles/1')];
    await library.refresh();
    expect(library.library().complete).toBe(true);
  });

  it('is not complete, and keeps the earlier version, when one drawing cannot be read', async () => {
    list = [listed('styles/1'), listed('styles/2')];
    const library = new StyleLibraryService();
    await library.refresh();
    list = [listed('styles/1'), listed('styles/2', '2')];
    broken.add('styles/2');
    await library.refresh();
    expect(library.symbols()).toHaveLength(2);
    expect(library.library().complete).toBe(false);
  });

  it('forgets a library that was deleted', async () => {
    list = [listed('styles/1')];
    const library = new StyleLibraryService();
    await library.refresh();
    list = [];
    await library.refresh();
    expect(library.library()).toEqual({ drawings: [], complete: true });
  });

  it('reads a drawing once per version, also after it was put in another folder', async () => {
    list = [listed('styles/1')];
    const library = new StyleLibraryService();
    await library.refresh();
    list = [listed('styles/1', '1', 'Roads')];
    await library.refresh();
    expect(asked).toEqual(['styles/1']);
    expect(library.drawings()[0].folder).toBe('Roads');
    list = [listed('styles/1', '2', 'Roads')];
    await library.refresh();
    expect(asked).toEqual(['styles/1', 'styles/1']);
  });

  it('has the new name of a library that was renamed, which changes nothing else of it', async () => {
    list = [listed('styles/1')];
    const library = new StyleLibraryService();
    await library.refresh();
    list = [listed('styles/1', '1', null, 'Roads')];
    await library.refresh();
    expect(library.symbols().map(({ key }) => key)).toEqual(['Roads$North']);
  });
});
