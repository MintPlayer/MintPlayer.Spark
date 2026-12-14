import { AttributeEntity, AttributeFlags, BlockRecord, COMMENT_APP, Insert, Layer, Line, pointMarksOf, readKeyValues, readText, setPointMarks, setSurveyPoint, SURVEY_APP, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { COMMENT_TAG, commentOf, setComment } from './comments';
import { applyProperties, matchesQuery, propertyValue, selectionProperties, type PropertyTables } from './properties';

// A shape's comment (styles PRD D13, D42): a MERCATOR_COMMENT xdata string, also an invisible ATTRIB on a symbol's INSERT.

const layer = new Layer('0');
const tables: PropertyTables = { layer: () => layer, lineType: () => null };

const line = (): Line => {
  const result = new Line();
  result.layer = layer;
  result.endPoint = new XYZ(1, 0, 0);
  return result;
};

const insert = (): Insert => {
  const result = new Insert();
  result.layer = layer;
  result.block = new BlockRecord('Boom');
  result.insertPoint = new XYZ(3, 4, 0);
  return result;
};

describe('commentOf and setComment', () => {
  it('has no comment until one is set', () => {
    expect(commentOf(line())).toBe('');
  });

  it('keeps the comment as MERCATOR_COMMENT xdata, and reads it back', () => {
    const l = line();
    setComment(l, 'Paal, hoek perceel 12');
    expect(commentOf(l)).toBe('Paal, hoek perceel 12');
    expect(readText(l, COMMENT_APP)).toBe('Paal, hoek perceel 12');
  });

  it('keeps a long comment whole, in strings of at most 255 bytes', () => {
    const l = line();
    const long = 'é'.repeat(400);
    setComment(l, long);
    expect(commentOf(l)).toBe(long);
    expect(l.extendedData?.[0].records.length).toBeGreaterThan(1);
  });

  it('an empty comment takes the group away', () => {
    const l = line();
    setComment(l, 'x');
    setComment(l, '');
    expect(commentOf(l)).toBe('');
    expect(l.extendedData ?? []).toEqual([]);
  });

  it('a symbol\'s INSERT also carries it as an invisible ATTRIB tagged COMMENT, made when it is missing', () => {
    const i = insert();
    setComment(i, 'Boom 40 cm');
    expect(i.attributes).toHaveLength(1);
    const attribute = i.attributes[0];
    expect(attribute).toBeInstanceOf(AttributeEntity);
    expect([attribute.tagName, attribute.value]).toEqual([COMMENT_TAG, 'Boom 40 cm']);
    expect(attribute.flags & AttributeFlags.Hidden).toBe(AttributeFlags.Hidden);
    expect(attribute.insertPoint).toEqual(i.insertPoint);
    expect(attribute.layer).toBe(layer);
    setComment(i, 'Boom 50 cm');
    expect(i.attributes).toHaveLength(1);
    expect(i.attributes[0].value).toBe('Boom 50 cm');
  });

  it('reads and sets the comment a Pythagoras point brought in its ATTRIB `Comment`, its code (#802, D2)', () => {
    const i = insert();
    const code = new AttributeEntity();
    code.tagName = 'Comment';
    code.value = 'tp';
    i.attributes.push(code);
    expect(commentOf(i)).toBe('tp');
    setComment(i, 'boom');
    expect(i.attributes).toEqual([code]);
    expect([code.value, code.flags, commentOf(i)]).toEqual(['boom', AttributeFlags.None, 'boom']);
    setComment(i, '');
    expect([i.attributes, commentOf(i)]).toEqual([[], '']);
  });

  it('leaves the INSERT\'s other attributes alone, and takes only the COMMENT one away when the comment is cleared', () => {
    const i = insert();
    const other = new AttributeEntity();
    other.tagName = 'NAAM';
    other.value = 'es';
    i.attributes.push(other);
    setComment(i, 'x');
    expect(i.attributes).toHaveLength(2);
    setComment(i, '');
    expect(i.attributes).toEqual([other]);
  });
});

describe('the Comment row', () => {
  it('is a text row of every shape, shared or varying across a selection', () => {
    const a = line();
    const b = line();
    setComment(a, 'één');
    expect(selectionProperties([a]).find((r) => r.key === 'comment')).toMatchObject({ kind: 'text', value: 'één', readOnly: false });
    expect(selectionProperties([a, b]).find((r) => r.key === 'comment')).toMatchObject({ varies: true, value: null });
    expect(propertyValue(b, 'comment')).toBe('');
  });

  it('is edited like the other rows, a whole selection at once', () => {
    const shapes = [line(), line(), insert()];
    for (const shape of shapes) expect(applyProperties(shape, [{ key: 'comment', value: 'gemeenschappelijk' }], tables)).toEqual([]);
    expect(shapes.map(commentOf)).toEqual(['gemeenschappelijk', 'gemeenschappelijk', 'gemeenschappelijk']);
    expect((shapes[2] as Insert).attributes[0].value).toBe('gemeenschappelijk');
  });
});

describe('quick select: comment contains', () => {
  it('matches a comment that holds the text, whatever its case', () => {
    const l = line();
    setComment(l, 'Hoek van perceel 12');
    const contains = (value: string) => matchesQuery(l, { type: null, property: 'comment', operator: 'contains', value });
    expect(contains('perceel')).toBe(true);
    expect(contains('PERCEEL 12')).toBe(true);
    expect(contains('weg')).toBe(false);
    expect(matchesQuery(line(), { type: null, property: 'comment', operator: 'contains', value: 'perceel' })).toBe(false);
  });
});

describe('a survey point whose code is corrected (leftovers PRD D17)', () => {
  const point = (): Insert => {
    const i = insert();
    setSurveyPoint(i, { number: '1', code: 'tp' });
    setPointMarks(i, { doubts: ['code', 'kind'] });
    return i;
  };
  const doubtsOf = (i: Insert) => pointMarksOf(readKeyValues(i, SURVEY_APP)).doubts;

  it('loses the doubt about its code, and keeps the others', () => {
    const i = point();
    setComment(i, 'boom');
    expect([commentOf(i), doubtsOf(i)]).toEqual(['boom', ['kind']]);
  });

  it('keeps its doubts when the text is the code it has', () => {
    const i = point();
    setComment(i, 'tp');
    expect(doubtsOf(i)).toEqual(['code', 'kind']);
  });
});
