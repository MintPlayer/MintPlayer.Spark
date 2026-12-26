import { chooseVariant, findInstrument, INSTRUMENTS } from './instruments';
import { bankLoader } from './load';

describe('chooseVariant', () => {
  it('gives phones, little memory and data savers the small files', () => {
    expect(chooseVariant({ coarsePointer: true, shortSide: 390 })).toBe('small');
    expect(chooseVariant({ deviceMemory: 2 })).toBe('small');
    expect(chooseVariant({ saveData: true })).toBe('small');
    expect(chooseVariant({ coarsePointer: true, shortSide: 820 })).toBe('medium');
    expect(chooseVariant({})).toBe('medium');
  });
});

describe('bankLoader', () => {
  it('rejects a file that is not the one in the manifest', async () => {
    const load = bankLoader({ variant: 'small', cacheStorage: null, fetch: async () => new Response(new ArrayBuffer(4)) });
    await expect(load('gm:0')).rejects.toThrow('not the file');
  });

  it('asks for the file of the chosen size', async () => {
    const asked: string[] = [];
    const load = bankLoader({ variant: 'small', base: '/bank/', cacheStorage: null, fetch: async (url) => (asked.push(url), new Response(null, { status: 404 })) });
    await expect(load('gm:0')).rejects.toThrow('404');
    expect(asked).toEqual([`/bank/${findInstrument('gm:0')!.variants!.small.file}`]);
  });

  it('gives a synth without fetching anything', async () => {
    const synth = INSTRUMENTS.find((i) => i.source === 'synth')!;
    const load = bankLoader({ variant: 'medium', cacheStorage: null, fetch: () => Promise.reject(new Error('fetched')) });
    await expect(load(synth.id)).resolves.toEqual({ kind: 'synth', patch: synth.patch });
  });

  it('rejects an unknown id', async () => {
    const load = bankLoader({ variant: 'medium', cacheStorage: null });
    await expect(load('gm:999')).rejects.toThrow('no instrument');
  });
});
