import {
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  PartEncoder,
  PartialDocument,
  Point,
  toRecords,
  XY,
  XYZ,
  type Entity,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import {
  cellChainAt,
  connectVertices,
  detachMoved,
  detachShared,
  detachVertices,
  followNodes,
  syncLinks,
  hasStaleLinks,
  keepLinks,
  linkedVertices,
  linkNew,
  linksOf,
  moveNode,
  nodeAt,
  relinkCopies,
  setLinks,
  staleLinkCount,
  vertexSlots,
  type NodeId,
} from './nodes';

// Nodes (D11, PRD §5.42): a vertex keeps its coordinate and names its node in the entity's own MERCATOR xdata.

let handles = 0x100;
const next = (entity: Entity): Entity => {
  entity.handle = handles++;
  return entity;
};

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const l = new Line();
  l.startPoint = new XYZ(x0, y0, 0);
  l.endPoint = new XYZ(x1, y1, 0);
  return next(l) as Line;
}

function polyline(...points: [number, number][]): LwPolyline {
  const p = new LwPolyline();
  p.vertices = points.map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  return next(p) as LwPolyline;
}

function point(x: number, y: number): Point {
  const p = new Point();
  p.location = new XYZ(x, y, 0);
  return next(p) as Point;
}

let junctions = 1;
const junction = (): NodeId => `J${(junctions++).toString(16).toUpperCase()}`;
const at = (entity: Entity) => vertexSlots(entity).map((slot) => slot.at);

describe('vertices', () => {
  it('a line has two, a polyline one for each of its vertices, a point one', () => {
    expect(at(line(0, 0, 5, 1))).toEqual([[0, 0], [5, 1]]);
    expect(at(polyline([0, 0], [1, 1], [2, 0]))).toEqual([[0, 0], [1, 1], [2, 0]]);
    expect(at(point(3, 4))).toEqual([[3, 4]]);
  });

  it('an entity of another type has none', () => {
    expect(vertexSlots({ objectName: () => 'CIRCLE' } as unknown as Entity)).toEqual([]);
  });

  it('a slot moves its vertex', () => {
    const l = line(0, 0, 5, 1);
    vertexSlots(l)[1].move([7, 8]);
    expect(at(l)).toEqual([[0, 0], [7, 8]]);
    const p = polyline([0, 0], [1, 1]);
    vertexSlots(p)[0].move([-1, -2]);
    expect(at(p)).toEqual([[-1, -2], [1, 1]]);
  });
});

describe('links in xdata', () => {
  it('are read back as they were set, with the node point', () => {
    const l = line(0, 0, 5, 1);
    setLinks(l, new Map([[1, { node: 'J1A', at: [5, 1] }]]));
    expect(linksOf(l)).toEqual(new Map([[1, { node: 'J1A', at: [5, 1] }]]));
    expect(l.extendedData?.length).toBe(1);
    expect(l.extendedData![0].appId.name).toBe('MERCATOR');
  });

  it('name a point entity by its handle', () => {
    const l = line(0, 0, 5, 1);
    setLinks(l, new Map([[0, { node: 'H2F', at: [0, 0] }]]));
    expect(linksOf(l).get(0)?.node).toBe('H2F');
    expect(l.extendedData![0].records.some((r) => r.tag === 'ExtendedDataHandle' && r.handle === 0x2f)).toBe(true);
  });

  it('are replaced, and an empty set takes the xdata away, leaving other applications', () => {
    const l = line(0, 0, 5, 1);
    l.addExtendedData({ appId: { name: 'OTHER' }, records: [] } as never);
    setLinks(l, new Map([[0, { node: 'J1', at: [0, 0] }]]));
    setLinks(l, new Map([[1, { node: 'J2', at: [5, 1] }]]));
    expect([...linksOf(l).keys()]).toEqual([1]);
    expect(l.extendedData!.length).toBe(2);
    setLinks(l, new Map());
    expect(linksOf(l).size).toBe(0);
    expect(l.extendedData!.map((d) => d.appId.name)).toEqual(['OTHER']);
  });

  it('keep their place among the other applications, so a line moved and moved back is as it was (field scans PRD S18)', () => {
    const l = line(0, 0, 5, 1);
    setLinks(l, new Map([[0, { node: 'J1', at: [0, 0] }]]));
    l.addExtendedData({ appId: { name: 'OTHER' }, records: [] } as never);
    setLinks(l, new Map([[0, { node: 'J1', at: [0, 0.5] }]]));
    expect(l.extendedData!.map((d) => d.appId.name)).toEqual(['MERCATOR', 'OTHER']);
    expect(linksOf(l).get(0)?.at).toEqual([0, 0.5]);
  });

  it('survive the records an entity is stored as', () => {
    const document = new CadDocument();
    [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports].forEach(
      (table, i) => (table.handle = 1 + i),
    );
    const layer = new Layer('0');
    layer.handle = 0x10;
    document.layers.add(layer);
    const model = new BlockRecord(blockModelSpaceName);
    model.handle = 0x11;
    document.blockRecords.add(model);
    const l = line(0, 0, 5, 1);
    l.layer = layer;
    l.owner = model;
    setLinks(l, new Map([[1, { node: 'J1A', at: [5, 1] }]]));
    const partial = PartialDocument.open(toRecords(document));
    const records = JSON.parse(JSON.stringify(new PartEncoder().entity(l, 0)));
    const copy = partial.detached(records)[0] as Entity;
    expect(linksOf(copy)).toEqual(new Map([[1, { node: 'J1A', at: [5, 1] }]]));
  });
});

