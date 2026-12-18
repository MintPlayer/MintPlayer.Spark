import { describe, expect, it } from 'vitest';
import type { BasicTile } from '../../pcb/basics';
import type { PartRow } from '../../pcb/parts-library';
import type { PcbDesignComponent } from '../annotate/annotation.protocol';
import { itemDetail, itemKey, itemName, nearParts, shippedParts } from './parts-search';

// The Parts window's search (docs/mercator_command_ui_PRD.md D44).

const tile = (id: string, name: string, keywords = ''): BasicTile =>
  ({ id, group: 'passive', mounting: 'smd', symbol: '', choice: { library: 'Device', hash: '', component: { name, description: '', keywords, gates: [] } } }) as unknown as BasicTile;
const tiles = [tile('resistor', 'R'), tile('electrolytic', 'C_Polarized'), tile('led', 'LED')];
const texts: Record<string, Record<string, string>> = {
  'app.pcbBasicResistor': { en: 'Resistor', nl: 'Weerstand', fr: 'Résistance' },
  'app.pcbBasicElectrolytic': { en: 'Electrolytic capacitor', nl: 'Elektrolytische condensator', fr: 'Condensateur électrolytique' },
  'app.pcbBasicElectrolyticWords': { en: 'polarised', nl: 'elco', fr: 'chimique' },
  'app.pcbBasicLed': { en: 'LED', nl: 'Led', fr: 'LED' },
};
const design: PcbDesignComponent[] = [{ component: 3, name: 'Motor driver', description: 'H-bridge', prefix: 'U', value: 'DRV8871', uses: 2 }];
const row = (over: Partial<PartRow>): PartRow => ({ kind: 'component', source: 'kicad', library: 'Timer', name: 'NE555D', description: 'Precision timer', keywords: 'single timer', id: null, upstream: null, ...over }) as PartRow;
const mine = [row({ source: 'mine', id: 'pcbcomponents/1', name: 'My relay', description: '5 V coil', library: 'Mine' })];

const found = (question: string, language = 'en') => nearParts(tiles, design, mine, (key) => texts[key], language).search(question).map(({ item }) => itemKey(item));

describe('the parts at hand', () => {
  it('are found by their name in the page\'s language, in English, and by a synonym', () => {
    expect(found('weerstand', 'nl')).toEqual(['basic resistor']);
    expect(found('resistor', 'nl')).toEqual(['basic resistor']);
    expect(found('elco', 'nl')).toEqual(['basic electrolytic']);
    expect(found('resitor')).toEqual(['basic resistor']);
  });

  it('are the design\'s and the user\'s own too, by value and description', () => {
    expect(found('drv8871')).toEqual(['design 3']);
    expect(found('relay')).toEqual(['mine pcbcomponents/1']);
  });

  it('give a Basic by KiCad\'s own name', () => {
    expect(found('C_Polarized')[0]).toBe('basic electrolytic');
  });
});

describe('the shipped parts', () => {
  it('are the components alone, the exact name first', () => {
    const search = shippedParts([row({ name: 'NE555DR' }), row({}), row({ kind: 'symbol', name: 'NE555D' })]);
    expect(search.search('ne555d').map(({ item }) => itemKey(item))).toEqual(['kicad/Timer:NE555D', 'kicad/Timer:NE555DR']);
  });

  it('say whose library they are from', () => {
    expect(itemDetail({ kind: 'shipped', row: row({}) })).toBe('Timer · Precision timer');
    expect(itemName({ kind: 'shipped', row: row({}) }, (key) => key)).toBe('NE555D');
    expect(itemName({ kind: 'basic', tile: tiles[0] }, (key) => texts[key]['nl'])).toBe('Weerstand');
  });
});
