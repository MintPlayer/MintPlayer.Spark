import { Hatch, LwPolyline, TextEntity, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { cableDocument, type CableDrawing, type CableSheet } from './cable-drawing';

// docs/mercator_multi_board_PRD.md D35: the page a cable is made by.

const sheet = (pins: number, over: Partial<CableSheet> = {}): CableSheet => ({
  title: 'Amp: J1 – J2',
  about: ['Cable with plugs'],
  connector: { family: 'xh250', rows: 1, pins },
  seen: 'On the board, seen from above',
  plugs: ['J1, Main', 'J2, Display'].map((title) => ({ title, lines: ['XHP'] })),
  wires: Array.from({ length: pins }, (_, at) => ({ pads: [`${at + 1}`, `${at + 1}`], name: at === 1 ? 'Spare' : `N${at}`, spare: at === 1 })),
  whole: false,
  length: '120 mm',
  parts: ['Parts', '2 × Plug'],
  ...over,
});

const entities = ({ document }: CableDrawing): Entity[] => [...document.modelSpace()!.entities];
const texts = (drawing: CableDrawing): TextEntity[] => entities(drawing).filter((entity) => entity instanceof TextEntity);
/** The wires: lines of two points from one column of pins to the next, in the list. */
const wires = (drawing: CableDrawing): LwPolyline[] =>
  entities(drawing).filter((entity): entity is LwPolyline => entity instanceof LwPolyline && entity.vertices.length === 2 && entity.vertices[0].location.y === entity.vertices[1].location.y && entity.vertices[1].location.x - entity.vertices[0].location.x > 20);

describe('the drawing of a cable', () => {
  it('has every pin, the signals and the length, with pin 1 filled on both connectors', () => {
    const drawing = cableDocument(sheet(5));
    const said = texts(drawing).map(({ value }) => value);
    for (const text of ['Amp: J1 – J2', 'J1, Main', 'J2, Display', 'N0', 'Spare', 'N4', '120 mm', '2 × Plug']) expect(said).toContain(text);
    // In the list at both plugs, and beside both connectors.
    expect(said.filter((text) => text === '5').length).toBe(4);
    expect(entities(drawing).filter((entity) => entity instanceof Hatch).length).toBe(2);
  });

  it('leaves out the wire of a spare pin, but not in a cable that comes as a whole', () => {
    // Four wires, and the length's own line.
    expect(wires(cableDocument(sheet(5))).length).toBe(5);
    expect(wires(cableDocument(sheet(5, { whole: true }))).length).toBe(6);
  });

  it('stands upright for a long list, and keeps everything on the page', () => {
    const long = 'A long text that has to be told on more than one line, because it says which of two kinds of cable to buy and why that is so';
    expect([cableDocument(sheet(30)).width, cableDocument(sheet(40)).width]).toEqual([297, 210]);
    for (const pins of [2, 30, 64]) {
      const drawing = cableDocument(sheet(pins, { about: [long, long], parts: ['Parts', long], title: long, connector: { family: 'idc254', rows: 2, pins } }));
      for (const { value, insertPoint, height, horizontalAlignment } of texts(drawing)) {
        const wide = value.length * height * 0.8;
        const left = insertPoint.x - (horizontalAlignment === 1 ? wide / 2 : horizontalAlignment === 2 ? wide : 0);
        expect([value, left >= 0, left + wide <= drawing.width, insertPoint.y > 0, insertPoint.y < drawing.height]).toEqual([value, true, true, true, true]);
      }
    }
  });

  it('has a column for every plug of a ribbon cable', () => {
    const three = cableDocument(
      sheet(4, {
        whole: true,
        plugs: ['J1', 'J2', 'J3'].map((title) => ({ title, lines: [] })),
        wires: [1, 2, 3, 4].map((pin) => ({ pads: [pin, pin, pin].map(String), name: `N${pin}`, spare: false })),
      }),
    );
    expect(texts(three).filter(({ value }) => value === 'N2').length).toBe(2);
    expect(texts(three).map(({ value }) => value)).toEqual(expect.arrayContaining(['J1', 'J2', 'J3']));
  });
});