describe('connect', () => {
  it('gives two vertices at one point a shared junction', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    const far = line(9, 9, 10, 10);
    const result = connectVertices([a, b, far], 0.001, junction);
    expect(result.changed).toEqual(new Set([a, b]));
    expect(result.nodes).toBe(1);
    const na = linksOf(a).get(1)!;
    const nb = linksOf(b).get(0)!;
    expect(na.node).toBe(nb.node);
    expect(na.node.startsWith('J')).toBe(true);
    expect(na.at).toEqual([5, 0]);
    expect(linksOf(far).size).toBe(0);
  });

  it('takes a point entity there as the node', () => {
    const a = line(0, 0, 5, 0);
    const p = point(5, 0);
    const result = connectVertices([a, p], 0.001, junction);
    expect(linksOf(a).get(1)?.node).toBe(`H${p.handle.toString(16).toUpperCase()}`);
    expect(result.changed.has(p)).toBe(false);
  });

  it('joins a vertex to the node a neighbour already has', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    const c = line(5, 0, 9, 0);
    setLinks(a, new Map([[1, { node: 'J77', at: [5, 0] }]]));
    setLinks(b, new Map([[0, { node: 'J77', at: [5, 0] }]]));
    const result = connectVertices([a, b, c], 0.001, junction);
    expect(result.changed).toEqual(new Set([c]));
    expect(linksOf(c).get(0)?.node).toBe('J77');
  });

  it('leaves two vertices of one entity at one point (a closed polyline) joined too', () => {
    const p = polyline([0, 0], [4, 0], [0, 0]);
    connectVertices([p], 0.001, junction);
    expect(linksOf(p).get(0)?.node).toBe(linksOf(p).get(2)?.node);
  });
});

describe('moving a node', () => {
  it('moves every vertex that names it, and the point entity', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    const p = point(5, 0);
    const c = line(8, 8, 9, 9);
    connectVertices([a, b, p, c], 0.001, junction);
    const moved = moveNode([a, b, p, c], linksOf(a).get(1)!.node, [6, 1]);
    expect([...moved.keys()]).toEqual([a, b, p]);
    expect(at(a)[1]).toEqual([6, 1]);
    expect(at(b)[0]).toEqual([6, 1]);
    expect(at(p)[0]).toEqual([6, 1]);
    expect(at(c)).toEqual([[8, 8], [9, 9]]);
    expect(linksOf(a).get(1)?.at).toEqual([6, 1]);
    expect(linksOf(b).get(0)?.at).toEqual([6, 1]);
  });
});

describe('detach', () => {
  it('frees the vertices named, keeping the others linked', () => {
    const a = polyline([0, 0], [5, 0], [5, 5]);
    setLinks(a, new Map([[0, { node: 'J1', at: [0, 0] }], [1, { node: 'J2', at: [5, 0] }]]));
    expect(detachVertices(a, [[5, 0]])).toBe(1);
    expect([...linksOf(a).keys()]).toEqual([0]);
  });

  it('frees every vertex without a list', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[0, { node: 'J1', at: [0, 0] }], [1, { node: 'J2', at: [5, 0] }]]));
    expect(detachVertices(a, null)).toBe(2);
    expect(linksOf(a).size).toBe(0);
    expect(detachVertices(a, null)).toBe(0);
  });
});

