import { describe, expect, it } from 'vitest';
import { isCdf, readCdf } from './cdf';

// Code files of the shape Pythagoras reads (docs/mercator_surveying_PRD.md F7, F13), with made-up codes.

const HEAD = `; An office's codes
TEST = CDF(LENGTE(2)                ; the name of the file
           LIJNMODE(START_EINDE)
           TEKSTEN(
                   1 = "Oak"
                   )
           )
`;

describe('readCdf', () => {
  it('knows its file by its first definition', () => {
    expect(isCdf(HEAD)).toBe(true);
    expect(readCdf(HEAD)).toEqual({ writing: 'Glued', features: [], words: [], items: [], notes: [] });
    expect(isCdf('1,100,200,12.5,ml')).toBe(false);
    expect(readCdf('1,100,200,12.5,ml')).toBeNull();
  });

  it('takes the words it has an action for, and names the others by what they do', () => {
    const { words, notes } = readCdf(`${HEAD}
S = GLOBALE_OPTIE(START)        ; starts a line (Polyline, Rectangle)
E = GLOBALE_OPTIE(EINDE)
C = GLOBALE_OPTIE(SLUITEN)
B = GLOBALE_OPTIE(BOOG)
Z = GLOBALE_OPTIE(EINDE_BOOG)
L = GLOBALE_OPTIE(LOODRECHTE_LINKS)
/ = GLOBALE_OPTIE(CODE_SEPARATOR)
* = UITGEBREIDE_OPTIE(PARALLELLE_LIJN)
R = UITGEBREIDE_OPTIE(EXCENTRISCH(LOODRECHTE_RECHTS))
`)!;
    expect(words).toEqual([
      { word: 'S', action: 'Start' },
      { word: 'E', action: 'End' },
      { word: 'C', action: 'Close' },
      { word: 'B', action: 'ArcPoint' },
      { word: 'Z', action: 'ArcEnd' },
    ]);
    expect(notes).toEqual([{ kind: 'words', of: ['L (LOODRECHTE_LINKS)', '/ (CODE_SEPARATOR)', '* (PARALLELLE_LIJN)', 'R (EXCENTRISCH LOODRECHTE_RECHTS)'] }]);
  });

  it('reads the codes with the comment above them as their name', () => {
    const { features, notes } = readCdf(`${HEAD}
; -----------------------------
; WALLS; and what stands beside them
; HEDGE
HE = POLYLIJN   (
                LAAG("Green; and more")     ; the layer
                STIJL("Office", "Hedge")
                BREEDTE(2)                  ; 0.2 mm
                KLEUR (Groen)
                LENGTE(5)
                )
; -----------------------------
WA = POLYLIJN(LAAG("Walls") STIJL(0, 3) KLEUR(ZWART) BREEDTE(1))
PL = POLYLIJN(STIJL(0 , 0))
; WELL
WE = PUNT       (
                LAAG("Sewer")
                STIJL("Office", "Well")
                KLEUR(PAARS)
                TEKST(
                      LAAG("Texts") STIJL(CURSIEF) KLEUR(BLAUW) INHOUD("%H)")
                     )
                )
; CROSSED OUT
XX = ONGELDIGE_METING
; GULLY
GU = PUNT_IN_POLYLIJN(KLEUR(ROOD) STIJL("Office", "Gully"))
CA = RECHTHOEK(LAAG("Cabinets") OPTIE(BREEDTE) BREEDTE(1) STIJL(0, 0))
C = TEKST(LAAG("Texts") STIJL(NORMAAL))
Z# = POLYLIJN(KLEUR(ROOD) GROUP(Lijn#))
`)!;
    expect(features.map((f) => [f.code, f.name, f.kind, f.layer, f.color, f.lineWeight, f.lineStyle, f.symbol])).toEqual([
      ['HE', 'HEDGE', 'Line', 'Green; and more', '#00ff00', 0.2, 'Office$Hedge', null],
      ['WA', '', 'Line', 'Walls', '#000000', 0.1, null, null],
      ['PL', '', 'Line', null, null, null, null, null],
      ['WE', 'WELL', 'Point', 'Sewer', null, null, null, 'Office$Well'],
      ['GU', 'GULLY', 'Point', null, '#ff0000', null, null, 'Office$Gully'],
      ['CA', '', 'Point', 'Cabinets', null, null, null, null],
      ['C', '', 'Point', 'Texts', null, null, null, null],
      ['Z#', '', 'Line', null, '#ff0000', null, null, null],
    ]);
    expect(notes).toEqual([
      { kind: 'ownStyle', of: ['WA'] },
      { kind: 'labels', of: ['WE'] },
      { kind: 'colour', of: ['PAARS'] },
      { kind: 'nothingDrawn', of: ['XX'] },
      { kind: 'asPoint', of: ['GU', 'CA', 'C'] },
    ]);
  });

  it('reads on after a definition that is never closed, and keeps the first of two', () => {
    const { features, words, notes } = readCdf(`${HEAD}
GB = POLYLIJN(LAAG("Buildings") KLEUR(ROOD))
gb = PUNT(KLEUR(BLAUW))
S = GLOBALE_OPTIE(START)
s = GLOBALE_OPTIE(EINDE)
PG = POLYLIJN(LAAG("Plots`)!;
    expect(features.map((f) => [f.code, f.layer])).toEqual([
      ['GB', 'Buildings'],
      ['PG', 'Plots'],
    ]);
    expect(words).toEqual([{ word: 'S', action: 'Start' }]);
    expect(notes).toEqual([
      { kind: 'duplicate', of: ['gb'] },
      { kind: 'words', of: ['s'] },
    ]);
  });
});
