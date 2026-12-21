import { describe, expect, it } from 'vitest';
import translations from '../../../../App_Data/translations.json';
import { wrongDrawing } from '../editor/tool-commands';
import { toolSetOf } from '../editor/tool-presets';
import type { DrawingKind } from './style-protocol';
import { findTools, toolPlaces, toolSearch, type TextsOf } from './tool-search';
import { VIEWER_COMMANDS } from './viewer-commands';

// Finding a tool by what a user calls it, with the texts Mercator ships (docs/mercator_command_ui_PRD.md D16, D17). Add each question a user
// reports: the right tool must be among the first three.

const texts = (translations as unknown as { app: Record<string, Record<string, string>> }).app;
const textsOf: TextsOf = (key) => texts[key.replace(/^app\./, '')];
const searches = Object.fromEntries(['en', 'fr', 'nl'].map((language) => [language, toolSearch(VIEWER_COMMANDS, textsOf, language)]));
const find = (language: string, question: string, kind: DrawingKind = 'PcbDesign', limit = 8): string[] =>
  findTools(searches[language], question, (command) => wrongDrawing(command, false, kind) !== null, limit).map((command) => command.id);

/** F8's questions, written before any result was seen, each with the tools that answer it. */
const QUESTIONS: Readonly<Record<string, readonly (readonly [question: string, tools: string])[]>> = {
  en: [
    ['edge of the board', 'pcbOutline'],
    ['board shape', 'pcbOutline'],
    ['cut-out in the board', 'pcbOutline'],
    ['mounting hole', 'pcbHole'],
    ['connect two pins', 'pcbWire'],
    ['ground symbol', 'pcbPower'],
    ['copper pour', 'pcbZone'],
    ['auto route', 'pcbAutoroute'],
    ['auto place', 'pcbPlaceAll'],
    ['place all components', 'pcbPlaceAll'],
    ['gerber', 'pcbFab'],
    ['parts list', 'pcbBom'],
    ['round a corner', 'fillet'],
    ['bevel', 'chamfer'],
    ['3dface', 'face3d'],
    ['raise a wall', 'extrude'],
    ['duplicate', 'copy duplicate'],
    ['delete', 'erase'],
    ['flip', 'mirror pcbFlip'],
    ['distance between two points', 'measureDistance'],
    ['print', 'plot'],
    ['3d view', 'pcbBoard3d'],
    ['board outlnie', 'pcbOutline'],
    ['mesure distance', 'measureDistance'],
    // The owner, 2026-12-18: "I can't even find how to draw copper traces between components their pads".
    ['draw copper traces between pads', 'pcbRoute'],
    ['copper trace', 'pcbRoute'],
    ['track', 'pcbRoute'],
    ['move a part', 'pcbMove'],
    ['rearrange components', 'pcbMove'],
    ['resistor', 'pcbPlace'],
  ],
  nl: [
    ['rand van de printplaat', 'pcbOutline'],
    ['koper vullen', 'pcbZone'],
    ['onderdeel plaatsen', 'pcbPlace pcbPlaceBoard'],
    ['alle onderdelen plaatsen', 'pcbPlaceAll'],
    ['draad', 'pcbWire'],
    ['afronden', 'fillet'],
    ['afstand meten', 'measureDistance'],
    ['verwijderen', 'erase'],
    ['spiegelen', 'mirror'],
    ['hoek afschuinen', 'chamfer'],
    ['stuklijst', 'pcbBom'],
    ['evenwijdige lijn', 'parallel drawParallel offset'],
    ['oppervlakte', 'measureArea'],
    ['afdrukken', 'plot'],
    ['koperspoor', 'pcbRoute'],
    ['sporen tekenen', 'pcbRoute'],
    ['massa', 'pcbPower'],
    ['weerstand', 'pcbPlace'],
  ],
  fr: [
    ['bord de la carte', 'pcbOutline'],
    ['mesurer une surface', 'measureArea'],
    ['arrondir un angle', 'fillet'],
    ['nomenclature', 'pcbBom'],
    ['supprimer', 'erase'],
    ['fil', 'pcbWire'],
    ['imprimer', 'plot'],
    ['piste de cuivre', 'pcbRoute'],
    ['masse', 'pcbPower'],
  ],
};

describe('the tool search (D16, D17)', () => {
  it('has the right tool in the first three, for what users ask in three languages', () => {
    const wrong = Object.entries(QUESTIONS).flatMap(([language, questions]) =>
      questions
        .filter(([question, tools]) => !find(language, question, 'PcbDesign', 3).some((id) => tools.split(' ').includes(id)))
        .map(([question]) => `${language}: ${question} → ${find(language, question, 'PcbDesign', 5).join(', ')}`),
    );
    expect(wrong).toEqual([]);
  });

  it('knows every tool it is asked for, so a renamed command does not empty a question', () => {
    const ids = new Set(VIEWER_COMMANDS.map((command) => command.id));
    expect(Object.values(QUESTIONS).flatMap((questions) => questions.flatMap(([, tools]) => tools.split(' '))).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('puts what can be typed for a tool first, and finds its English name in every language', () => {
    expect(find('nl', 'L')[0]).toBe('line');
    expect(find('nl', 'outline')[0]).toBe('pcbOutline');
    expect(find('fr', 'trim')[0]).toBe('trim');
    expect(find('en', 'poin', 'Drawing')[0]).toBe('point');
    expect(find('en', 'pan', 'Drawing')[0]).toBe('pan');
    expect(find('en', 'lin', 'Drawing', 5)).toContain('line');
  });

  it('lists a tool of another kind of drawing lower, and not at all without a question', () => {
    // "Wire" is a schematic's. A survey drawing still finds it, below nothing better of its own.
    expect(find('en', 'draw a wire', 'Drawing')).toContain('pcbWire');
    expect(find('en', 'hole', 'Drawing', 20)).toContain('pcbHole');
    expect(find('en', 'flip', 'Drawing')[0]).toBe('mirror');
    const all = find('en', '', 'Drawing', 1000);
    expect(all).toContain('line');
    expect(all.filter((id) => id.startsWith('pcb') && id !== 'pcbPinsOnGrid')).toEqual([]);
  });

  it('gives every synonym in the three languages', () => {
    const names = new Set(VIEWER_COMMANDS.map((command) => command.name.slice('app.'.length)));
    const words = Object.entries(texts).filter(([key]) => /^(cmd.+|measure.+|zoom.+|layers)Words$/.test(key));
    expect(words.length).toBeGreaterThan(80);
    expect(words.filter(([, text]) => !['en', 'fr', 'nl'].every((language) => (text[language] ?? '').trim() !== '')).map(([key]) => key)).toEqual([]);
    expect(words.filter(([key]) => !names.has(key.slice(0, -'Words'.length))).map(([key]) => key)).toEqual([]);
  });
});

describe('where a tool stands (D16)', () => {
  it('is its window and its group, or the window alone when they have one name', () => {
    const t = (key: string): string => textsOf(key)?.['en'] ?? key;
    const places = toolPlaces(toolSetOf('all').tree, t);
    expect(places.get('select')).toBe('Tools › Select and view');
    expect(places.get('line')).toBe('Tools › Draw');
    // Behind another one's button: it says whose.
    expect(places.get('circle')).toBe('Tools › Draw');
    expect(places.get('circle3p')).toBe('Tools › Draw › Circle');
    expect(toolPlaces(toolSetOf('autocad').tree, t).get('move')).toBe('Modify');
    expect(places.has('somethingNewer')).toBe(false);
  });
});
