import { describe, expect, it } from 'vitest';
import { annotationKind, HiddenObjects, orderPlaces, selectionOfGroups, type Placed } from './order-groups';

const sibling = (handle: string, place: number): Placed => ({ handle, place });
// Five entities drawn in the order A to E.
const row = [sibling('A', 0), sibling('B', 1), sibling('C', 2), sibling('D', 3), sibling('E', 4)];
const drawnOrder = (places: Map<string, number>): string[] =>
  row
    .map((s) => ({ handle: s.handle, place: places.get(s.handle) ?? s.place }))
    .sort((a, b) => a.place - b.place)
    .map((s) => s.handle);

describe('draw order places (§5.41)', () => {
  it('brings entities to the front above every other, keeping their own order', () => {
    const places = orderPlaces(row, ['B', 'A'], 'front')!;
    expect(drawnOrder(places)).toEqual(['C', 'D', 'E', 'A', 'B']);
    expect([...places.keys()].sort()).toEqual(['A', 'B']);
  });

  it('sends entities to the back below every other', () => {
    expect(drawnOrder(orderPlaces(row, ['D', 'E'], 'back')!)).toEqual(['D', 'E', 'A', 'B', 'C']);
  });

  it('puts entities above a reference, between it and the next one', () => {
    expect(drawnOrder(orderPlaces(row, ['A', 'E'], 'above', 'B')!)).toEqual(['B', 'A', 'E', 'C', 'D']);
  });

  it('puts entities above the topmost reference at the front', () => {
    expect(drawnOrder(orderPlaces(row, ['A'], 'above', 'E')!)).toEqual(['B', 'C', 'D', 'E', 'A']);
  });

  it('puts entities under a reference, between the one before it and it', () => {
    expect(drawnOrder(orderPlaces(row, ['E'], 'under', 'C')!)).toEqual(['A', 'B', 'E', 'C', 'D']);
  });

  it('puts entities under the bottom reference at the back', () => {
    expect(drawnOrder(orderPlaces(row, ['E'], 'under', 'A')!)).toEqual(['E', 'A', 'B', 'C', 'D']);
  });

  it('works at the places a new entity has, 2^40 up', () => {
    const base = 2 ** 40;
    const high = [sibling('1', 5), sibling('2', base + 0x100), sibling('3', base + 0x101)];
    const places = orderPlaces(high, ['1'], 'above', '2')!;
    expect(places.get('1')!).toBeGreaterThan(base + 0x100);
    expect(places.get('1')!).toBeLessThan(base + 0x101);
  });

  it('refuses a reference among the entities it moves, an unknown one, and a gap too small to divide', () => {
    expect(orderPlaces(row, ['A', 'B'], 'above', 'B')).toBeNull();
    expect(orderPlaces(row, ['A'], 'above', 'Z')).toBeNull();
    expect(orderPlaces(row, ['A'], 'above')).toBeNull();
    const tight = [sibling('X', 1), sibling('Y', 1), sibling('Z', 5)];
    expect(orderPlaces(tight, ['Z'], 'above', 'X')).toBeNull();
  });

  it('moves nothing when nothing else is drawn with it', () => {
    const alone = [sibling('A', 7)];
    expect(orderPlaces(alone, ['A'], 'front')!.get('A')).toBe(7);
    expect(orderPlaces(alone, ['A'], 'back')!.get('A')).toBe(7);
  });
});

describe('annotations (TEXTTOFRONT)', () => {
  it('names the kinds of text, dimensions and leaders', () => {
    expect(annotationKind('TextEntity')).toBe('text');
    expect(annotationKind('MText')).toBe('text');
    expect(annotationKind('DimensionLinear')).toBe('dimension');
    expect(annotationKind('DimensionRadius')).toBe('dimension');
    expect(annotationKind('Leader')).toBe('leader');
    expect(annotationKind('MultiLeader')).toBe('leader');
    expect(annotationKind('Line')).toBeNull();
  });
});

describe('hidden objects (§5.41)', () => {
  it('hides what it is told to, and shows it again with the rest', () => {
    const hidden = new HiddenObjects();
    expect(hidden.isHidden('A')).toBe(false);
    hidden.hide(['A', 'B']);
    expect(hidden.isHidden('A')).toBe(true);
    expect(hidden.isHidden('C')).toBe(false);
    expect(hidden.active).toBe(true);
    hidden.unisolate();
    expect(hidden.isHidden('A')).toBe(false);
    expect(hidden.active).toBe(false);
  });

  it('isolates: everything else is hidden, but what is made after it', () => {
    const hidden = new HiddenObjects();
    hidden.isolate(['1A'], 0x100);
    expect(hidden.isHidden('1A')).toBe(false);
    expect(hidden.isHidden('1B')).toBe(true);
    expect(hidden.isHidden('100')).toBe(false);
    expect(hidden.isHidden('1FF')).toBe(false);
    hidden.hide(['1A']);
    expect(hidden.isHidden('1A')).toBe(true);
  });

  it('is what the worker states, taken again by the page', () => {
    const hidden = new HiddenObjects();
    hidden.hide(['A']);
    hidden.isolate(['B'], 0x20);
    const copy = HiddenObjects.from(hidden.state());
    expect(copy.isHidden('A')).toBe(true);
    expect(copy.isHidden('B')).toBe(false);
    expect(copy.isHidden('C')).toBe(true);
    expect(copy.isHidden('20')).toBe(false);
  });
});

describe('group selection (§5.41)', () => {
  const groups = [
    { handle: '50', name: 'ONE', description: '', selectable: true, members: ['A', 'B'] },
    { handle: '51', name: 'TWO', description: '', selectable: false, members: ['B', 'C'] },
    { handle: '52', name: '*A1', description: '', selectable: true, members: ['B', 'D'] },
  ];

  it('takes every member of each selectable group a handle is in', () => {
    expect(selectionOfGroups(groups, 'A').sort()).toEqual(['A', 'B']);
    expect(selectionOfGroups(groups, 'B').sort()).toEqual(['A', 'B', 'D']);
  });

  it('leaves a handle in no selectable group as it is', () => {
    expect(selectionOfGroups(groups, 'C')).toEqual(['C']);
    expect(selectionOfGroups(groups, 'Z')).toEqual(['Z']);
  });
});