describe('detaching what a selection shares with the rest', () => {
  it('frees a selected vertex whose node an unselected entity names', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    connectVertices([a, b], 0.001, junction);
    expect(detachShared([a], [b])).toBe(1);
    expect(linksOf(a).size).toBe(0);
    expect(linksOf(b).size).toBe(1);
  });

  it('keeps a node whose every vertex is selected', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    connectVertices([a, b], 0.001, junction);
    expect(detachShared([a, b], [])).toBe(0);
    expect(linksOf(a).size).toBe(1);
  });

  it('keeps a point entity node when the point is selected too, and frees it when it is not', () => {
    const a = line(0, 0, 5, 0);
    const p = point(5, 0);
    connectVertices([a, p], 0.001, junction);
    expect(detachShared([a, p], [])).toBe(0);
    expect(detachShared([a], [p])).toBe(1);
    expect(linksOf(a).size).toBe(0);
  });
});

describe('links kept through a rebuild', () => {
  it('stay on the vertices that kept their point, by position', () => {
    const before = polyline([0, 0], [5, 0], [5, 5]);
    setLinks(before, new Map([[0, { node: 'J1', at: [0, 0] }], [2, { node: 'J2', at: [5, 5] }]]));
    // A trim: the first vertex stays, the last is cut back to a new point.
    const after = polyline([0, 0], [5, 0], [5, 3]);
    keepLinks(before, after, 0.001);
    expect([...linksOf(after)]).toEqual([[0, { node: 'J1', at: [0, 0] }]]);
  });

  it('go to another type of entity, and a vertex at a new point stays free', () => {
    const before = line(0, 0, 5, 0);
    setLinks(before, new Map([[1, { node: 'J1', at: [5, 0] }]]));
    const after = polyline([2, 0], [5, 0]);
    keepLinks(before, after, 0.001);
    expect([...linksOf(after).keys()]).toEqual([1]);
  });

  it('does nothing for an entity with no links', () => {
    const after = line(0, 0, 1, 1);
    keepLinks(line(0, 0, 1, 1), after, 0.001);
    expect(after.extendedData ?? []).toEqual([]);
  });
});

describe('stale links', () => {
  it('a vertex no longer at its node point is stale, within the tolerance it is not', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[1, { node: 'J1', at: [5, 0] }]]));
    expect(hasStaleLinks(a, 0.001)).toBe(false);
    vertexSlots(a)[1].move([5.0004, 0]);
    expect(hasStaleLinks(a, 0.001)).toBe(false);
    vertexSlots(a)[1].move([5.5, 0]);
    expect(hasStaleLinks(a, 0.001)).toBe(true);
  });

  it('an entity without links is not', () => {
    expect(hasStaleLinks(line(0, 0, 1, 1), 0.001)).toBe(false);
  });
});

describe('links after a transform or a grip edit', () => {
  it('syncLinks writes each link at its vertex: the node went along with the selection', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[1, { node: 'J1', at: [5, 0] }]]));
    vertexSlots(a)[1].move([8, 3]);
    syncLinks(a);
    expect(linksOf(a).get(1)?.at).toEqual([8, 3]);
    expect(hasStaleLinks(a, 0.001)).toBe(false);
  });

  it('detachMoved frees the links whose vertex moved away, and keeps the others', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[0, { node: 'J1', at: [0, 0] }], [1, { node: 'J2', at: [5, 0] }]]));
    vertexSlots(a)[1].move([8, 3]);
    expect(detachMoved(a, 0.001)).toBe(1);
    expect([...linksOf(a).keys()]).toEqual([0]);
  });
});

describe('the node at a vertex', () => {
  it('is the node a link names at that point, null for a free vertex or another point', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[1, { node: 'J1', at: [5, 0] }]]));
    expect(nodeAt(a, [5, 0], 0.001)).toBe('J1');
    expect(nodeAt(a, [0, 0], 0.001)).toBeNull();
    expect(nodeAt(a, [3, 0], 0.001)).toBeNull();
  });

  it('a point entity drawn but not stored yet (no handle) is no node', () => {
    const a = line(0, 0, 5, 0);
    const fresh = new Point();
    fresh.location = new XYZ(5, 0, 0);
    const changed = linkNew([fresh, a], [], [[5, 0]], 0.001, junction);
    expect(changed.size).toBe(0);
    expect(linksOf(a).get(1)?.node.startsWith('J')).toBe(true);
  });
});

