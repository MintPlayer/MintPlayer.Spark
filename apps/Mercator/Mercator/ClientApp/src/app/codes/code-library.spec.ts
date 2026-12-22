import type { CodeFeature, CodeFile } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { groupsOf, itemSeeds, libraryOf, notesOf } from './code-library';

/** A code file becoming a library (docs/mercator_surveying_PRD.md D14): the items, the keys and the notes. */
const feature = (code: string, changes: Partial<CodeFeature> = {}): CodeFeature => ({
  code,
  name: code.toUpperCase(),
  kind: 'Point',
  layer: null,
  color: null,
  lineWeight: null,
  lineStyle: null,
  symbol: null,
  symbolSize: null,
  ...changes,
});

const file = (changes: Partial<CodeFile> = {}): CodeFile => ({ writing: 'Spaced', features: [], words: [], items: [], notes: [], ...changes });

describe('a code file as a library', () => {
  it('makes an item of each symbol and line style, with the hotspots a style drawing needs', () => {
    const line = { kind: 'line', from: [0, 0], to: [0.2, 0] } as const;
    const seeds = itemSeeds(
      file({
        items: [
          { name: 'Well', kind: 'symbol', length: 0, strokes: [{ draft: { kind: 'circle', center: [0, 0], radius: 0.5 }, color: 0xff0000 }] },
          { name: 'Fence', kind: 'lineStyle', length: 0.5, strokes: [{ draft: line, color: null }] },
        ],
      }),
    );

    expect(seeds[0]).toEqual({
      name: 'Well',
      kind: 'symbol',
      size: 'world',
      display: 'printed',
      rotatable: true,
      north: false,
      shapes: [
        { draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' },
        { draft: { kind: 'circle', center: [0, 0], radius: 0.5 }, role: null, color: 0xff0000 },
      ],
    });
    expect(seeds[1]).toMatchObject({ kind: 'lineStyle', rotatable: false });
    expect(seeds[1].shapes).toEqual([
      { draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' },
      { draft: { kind: 'point', at: [0.5, 0] }, role: 'hotspot' },
      { draft: line, role: null },
    ]);
  });

  it('names the items by their keys, and leaves out one without', () => {
    const codes = file({
      writing: 'Glued',
      words: [{ word: 's', action: 'Start' }],
      features: [feature('we', { symbol: 'Well', symbolSize: 2 }), feature('wi', { kind: 'Line', lineStyle: 'Fence', layer: 'Edge', color: '#00ff00', lineWeight: 0.2 }), feature('go', { symbol: 'Gone' })],
    });

    const library = libraryOf(codes, 'Office', { name: 'Office.fxl', fingerprint: 'f1' }, '', (kind, name) => (name === 'Gone' ? null : `Office$${kind} ${name}`));

    expect(library).toMatchObject({ name: 'Office', writing: 'Glued', notes: null, words: codes.words, sourceName: 'Office.fxl', sourceFingerprint: 'f1' });
    expect(library.features.map((f) => [f.code, f.symbol, f.lineStyle])).toEqual([
      ['we', 'Office$symbol Well', null],
      ['wi', null, 'Office$lineStyle Fence'],
      ['go', null, null],
    ]);
    expect(library.features[1]).toMatchObject({ layer: 'Edge', color: '#00ff00', lineWeight: 0.2 });
  });

  it('says what was not taken over, a line per kind, and which other style drawings it needs', () => {
    const codes = file({
      features: [feature('he', { lineStyle: 'Green$Hedge' }), feature('tr', { symbol: 'Green$Tree' }), feature('we', { symbol: 'Sewer$Well' }), feature('wi', { symbol: 'Well' })],
      notes: [
        { kind: 'words', of: ['L (left)', 'R (right)'] },
        { kind: 'unreadable', of: [''] },
        { kind: 'labels', of: Array.from({ length: 41 }, (_, i) => `c${i}`) },
      ],
    });

    expect(groupsOf(codes)).toEqual(['Green', 'Sewer']);
    const lines = notesOf(codes, (key) => key).split('\n');
    expect(lines.slice(0, 3)).toEqual(['app.codesNoteGroups Green, Sewer', 'app.codesNote.words L (left), R (right)', 'app.codesNote.unreadable']);
    expect(lines[3].endsWith('c38, c39 …')).toBe(true);
    expect(notesOf(file(), (key) => key)).toBe('');
  });
});
