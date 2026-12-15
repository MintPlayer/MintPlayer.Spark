import { AttributeDefinition, AttributeFlags, AttributeType, BlockRecord, Insert, Line, MText, Seqend, TextEntity, TextStyle, Viewport, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { fieldOf, fieldText, fieldValues, formatDate, setField, type FieldContext } from './attribute-fields';
import {
  attributeFor,
  attributeSpec,
  attributeSpecOf,
  attributesCsv,
  attributeTable,
  attributeTagRefusal,
  changeAttributeDefinition,
  defineAttribute,
  fillNewInsert,
  fillValues,
  insertValues,
  specAt,
  syncInsert,
  toBlock,
  toWorld,
  placementOf,
} from './attributes';
import { blockHolds, blockNameRefusal, mayInsert, uniqueBlockName } from './block-names';
import { attributeFromText, sheetTexts, tagFromText, titleBlockCandidates, titleBlockShapes } from './title-block';

// Blocks with attributes (annotation PRD F1, D11, D17): names, definitions, inserts, ATTSYNC, the overview and the title block's fields.

const standard = new TextStyle('Standard');
const styles = (name: string): TextStyle | null => (name.toUpperCase() === 'STANDARD' ? standard : null);

function block(name: string, ...specs: Parameters<typeof attributeSpec>[0][]): BlockRecord {
  const record = new BlockRecord(name);
  for (const spec of specs) {
    const definition = defineAttribute(attributeSpec(spec), styles);
    definition.owner = record;
    record.entities.push(definition);
  }
  return record;
}

function insertOf(record: BlockRecord, at: [number, number] = [0, 0]): Insert {
  const insert = new Insert();
  insert.block = record;
  insert.insertPoint = new XYZ(at[0], at[1], 0);
  return insert;
}

describe('block names (D17)', () => {
  it('refuses what AutoCAD refuses', () => {
    expect(blockNameRefusal('', [])).toBe('empty');
    expect(blockNameRefusal('a<b', [])).toBe('invalid');
    expect(blockNameRefusal('a:b', [])).toBe('invalid');
    expect(blockNameRefusal('*U1', [])).toBe('anonymous');
    expect(blockNameRefusal('*Model_Space', [])).toBe('reserved');
    expect(blockNameRefusal('x'.repeat(256), [])).toBe('invalid');
    expect(blockNameRefusal('North', ['NORTH'])).toBe('duplicate');
    expect(blockNameRefusal('Title block', ['North'])).toBeNull();
  });

  it('knows a block in itself, directly and through others, and survives a drawing that loops', () => {
    const nested: Record<string, string[]> = { A: ['B'], B: ['C'], C: [], X: ['Y'], Y: ['X'] };
    const of = (name: string): string[] => nested[name] ?? [];
    expect(blockHolds('A', 'C', of)).toBe(true);
    expect(blockHolds('A', 'A', of)).toBe(true);
    expect(blockHolds('C', 'A', of)).toBe(false);
    expect(blockHolds('X', 'Z', of)).toBe(false);
    // Inserting C into A would be fine; inserting A into C makes C hold A, which holds C.
    expect(mayInsert('C', 'A', of)).toBe(true);
    expect(mayInsert('A', 'C', of)).toBe(false);
    expect(mayInsert('A', null, of)).toBe(true);
  });

  it('numbers a name that is taken', () => {
    expect(uniqueBlockName('Tree', ['tree', 'Tree_2'])).toBe('Tree_3');
  });
});

describe('attribute definitions (D17)', () => {
  it('keeps every property through define and read', () => {
    const spec = attributeSpec({ tag: 'NAME', prompt: 'Name?', value: 'x', height: 2.5, invisible: true, verify: true, preset: true, lockPosition: true, at: [3, 4], rotation: 0.5 });
    const read = attributeSpecOf(defineAttribute(spec, styles));
    expect(read).toMatchObject({ tag: 'NAME', prompt: 'Name?', value: 'x', height: 2.5, invisible: true, verify: true, preset: true, constant: false, lockPosition: true, at: [3, 4], rotation: 0.5, multiline: false });
    const flags = defineAttribute(spec, styles).flags;
    expect(flags).toBe(AttributeFlags.Hidden | AttributeFlags.Verify | AttributeFlags.Preset);
  });

  it('a multiline definition has its MTEXT', () => {
    const definition = defineAttribute(attributeSpec({ tag: 'NOTE', value: 'a\\Pb', multiline: true }), styles);
    expect(definition.attributeType).toBe(AttributeType.MultiLine);
    expect(definition.mText).toBeInstanceOf(MText);
    expect(definition.mText?.value).toBe('a\\Pb');
  });

  it('refuses a tag with a space, an empty one, a duplicate, and a height of 0, and applies the rest', () => {
    const definition = defineAttribute(attributeSpec({ tag: 'A', height: 1 }), styles);
    expect(attributeTagRefusal('', [])).toBe('empty');
    expect(attributeTagRefusal('A B', [])).toBe('space');
    expect(attributeTagRefusal('a', ['A'])).toBe('duplicate');
    const refused = changeAttributeDefinition(definition, { tag: 'B C', height: 0, value: 'new', prompt: 'p', style: 'Nope' }, styles);
    expect(refused.sort()).toEqual(['height', 'style', 'tag']);
    expect(definition.tagName).toBe('A');
    expect(definition.value).toBe('new');
    expect(definition.prompt).toBe('p');
    expect(changeAttributeDefinition(definition, { tag: 'C' }, styles, ['A'])).toEqual([]);
    expect(definition.tagName).toBe('C');
    expect(changeAttributeDefinition(definition, { tag: 'a' }, styles, ['A'])).toEqual(['tag']);
  });
});

describe('placing a block (D17)', () => {
  it('maps a point both ways through the insert, base point, turn and scale', () => {
    const placement = { at: [10, 10] as [number, number], base: [1, 1] as [number, number], rotation: Math.PI / 2, scale: [2, 2] as [number, number] };
    const world = toWorld([2, 1], placement);
    expect(world[0]).toBeCloseTo(10, 9);
    expect(world[1]).toBeCloseTo(12, 9);
    const back = toBlock(world, placement);
    expect(back[0]).toBeCloseTo(2, 9);
    expect(back[1]).toBeCloseTo(1, 9);
  });

  it('an attribute stands where its definition does in the drawing, turned and scaled', () => {
    const record = block('B', { tag: 'T', at: [3, 1], height: 1, rotation: 0 });
    const insert = insertOf(record, [10, 10]);
    insert.rotation = Math.PI / 2;
    insert.xScale = 2;
    insert.yScale = 2;
    const spec = specAt(attributeSpecOf(record.entities[0] as AttributeDefinition), placementOf(insert));
    expect(spec.at[0]).toBeCloseTo(8, 9);
    expect(spec.at[1]).toBeCloseTo(16, 9);
    expect(spec.height).toBe(2);
    expect(spec.rotation).toBeCloseTo(Math.PI / 2, 9);
  });

  it('gives a new insert the attributes of its definitions in order, the constant ones left out, values by tag', () => {
    const record = block('B', { tag: 'ONE', value: 'a' }, { tag: 'FIXED', value: 'k', constant: true }, { tag: 'TWO', value: 'b' });
    const insert = insertOf(record);
    fillNewInsert(insert, styles, new Map([['two', 'typed']]));
    expect([...insertValues(insert)]).toEqual([['ONE', 'a'], ['TWO', 'typed']]);
    expect(insert.seqend).toBeInstanceOf(Seqend);
  });

  it('a block without attributes gives its insert none and no SEQEND', () => {
    const insert = insertOf(block('PLAIN'));
    fillNewInsert(insert, styles);
    expect(insert.attributes).toEqual([]);
    expect(insert.seqend).toBeNull();
  });
});

describe('ATTSYNC (D17)', () => {
  it('adds the new definition, removes the gone one, keeps the values, and follows the definition', () => {
    const record = block('B', { tag: 'A', value: 'da', at: [0, 0] }, { tag: 'B', value: 'db', at: [0, -2] });
    const insert = insertOf(record, [100, 100]);
    fillNewInsert(insert, styles);
    fillValues(insert, { A: 'mine', B: 'mine too' });
    // The block changes: B goes, C comes, A moves and grows.
    const [a, b] = record.entities as AttributeDefinition[];
    record.entities.splice(record.entities.indexOf(b), 1);
    record.entities.push(defineAttribute(attributeSpec({ tag: 'C', value: 'dc', at: [0, -4] }), styles));
    changeAttributeDefinition(a, { at: [5, 0], height: 3 }, styles);
    const report = syncInsert(insert, styles);
    expect(report).toEqual({ added: ['C'], removed: ['B'], kept: ['A'] });
    expect([...insertValues(insert)]).toEqual([['A', 'mine'], ['C', 'dc']]);
    expect(insert.attributes[0].insertPoint.x).toBe(105);
    expect(insert.attributes[0].height).toBe(3);
  });

  it('an attribute whose position is locked keeps its place', () => {
    const record = block('B', { tag: 'A', at: [0, 0], lockPosition: true });
    const insert = insertOf(record);
    fillNewInsert(insert, styles);
    insert.attributes[0].insertPoint = new XYZ(7, 7, 0);
    changeAttributeDefinition(record.entities[0] as AttributeDefinition, { at: [1, 1] }, styles);
    syncInsert(insert, styles);
    expect(insert.attributes[0].insertPoint.x).toBe(7);
  });

  it('matches tags without regard to case', () => {
    const record = block('B', { tag: 'Name' });
    const insert = insertOf(record);
    insert.attributes = [attributeFor(record.entities[0] as AttributeDefinition, placementOf(insert), styles, 'kept')];
    insert.attributes[0].tagName = 'NAME';
    expect(syncInsert(insert, styles).kept).toEqual(['Name']);
    expect(insert.attributes[0].value).toBe('kept');
  });
});

describe('filling values all at once (D17, D11)', () => {
  it('sets the values by tag, reports the unknown tags, leaves the other attributes', () => {
    const record = block('B', { tag: 'A' }, { tag: 'B', value: 'keep' });
    const insert = insertOf(record);
    fillNewInsert(insert, styles);
    const report = fillValues(insert, { a: 'x', ZZ: 'y' });
    expect(report).toEqual({ changed: ['A'], unknown: ['ZZ'] });
    expect([...insertValues(insert)]).toEqual([['A', 'x'], ['B', 'keep']]);
  });
});

describe('the values of the inserts as rows (D17)', () => {
  it('has the definitions as columns, a row for each insert, constants filled in, and CSV that quotes', () => {
    const record = block('B', { tag: 'NAME' }, { tag: 'KIND', value: 'fixed', constant: true }, { tag: 'NOTE' });
    const [one, two] = [insertOf(record), insertOf(record)];
    one.handle = 0x2a;
    fillNewInsert(one, styles, new Map([['NAME', 'A; "b"'], ['NOTE', 'x']]));
    fillNewInsert(two, styles, new Map([['NAME', 'plain']]));
    const other = insertOf(block('OTHER'));
    const table = attributeTable(record, [one, other, two]);
    expect(table.columns).toEqual(['NAME', 'KIND', 'NOTE']);
    expect(table.rows.map((row) => row.values)).toEqual([['A; "b"', 'fixed', 'x'], ['plain', 'fixed', '']]);
    expect(table.rows[0].handle).toBe('2A');
    expect(attributesCsv(table)).toBe('Handle;NAME;KIND;NOTE\r\n2A;"A; ""b""";fixed;x\r\n;plain;fixed;');
  });
});

describe('fields: attributes that fill themselves in (D11)', () => {
  const context: FieldContext = { scale: 500, date: new Date(2026, 11, 14), coordinateSystem: 'Belgian Lambert 72', sheetNumber: 2, sheetName: 'Plan', drawingName: 'P-17', sheetCount: 3 };

  it('is kept on the ATTDEF as Mercator data, the value staying plain text', () => {
    const definition = defineAttribute(attributeSpec({ tag: 'SCALE', value: '1:100', field: { kind: 'scale', format: null } }), styles);
    expect(fieldOf(definition)).toEqual({ kind: 'scale', format: null });
    expect(definition.value).toBe('1:100');
    setField(definition, null);
    expect(fieldOf(definition)).toBeNull();
  });

  it('gives the text of every kind', () => {
    expect(fieldText({ kind: 'scale', format: null }, context)).toBe('1:500');
    expect(fieldText({ kind: 'date', format: null }, context)).toBe('14/12/2026');
    expect(fieldText({ kind: 'date', format: 'yyyy-MM-dd' }, context)).toBe('2026-12-14');
    expect(fieldText({ kind: 'coordinateSystem', format: null }, context)).toBe('Belgian Lambert 72');
    // A code Mercator knows by name is written with its name, as a plan says it.
    expect(fieldText({ kind: 'coordinateSystem', format: null }, { ...context, coordinateSystem: 'EPSG:31370' })).toBe('Lambert 72 (EPSG:31370)');
    expect(fieldText({ kind: 'sheetNumber', format: null }, context)).toBe('2');
    expect(fieldText({ kind: 'sheetName', format: null }, context)).toBe('Plan');
    expect(fieldText({ kind: 'drawingName', format: null }, context)).toBe('P-17');
    expect(fieldText({ kind: 'sheetCount', format: null }, context)).toBe('3');
    expect(fieldText({ kind: 'scale', format: 'Schaal 1/{n}' }, context)).toBe('Schaal 1/500');
    expect(formatDate(new Date(2026, 0, 5), 'dd.MM.yy')).toBe('05.01.26');
  });

  it('the values to write: only fields the context knows', () => {
    const values = fieldValues(
      [
        { tag: 'SCALE', field: { kind: 'scale', format: null } },
        { tag: 'PLAIN', field: null },
        { tag: 'CRS', field: { kind: 'coordinateSystem', format: null } },
        { tag: 'DATE', field: { kind: 'date', format: null } },
      ],
      // Annotation PRD D43: without a date the date field keeps its text, as when another sheet is renamed.
      { ...context, coordinateSystem: null, date: null },
    );
    expect([...values]).toEqual([['SCALE', '1:500']]);
  });
});

describe('a loose-text title block becomes a block with attributes (D11, D24)', () => {
  const text = (value: string, x: number, y: number): TextEntity => {
    const entity = new TextEntity();
    entity.value = value;
    entity.insertPoint = new XYZ(x, y, 0);
    entity.height = 2.5;
    return entity;
  };

  it('lists the texts of the sheet with a proposed name, in the order of the paper, with fields for a scale and a date', () => {
    const entities: { handle: string; entity: Entity }[] = [
      { handle: '1', entity: text('Plan Noord', 10, 5) },
      { handle: '2', entity: text('1:500', 10, 20) },
      { handle: '3', entity: text('14/12/2026', 40, 20) },
      { handle: '4', entity: text('Plan Noord', 40, 5) },
      { handle: '5', entity: new Line() },
      { handle: '6', entity: text('  ', 0, 0) },
    ];
    const list = titleBlockCandidates(sheetTexts(entities));
    expect(list.map((c) => [c.handle, c.name, c.field])).toEqual([
      ['2', 'SCALE', 'scale'],
      ['3', 'DATE', 'date'],
      ['1', 'PLAN_NOORD', null],
      ['4', 'PLAN_NOORD_2', null],
    ]);
    expect(tagFromText('Ontworpen door: Jan')).toBe('ONTWORPEN_DOOR_JAN');
    expect(tagFromText('???')).toBe('TEXT');
  });

  it('makes the shapes of the block: ticked texts as emptied definitions in their place, the rest as they are, the viewports left out', () => {
    const [name, label, frame] = [text('Plan Noord', 10, 5), text('Schaal', 1, 1), new Line()];
    const shapes = titleBlockShapes(
      [
        { handle: '1', entity: name },
        { handle: '2', entity: label },
        { handle: '3', entity: frame },
        { handle: '4', entity: new Viewport() },
      ],
      [{ handle: '1', name: 'TITLE', field: null }],
      styles,
    );
    expect(shapes).toHaveLength(3);
    const definition = shapes[0] as AttributeDefinition;
    expect(definition).toBeInstanceOf(AttributeDefinition);
    expect(definition.tagName).toBe('TITLE');
    expect(definition.value).toBe('');
    expect(definition.height).toBe(2.5);
    expect(definition.insertPoint.x).toBe(10);
    expect(shapes[1]).toBe(label);
    expect(shapes[2]).toBe(frame);
  });

  it('a ticked scale keeps its field on the definition, an MTEXT becomes a multiline one', () => {
    const scale = attributeFromText(text('1:500', 3, 3), 'SCALE', { kind: 'scale', format: null }, styles);
    expect(fieldOf(scale)).toEqual({ kind: 'scale', format: null });
    expect(scale.value).toBe('');
    const mtext = new MText();
    mtext.value = 'Client\\Pname';
    mtext.height = 3;
    mtext.rectangleWidth = 40;
    const definition = attributeFromText(mtext, 'CLIENT', null, styles);
    expect(definition.mText?.rectangleWidth).toBe(40);
    expect(definition.value).toBe('');
  });
});