describe('links made by a drawing tool', () => {
  it('a new vertex at a point the tool snapped shares a junction with the vertex there', () => {
    const existing = line(0, 0, 5, 0);
    const added = line(5, 0, 5, 5);
    const result = linkNew([added], [existing], [[5, 0]], 0.001, junction);
    expect(result).toEqual(new Set([existing]));
    expect(linksOf(existing).get(1)?.node).toBe(linksOf(added).get(0)?.node);
  });

  it('reuses the node the vertex there has, and then changes only the new entity', () => {
    const existing = line(0, 0, 5, 0);
    setLinks(existing, new Map([[1, { node: 'J9', at: [5, 0] }]]));
    const added = line(5, 0, 5, 5);
    expect(linkNew([added], [existing], [[5, 0]], 0.001, junction).size).toBe(0);
    expect(linksOf(added).get(0)?.node).toBe('J9');
  });

  it('a point that was not snapped links nothing', () => {
    const existing = line(0, 0, 5, 0);
    const added = line(5, 0, 5, 5);
    expect(linkNew([added], [existing], [], 0.001, junction).size).toBe(0);
    expect(linksOf(added).size).toBe(0);
  });

  it('a snapped point with nothing there but the new entity links nothing', () => {
    const added = line(5, 0, 5, 5);
    linkNew([added], [], [[5, 0]], 0.001, junction);
    expect(linksOf(added).size).toBe(0);
  });
});

describe('a grip that moves nodes (M9b)', () => {
  it('followNodes moves the vertices that name the node in every entity given, hot grip or not', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 4);
    const c = line(9, 9, 9, 12);
    setLinks(a, new Map([[1, { node: 'J1', at: [5, 0] }]]));
    setLinks(b, new Map([[0, { node: 'J1', at: [5, 0] }]]));
    const changed = followNodes([a, b, c], [{ node: 'J1', to: [6, 1] }]);
    expect(at(a)).toEqual([[0, 0], [6, 1]]);
    expect(at(b)).toEqual([[6, 1], [5, 4]]);
    expect(at(c)).toEqual([[9, 9], [9, 12]]);
    expect([...changed.keys()]).toEqual([a, b]);
    // The links went along: nothing is stale.
    expect(hasStaleLinks(a, 0.001) || hasStaleLinks(b, 0.001)).toBe(false);
  });

  it('followNodes with no moves changes nothing', () => {
    expect(followNodes([line(0, 0, 1, 1)], []).size).toBe(0);
  });
});

describe('the linked vertices, for the overlay', () => {
  it('are the points of the vertices that name a node, each point once', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 4);
    setLinks(a, new Map([[1, { node: 'J1', at: [5, 0] }]]));
    setLinks(b, new Map([[0, { node: 'J1', at: [5, 0] }]]));
    expect(linkedVertices([a, b, line(7, 7, 8, 8)])).toEqual([[5, 0]]);
  });

  it('are the vertices where they are, not where the node was', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[1, { node: 'J1', at: [9, 9] }]]));
    expect(linkedVertices([a])).toEqual([[5, 0]]);
  });
});

describe('the import report count (D11)', () => {
  it('counts the vertices no longer at their node point, across the entities', () => {
    const a = line(0, 0, 5, 0);
    const b = polyline([0, 0], [3, 3], [6, 0]);
    setLinks(a, new Map([[0, { node: 'J1', at: [0, 0] }], [1, { node: 'J2', at: [5, 1] }]]));
    setLinks(b, new Map([[1, { node: 'J3', at: [3, 4] }], [2, { node: 'J4', at: [6, 0] }]]));
    expect(staleLinkCount(a, 0.001)).toBe(1);
    expect(staleLinkCount(b, 0.001)).toBe(1);
    expect(staleLinkCount(line(0, 0, 1, 1), 0.001)).toBe(0);
  });

  it('counts a link whose vertex is gone', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[4, { node: 'J1', at: [0, 0] }]]));
    expect(staleLinkCount(a, 0.001)).toBe(1);
  });
});

