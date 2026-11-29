import { emptyTables, type Content, type Entity } from './model';
import { applyOps, History, Outbox, type Op } from './ops';

const point = (x: number, y: number): Entity => ({ type: 'point', layer: '0', at: [x, y] });

function content(): Content {
  return { tables: emptyTables(), entities: new Map() };
}

describe('operations', () => {
  it('returns an inverse that restores the content', () => {
    const c = content();
    c.entities.set('a000000000000000', point(1, 1));
    const before = structuredClone(c);
    const inverse = applyOps(c, [
      { op: 'upsert', id: 'a000000000000000', value: point(2, 2) },
      { op: 'upsert', id: 'b000000000000000', value: point(3, 3) },
      { op: 'delete', id: 'a000000000000000' },
      { op: 'table', path: ['layers', 'GEBOUW'], value: { color: { aci: 1 }, linetype: 'Continuous' } },
      { op: 'table', path: ['layers', '0', 'color'], value: { aci: 3 } },
      { op: 'table-remove', path: ['textStyles', 'Standard'] },
    ]);
    expect(c.entities.size).toBe(1);
    expect(c.tables.layers['GEBOUW'].color.aci).toBe(1);
    applyOps(c, inverse);
    expect(c).toEqual(before);
  });

  it('skips changes that change nothing and refuses prototype paths', () => {
    const c = content();
    expect(applyOps(c, [{ op: 'delete', id: 'f000000000000000' }])).toEqual([]);
    expect(() => applyOps(c, [{ op: 'table', path: ['__proto__', 'x'], value: 1 }])).toThrow();
  });

  it('copies table values, so a later edit of the caller object changes nothing', () => {
    const c = content();
    const layer = { color: { aci: 5 }, linetype: 'Continuous' };
    applyOps(c, [{ op: 'table', path: ['layers', 'X'], value: layer }]);
    layer.color.aci = 9;
    expect(c.tables.layers['X'].color.aci).toBe(5);
  });
});

describe('history', () => {
  it('undoes and redoes, sending every step to the sink', () => {
    const c = content();
    const sent: Op[][] = [];
    const history = new History(c, (ops) => sent.push(ops));
    history.run('Point', [{ op: 'upsert', id: 'a000000000000000', value: point(1, 1) }]);
    history.run('Move', [{ op: 'upsert', id: 'a000000000000000', value: point(5, 5) }]);
    expect(history.undoLabel).toBe('Move');

    history.undo();
    expect(c.entities.get('a000000000000000')).toEqual(point(1, 1));
    history.undo();
    expect(c.entities.size).toBe(0);
    expect(history.canUndo).toBe(false);

    history.redo();
    history.redo();
    expect(c.entities.get('a000000000000000')).toEqual(point(5, 5));
    expect(sent).toHaveLength(6);
    expect(sent[2]).toEqual([{ op: 'upsert', id: 'a000000000000000', value: point(1, 1) }]);
  });

  it('drops the redo steps when a new command runs, and ignores commands that change nothing', () => {
    const history = new History(content(), () => {});
    history.run('Point', [{ op: 'upsert', id: 'a000000000000000', value: point(1, 1) }]);
    history.undo();
    expect(history.canRedo).toBe(true);
    expect(history.run('Nothing', [{ op: 'delete', id: 'b000000000000000' }])).toBeNull();
    expect(history.canRedo).toBe(true);
    history.run('Other', [{ op: 'upsert', id: 'c000000000000000', value: point(2, 2) }]);
    expect(history.canRedo).toBe(false);
  });
});

describe('outbox', () => {
  it('keeps the last operation per entity and the tables in order', () => {
    const outbox = new Outbox();
    outbox.push([
      { op: 'upsert', id: 'a000000000000000', value: point(1, 1) },
      { op: 'table', path: ['layers', 'A'], value: { color: {}, linetype: 'Continuous' } },
      { op: 'upsert', id: 'a000000000000000', value: point(2, 2) },
      { op: 'delete', id: 'b000000000000000' },
    ]);
    expect(outbox.size).toBe(3);
    const taken = outbox.take();
    expect(taken.map((o) => o.op)).toEqual(['table', 'upsert', 'delete']);
    expect(taken[1]).toEqual({ op: 'upsert', id: 'a000000000000000', value: point(2, 2) });
    expect(outbox.size).toBe(0);
  });

  it('puts a failed save back behind newer edits', () => {
    const outbox = new Outbox();
    outbox.push([{ op: 'upsert', id: 'a000000000000000', value: point(1, 1) }, { op: 'upsert', id: 'b000000000000000', value: point(1, 1) }]);
    const failed = outbox.take();
    outbox.push([{ op: 'upsert', id: 'a000000000000000', value: point(9, 9) }]);
    outbox.putBack(failed);
    const retried = outbox.take();
    expect(retried).toHaveLength(2);
    expect(retried.find((o) => o.op === 'upsert' && o.id === 'a000000000000000')).toEqual({ op: 'upsert', id: 'a000000000000000', value: point(9, 9) });
  });

  it('splits a large backlog into saves of at most the server limit', () => {
    const outbox = new Outbox();
    outbox.push(Array.from({ length: 25 }, (_, i) => ({ op: 'delete' as const, id: i.toString(16).padStart(16, '0') })));
    expect(outbox.take(10)).toHaveLength(10);
    expect(outbox.size).toBe(15);
  });
});
