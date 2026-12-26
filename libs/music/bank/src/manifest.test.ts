import { SYNTH_PATCHES } from '../../engine/src/synths/patches';
import { allCredits, creditsFor } from './credits';
import { findInstrument, INSTRUMENTS } from './instruments';
import { BANK } from './manifest';
import provenance from './provenance.json';
import translations from './translations.json';

// The check of PRD D23 and D24: no sound without a source, an author and a licence that lets it be published.

/** No GPL, no ShareAlike, no Sampling Plus, no non-commercial: what is not in this list is not shipped. */
const ALLOWED = ['CC0-1.0', 'CC-BY-3.0', 'CC-BY-4.0', 'Apache-2.0', 'GeneralUser GS License v2.0'];

const sets = new Map(BANK.sets.map((s) => [s.id, s]));

describe('the bank', () => {
  it('names a source, an author and an allowed licence for every sound', () => {
    for (const instrument of BANK.instruments) {
      expect(instrument.sets.length, instrument.id).toBeGreaterThan(0);
      for (const id of instrument.sets) {
        const set = sets.get(id);
        expect(set, `${instrument.id}: ${id}`).toBeDefined();
        expect(set!.author, id).not.toBe('');
        expect(set!.source, id).toMatch(/^https:\/\//);
        expect(set!.licenceUrl, id).toMatch(/^https:\/\//);
        expect(ALLOWED, id).toContain(set!.licence);
      }
    }
  });

  it('has all 128 programs and the standard kit, each once', () => {
    const ids = BANK.instruments.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (let program = 0; program < 128; program++) expect(ids).toContain(`gm:${program}`);
    expect(ids).toContain('drums:0');
    for (const id of ids) expect(id).toMatch(/^(gm|drums):\d+$/);
  });

  it('gives every sampled instrument both sizes, named by their hash, and every synth a patch', () => {
    for (const instrument of INSTRUMENTS) {
      if (instrument.source === 'synth') {
        expect(Object.keys(SYNTH_PATCHES), instrument.id).toContain(instrument.patch);
        continue;
      }
      for (const variant of ['small', 'medium'] as const) {
        const file = instrument.variants![variant];
        expect(file.sha256, instrument.id).toMatch(/^[0-9a-f]{64}$/);
        expect(file.file).toContain(`.${variant}.${file.sha256.slice(0, 8)}.`);
        expect(file.bytes).toBeGreaterThan(0);
      }
    }
  });

  it('has a name in three languages for every instrument', () => {
    const names = translations.instruments as Record<string, { en: string; fr: string; nl: string }>;
    for (const { id, nameKey } of INSTRUMENTS) {
      const name = names[nameKey.replace('instruments.', '')];
      expect(name?.en, id).toBeTruthy();
      expect(name?.fr, id).toBeTruthy();
      expect(name?.nl, id).toBeTruthy();
    }
  });

  it('records the hash of every input', () => {
    const inputs = Object.entries(provenance.inputs);
    expect(inputs.length).toBeGreaterThan(0);
    for (const [path, hash] of inputs) expect(hash, path).toMatch(/^[0-9a-f]{64}$/);
  });

  it('credits the sets a song uses, with the caveat of GeneralUser GS', () => {
    const general = INSTRUMENTS.find((i) => i.source === 'generaluser')!;
    const used = creditsFor([general.id, 'gm:0', 'no:such']);
    expect(used.map((s) => s.id)).toEqual(expect.arrayContaining(['generaluser', 'salamander']));
    expect(used.find((s) => s.id === 'generaluser')!.caveat).toBeTruthy();
    expect(allCredits().sets).toBe(BANK.sets);
    expect(findInstrument('gm:0')!.sets).toEqual(['salamander']);
  });
});