describe('the cells that can hold a node', () => {
  const SHIFT = 2 ** 39;

  it('has the cell holding the point at each level, root down to the floor', () => {
    const names = cellChainAt('1A', [10, 20]);
    expect(names).toContain('1A:40:0:0');
    const levels = new Set(names.map((name) => Number(name.split(':')[1])));
    for (let level = -12; level <= 40; level++) expect(levels.has(level), `level ${level}`).toBe(true);
    // The level-0 cell of (10, 20) is its unit square.
    expect(names).toContain(`1A:0:${Math.floor((10 + SHIFT) / 1)}:${Math.floor((20 + SHIFT) / 1)}`);
  });

  it('adds a neighbour when the point lies within half a cell of its edge', () => {
    // At level 4 (side 16) the point is 1 unit past the west edge of its cell: its neighbour may hold an entity whose box reaches here.
    const x = 16 * 5 - SHIFT + 1;
    const names = cellChainAt('1A', [x, 8 - SHIFT + SHIFT]);
    const here = Math.floor((x + SHIFT) / 16);
    expect(names).toContain(`1A:4:${here}:${Math.floor((8 + SHIFT) / 16)}`);
    expect(names).toContain(`1A:4:${here - 1}:${Math.floor((8 + SHIFT) / 16)}`);
    expect(names).not.toContain(`1A:4:${here + 1}:${Math.floor((8 + SHIFT) / 16)}`);
  });
});

describe('relinkCopies', () => {
  const seed = () => {
    let n = 0x900;
    return (): NodeId => `J${(n++).toString(16).toUpperCase()}`;
  };

  it('two linked lines copied together keep one renamed junction', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    setLinks(a, new Map([[1, { node: 'JAA', at: [5, 0] }]]));
    setLinks(b, new Map([[0, { node: 'JAA', at: [5, 0] }]]));
    expect(relinkCopies([a, b], new Map(), [0, 0], seed())).toBe(true);
    const na = linksOf(a).get(1)!.node;
    expect(na).toBe('J900');
    expect(linksOf(b).get(0)!.node).toBe(na);
  });

  it('one line of a linked pair copied alone keeps none', () => {
    const a = line(0, 0, 5, 0);
    setLinks(a, new Map([[1, { node: 'JAA', at: [5, 0] }]]));
    expect(relinkCopies([a], new Map(), [0, 0], seed())).toBe(false);
    expect(linksOf(a).size).toBe(0);
    expect(a.extendedData).toBeNull();
  });

  it('a polyline vertex linked to a copied point names the point new handle', () => {
    const p = polyline([0, 0], [3, 3]);
    setLinks(p, new Map([[1, { node: 'H2A', at: [3, 3] }]]));
    expect(relinkCopies([p], new Map([[0x2a, 0x3b]]), [0, 0], seed())).toBe(true);
    expect(linksOf(p).get(1)!.node).toBe('H3B');
  });

  it('linked to a point that was not copied, the link is dropped', () => {
    const p = polyline([0, 0], [3, 3]);
    setLinks(p, new Map([[1, { node: 'H2A', at: [3, 3] }]]));
    expect(relinkCopies([p], new Map([[0x99, 0x3b]]), [0, 0], seed())).toBe(false);
    expect(linksOf(p).size).toBe(0);
  });

  it('the delta moves the stored points', () => {
    const a = line(0, 0, 5, 0);
    const b = line(5, 0, 5, 5);
    setLinks(a, new Map([[1, { node: 'JAA', at: [5, 0] }]]));
    setLinks(b, new Map([[0, { node: 'JAA', at: [5, 0] }]]));
    relinkCopies([a, b], new Map(), [10, -2], seed());
    expect(linksOf(a).get(1)!.at).toEqual([15, -2]);
    expect(linksOf(b).get(0)!.at).toEqual([15, -2]);
  });

  it('pasting twice gives distinct junction ids', () => {
    const make = () => {
      const a = line(0, 0, 5, 0);
      const b = line(5, 0, 5, 5);
      setLinks(a, new Map([[1, { node: 'JAA', at: [5, 0] }]]));
      setLinks(b, new Map([[0, { node: 'JAA', at: [5, 0] }]]));
      return [a, b];
    };
    const junctionIds = seed();
    const first = make();
    const second = make();
    relinkCopies(first, new Map(), [0, 0], junctionIds);
    relinkCopies(second, new Map(), [0, 0], junctionIds);
    expect(linksOf(first[0]).get(1)!.node).not.toBe(linksOf(second[0]).get(1)!.node);
  });
});
