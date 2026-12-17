import { BlockRecord, Insert, Layer, PartEncoder, TextStyle, XYZ } from '@mintplayer/mercator-cad';
import { attributeSpec, defineAttribute, fillNewInsert } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { numberInsert } from './annotation-modify';

// A new insert's attributes are saved with it (docs/mercator_pcb_PRD.md §5.7, the hand check): a record travels with the entity
// that owns it, so an attribute owned by the layout was written as a bare reference, and came back blank after a reload. That
// emptied every placed part's designator and value, on the sheets and on the board, and the attributes of a block's INSERT.

const standard = new TextStyle('Standard');
const styles = (name: string): TextStyle | null => (name.toUpperCase() === 'STANDARD' ? standard : null);

describe('numberInsert', () => {
  it('gives the attributes and their end to the insert, so its records carry them', () => {
    const layout = new BlockRecord('*Paper_Space');
    layout.handle = 0x1b;
    const part = new BlockRecord('Part');
    part.handle = 0x30;
    for (const tag of ['DESIGNATOR', 'VALUE']) {
      const definition = defineAttribute(attributeSpec({ tag, prompt: tag, value: '?' }), styles);
      definition.owner = part;
      part.entities.push(definition);
    }
    const insert = new Insert();
    insert.block = part;
    insert.insertPoint = new XYZ(0, 0, 0);
    fillNewInsert(insert, styles, new Map([['DESIGNATOR', 'U1'], ['VALUE', 'LM358']]));
    insert.handle = 0xa2;
    insert.owner = layout;
    insert.layer = Object.assign(new Layer('Schematic'), { handle: 0x40 });
    let next = 0xa3;
    numberInsert(insert, () => next++);

    expect(insert.attributes.map((attribute) => attribute.owner)).toEqual([insert, insert]);
    expect(insert.seqend?.owner).toBe(insert);
    const records = new PartEncoder().entity(insert, 0);
    expect(records.map(([handle, record]) => [handle, record.$t, record['tagName'] ?? null, record['value'] ?? null])).toEqual([
      ['A2', 'Insert', null, null],
      ['A3', 'AttributeEntity', 'DESIGNATOR', 'U1'],
      ['A4', 'AttributeEntity', 'VALUE', 'LM358'],
      ['A5', 'Seqend', null, null],
    ]);
  });
});
