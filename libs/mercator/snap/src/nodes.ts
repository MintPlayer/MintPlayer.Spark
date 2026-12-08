import { AppId, ExtendedData, Line, LwPolyline, Point, XY, XYZ, type Entity, type ExtendedDataRecord } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { FLOOR_LEVEL, ROOT_LEVEL } from '@mintplayer/mercator-render';
import { isPointEntity, symbolInsert } from './point-symbols';

// Nodes (docs/mercator_PRD.md D11, §5.42): a vertex keeps its own coordinate, always, and may name a node that other
// vertices name too. The link lives on the entity, in the form a DWG or DXF carries it: `MERCATOR` xdata. There is no
// node object; a junction is the set of vertices that name it. Pure functions on entities: the worker gives them
// detached copies and puts back what they changed.

/** The application id of the links' xdata. */
export const NODE_APP = 'MERCATOR';

/** A node: `H` and a point entity's handle in hex (a survey point), or a junction's own id (`J` and a handle in hex). */
export type NodeId = string;

/** What a linked vertex names: its node, and the point the node was at when the link was written (§5.42). */
export interface NodeLink {
  readonly node: NodeId;
  readonly at: Vec2;
}

/** A quick select query's property that matches the entities with a link that has lost its node (CHECKNODES). */
export const STALE_NODES_PROPERTY = 'nodesStale';

/**
 * What a node command asks of the selection (§5.42): DETACH frees the vertices at the points, or all of them with
 * `null`; CONNECT joins vertices within the tolerance; DETACHALL frees every vertex.
 */
export type NodeOp =
  | { readonly op: 'detach'; readonly points: readonly Vec2[] | null }
  | { readonly op: 'linkVertices'; readonly tolerance: number }
  | { readonly op: 'detachAll'; /** With no selection: every entity of the drawing, after a confirmation (D11). */ readonly drawing?: true };

/** One vertex of an entity that can be linked: where it is, and how to move it. */
export interface VertexSlot {
  readonly index: number;
  readonly at: Vec2;
  move(to: Vec2): void;
}

/** The vertices an entity can link: a line's two ends, a polyline's vertices, a point's location. Others have none. */
export function vertexSlots(entity: Entity): VertexSlot[] {
  if (entity instanceof Line) {
    return [
      { index: 0, at: [entity.startPoint.x, entity.startPoint.y], move: (to) => (entity.startPoint = new XYZ(to[0], to[1], entity.startPoint.z)) },
      { index: 1, at: [entity.endPoint.x, entity.endPoint.y], move: (to) => (entity.endPoint = new XYZ(to[0], to[1], entity.endPoint.z)) },
    ];
  }
  if (entity instanceof LwPolyline) {
    return entity.vertices.map((vertex, index) => ({
      index,
      at: [vertex.location.x, vertex.location.y] as Vec2,
      move: (to: Vec2) => {
        vertex.location = new XY(to[0], to[1]);
      },
    }));
  }
  if (entity instanceof Point) {
    return [{ index: 0, at: [entity.location.x, entity.location.y], move: (to) => (entity.location = new XYZ(to[0], to[1], entity.location.z)) }];
  }
  // A symbol's INSERT stands for a survey point: its insertion point is the vertex (D28).
  if (symbolInsert(entity)) {
    return [{ index: 0, at: [entity.insertPoint.x, entity.insertPoint.y], move: (to) => (entity.insertPoint = new XYZ(to[0], to[1], entity.insertPoint.z)) }];
  }
  return [];
}

const handleOf = (entity: Entity): string => entity.handle.toString(16).toUpperCase();

/** The node a point entity is. */
export const pointNode = (entity: Entity): NodeId => `H${handleOf(entity)}`;

/**
 * The links an entity's `MERCATOR` xdata holds, by vertex index. Per link the xdata has three records: the index (an
 * integer), the node (a string for a junction, a handle for a point entity) and the node's point (a coordinate).
 */
export function linksOf(entity: Entity): Map<number, NodeLink> {
  const links = new Map<number, NodeLink>();
  for (const data of entity.extendedData ?? []) {
    if (data.appId.name !== NODE_APP) continue;
    const records = data.records;
    for (let i = 0; i + 2 < records.length; i += 3) {
      const [index, node, where] = [records[i], records[i + 1], records[i + 2]];
      if (index.tag !== 'ExtendedDataInteger16' || where.tag !== 'ExtendedDataCoordinate') continue;
      if (node.tag === 'ExtendedDataString') links.set(index.value, { node: node.value, at: [where.value.x, where.value.y] });
      else if (node.tag === 'ExtendedDataHandle') links.set(index.value, { node: `H${node.handle.toString(16).toUpperCase()}`, at: [where.value.x, where.value.y] });
    }
  }
  return links;
}

/**
 * Replaces the entity's links. An empty set takes the `MERCATOR` xdata away and leaves other applications'. The
 * application id stays what the entity had; a new one is stored with the entity, and the export registers it (§5.43).
 */
export function setLinks(entity: Entity, links: ReadonlyMap<number, NodeLink>): void {
  const kept = (entity.extendedData ?? []).filter((data) => data.appId.name !== NODE_APP);
  const had = (entity.extendedData ?? []).find((data) => data.appId.name === NODE_APP);
  if (links.size > 0) {
    const records: ExtendedDataRecord[] = [];
    for (const [index, { node, at }] of [...links].sort((a, b) => a[0] - b[0])) {
      records.push({ tag: 'ExtendedDataInteger16', value: index });
      records.push(node.startsWith('H') ? { tag: 'ExtendedDataHandle', handle: parseInt(node.slice(1), 16) } : { tag: 'ExtendedDataString', value: node });
      records.push({ tag: 'ExtendedDataCoordinate', value: new XYZ(at[0], at[1], 0) });
    }
    kept.push(new ExtendedData(had?.appId ?? new AppId(NODE_APP), records));
  }
  entity.extendedData = kept.length === 0 ? null : kept;
}

/** The node the entity's vertex at `at` names, or null when that vertex is free or no vertex is there. */
export function nodeAt(entity: Entity, at: Vec2, tolerance: number): NodeId | null {
  const links = linksOf(entity);
  for (const slot of vertexSlots(entity)) if (distance(slot.at, at) <= tolerance) return links.get(slot.index)?.node ?? null;
  return null;
}

/** Whether a link has lost its node: the vertex is no longer where the node was (another CAD moved it), or is gone. */
export function hasStaleLinks(entity: Entity, tolerance: number): boolean {
  const links = linksOf(entity);
  if (links.size === 0) return false;
  const slots = vertexSlots(entity);
  for (const [index, link] of links) {
    const slot = slots[index];
    if (slot === undefined || distance(slot.at, link.at) > tolerance) return true;
  }
  return false;
}

interface Slot {
  readonly entity: Entity;
  readonly vertex: VertexSlot;
  node: NodeId | null;
}

function slotsOfAll(entities: readonly Entity[]): Slot[] {
  const slots: Slot[] = [];
  for (const entity of entities) {
    const links = linksOf(entity);
    // A point entity not stored yet (handle 0) is no node: it has no handle to be named by.
    for (const vertex of vertexSlots(entity)) {
      const node = isPointEntity(entity) ? (entity.handle === 0 ? null : pointNode(entity)) : (links.get(vertex.index)?.node ?? null);
      slots.push({ entity, vertex, node });
    }
  }
  return slots;
}

// Slots within `tolerance` of each other, chained: the groups of two or more, found through a grid as wide as the tolerance.
function coincident(slots: readonly Slot[], tolerance: number): Slot[][] {
  const cell = Math.max(tolerance, Number.EPSILON);
  const keyOf = (x: number, y: number) => `${Math.floor(x / cell)}/${Math.floor(y / cell)}`;
  const buckets = new Map<string, number[]>();
  slots.forEach((slot, i) => {
    const key = keyOf(slot.vertex.at[0], slot.vertex.at[1]);
    const list = buckets.get(key);
    if (list === undefined) buckets.set(key, [i]);
    else list.push(i);
  });
  const parent = slots.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  slots.forEach((slot, i) => {
    const gx = Math.floor(slot.vertex.at[0] / cell);
    const gy = Math.floor(slot.vertex.at[1] / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of buckets.get(`${gx + dx}/${gy + dy}`) ?? []) {
          if (j > i && distance(slot.vertex.at, slots[j].vertex.at) <= tolerance) parent[find(j)] = find(i);
        }
      }
    }
  });
  const groups = new Map<number, Slot[]>();
  slots.forEach((slot, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group === undefined) groups.set(root, [slot]);
    else group.push(slot);
  });
  return [...groups.values()].filter((group) => group.length > 1);
}

// Gives every vertex of the groups the group's node: a point entity's, else the one a neighbour already names, else a new junction.
function share(groups: readonly Slot[][], junction: () => NodeId): { changed: Set<Entity>; nodes: number } {
  const changes = new Map<Entity, Map<number, NodeLink>>();
  let nodes = 0;
  for (const group of groups) {
    const point = group.find((slot) => isPointEntity(slot.entity) && slot.entity.handle !== 0);
    const node = point !== undefined ? pointNode(point.entity) : (group.find((slot) => slot.node !== null)?.node ?? junction());
    const where = (point ?? group[0]).vertex.at;
    let touched = false;
    for (const slot of group) {
      if (isPointEntity(slot.entity) || slot.node === node) continue;
      let links = changes.get(slot.entity);
      if (links === undefined) changes.set(slot.entity, (links = linksOf(slot.entity)));
      links.set(slot.vertex.index, { node, at: [where[0], where[1]] });
      touched = true;
    }
    if (touched) nodes++;
  }
  for (const [entity, links] of changes) setLinks(entity, links);
  return { changed: new Set(changes.keys()), nodes };
}

/**
 * CONNECT (§5.42): within the entities, vertices within `tolerance` of each other share a node; a point entity there
 * becomes the node. `junction` gives the id of a new one.
 */
export function connectVertices(entities: readonly Entity[], tolerance: number, junction: () => NodeId): { changed: Set<Entity>; nodes: number } {
  return share(coincident(slotsOfAll(entities), tolerance), junction);
}

/**
 * The links a drawing tool makes (linked mode, §5.42): a vertex of a new entity at a point the tool snapped to shares
 * a node with the vertices there, in `existing` (which then change, and are returned) and in the new entities.
 */
export function linkNew(added: readonly Entity[], existing: readonly Entity[], snapped: readonly Vec2[], tolerance: number, junction: () => NodeId): Set<Entity> {
  if (snapped.length === 0) return new Set();
  const news = new Set(added);
  const groups = coincident(slotsOfAll([...added, ...existing]), tolerance).filter(
    (group) => group.some((slot) => news.has(slot.entity)) && snapped.some((point) => distance(point, group[0].vertex.at) <= tolerance),
  );
  const { changed } = share(groups, junction);
  for (const entity of news) changed.delete(entity);
  return changed;
}

/** The entities of `entities` that name the node, with the vertices that do: what moving the node moves. */
export function nodeMembers(entities: readonly Entity[], node: NodeId): { entity: Entity; vertex: VertexSlot }[] {
  const members: { entity: Entity; vertex: VertexSlot }[] = [];
  for (const slot of slotsOfAll(entities)) if (slot.node === node) members.push({ entity: slot.entity, vertex: slot.vertex });
  return members;
}

/** Moves a node: every vertex that names it, and the point entity when it is the node. Returns the entities it changed. */
export function moveNode(entities: readonly Entity[], node: NodeId, to: Vec2): Set<Entity> {
  const changed = new Set<Entity>();
  for (const { entity, vertex } of nodeMembers(entities, node)) {
    vertex.move(to);
    changed.add(entity);
  }
  for (const entity of changed) {
    if (isPointEntity(entity)) continue;
    const links = linksOf(entity);
    for (const [index, link] of links) if (link.node === node) links.set(index, { node, at: [to[0], to[1]] });
    setLinks(entity, links);
  }
  return changed;
}

/**
 * A grip edit moved nodes (§5.42): every vertex that names one moves, in every entity given. The selected entities
 * are among them, whether they hold a hot grip or not, so a selected neighbour of the grip's entity does not keep a
 * vertex at the node's old point. Returns the entities that changed.
 */
export function followNodes(entities: readonly Entity[], moves: readonly { readonly node: NodeId; readonly to: Vec2 }[]): Set<Entity> {
  const changed = new Set<Entity>();
  for (const { node, to } of moves) for (const entity of moveNode(entities, node, to)) changed.add(entity);
  return changed;
}

/** The points of the entities' linked vertices, each once: what the overlay marks while a command or grips are active (§5.42). */
export function linkedVertices(entities: readonly Entity[]): Vec2[] {
  const seen = new Set<string>();
  const points: Vec2[] = [];
  for (const entity of entities) {
    if (isPointEntity(entity)) continue;
    const links = linksOf(entity);
    if (links.size === 0) continue;
    for (const slot of vertexSlots(entity)) {
      if (!links.has(slot.index)) continue;
      const key = `${slot.at[0]}/${slot.at[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      points.push([slot.at[0], slot.at[1]]);
    }
  }
  return points;
}

/** How many of the entity's links have lost their node: the vertex is no longer at the node's point, or is gone (D11's re-import check). */
export function staleLinkCount(entity: Entity, tolerance: number): number {
  const links = linksOf(entity);
  if (links.size === 0) return 0;
  const slots = vertexSlots(entity);
  let stale = 0;
  for (const [index, link] of links) {
    const slot = slots[index];
    if (slot === undefined || distance(slot.at, link.at) > tolerance) stale++;
  }
  return stale;
}

/** DETACH (§5.42): frees the entity's vertices at the points, or all of them with none. The count freed. */
export function detachVertices(entity: Entity, points: readonly Vec2[] | null): number {
  const links = linksOf(entity);
  if (links.size === 0) return 0;
  const slots = vertexSlots(entity);
  let freed = 0;
  for (const index of [...links.keys()]) {
    const slot = slots[index];
    if (points !== null && (slot === undefined || !points.some((point) => distance(point, slot.at) <= GEOMETRY_TOLERANCE))) continue;
    links.delete(index);
    freed++;
  }
  if (freed > 0) setLinks(entity, links);
  return freed;
}

/** Writes each link at its vertex's point: after a transform the node went along with the selection (§5.42). */
export function syncLinks(entity: Entity): void {
  const links = linksOf(entity);
  if (links.size === 0) return;
  const slots = vertexSlots(entity);
  for (const [index, link] of links) {
    const slot = slots[index];
    if (slot !== undefined) links.set(index, { node: link.node, at: [slot.at[0], slot.at[1]] });
  }
  setLinks(entity, links);
}

/** Frees the links whose vertex a change moved away from its node (a grip that moves a whole line, say). The count freed. */
export function detachMoved(entity: Entity, tolerance: number): number {
  const links = linksOf(entity);
  if (links.size === 0) return 0;
  const slots = vertexSlots(entity);
  let freed = 0;
  for (const [index, link] of [...links]) {
    const slot = slots[index];
    if (slot !== undefined && distance(slot.at, link.at) <= tolerance) continue;
    links.delete(index);
    freed++;
  }
  if (freed > 0) setLinks(entity, links);
  return freed;
}

/**
 * Before a selection moves (§5.42): a vertex of a selected entity whose node an unselected entity names is freed, so the
 * move leaves the unselected geometry where it is. A node whose point entity is not selected is shared too. The count freed.
 */
export function detachShared(selected: readonly Entity[], others: readonly Entity[]): number {
  const outside = new Set<NodeId>();
  for (const slot of slotsOfAll(others)) if (slot.node !== null) outside.add(slot.node);
  let freed = 0;
  for (const entity of selected) {
    if (isPointEntity(entity)) continue;
    const links = linksOf(entity);
    let any = false;
    for (const [index, link] of [...links]) {
      if (!outside.has(link.node)) continue;
      links.delete(index);
      freed++;
      any = true;
    }
    if (any) setLinks(entity, links);
  }
  return freed;
}

/**
 * Keeps the links through a rebuild (trim, extend, fillet, break, join, offset): each linked vertex of `before` whose
 * point `after` still has a vertex at, within the tolerance, links that vertex to the same node. New vertices stay free.
 */
export function keepLinks(before: Entity, after: Entity, tolerance: number): void {
  const links = linksOf(before);
  if (links.size === 0) return;
  const was = vertexSlots(before);
  const now = vertexSlots(after);
  const kept = linksOf(after);
  let any = false;
  for (const [index, link] of links) {
    const old = was[index];
    if (old === undefined) continue;
    const found = now.find((slot) => !kept.has(slot.index) && distance(slot.at, old.at) <= tolerance);
    if (found === undefined) continue;
    kept.set(found.index, link);
    any = true;
  }
  if (any) setLinks(after, kept);
}

/**
 * The names (`owner:level:ix:iy`) of the cells that can hold an entity with a vertex at `at` (§5.42, §5.11). An entity
 * is in the cell its box's centre falls in, and its box is no larger than the cell, so its box reaches at most half a
 * cell past the cell's edge: at each level, the cell holding the point and any neighbour the point is within half a
 * cell of. The worker loads the ones it has.
 */
export function cellChainAt(owner: string, at: Vec2): string[] {
  const shift = 2 ** 39;
  const names: string[] = [];
  for (let level = ROOT_LEVEL; level >= FLOOR_LEVEL; level--) {
    const side = 2 ** level;
    const count = Math.max(1, 2 ** (ROOT_LEVEL - level));
    const around = (value: number): number[] => {
      const scaled = (value + shift) / side;
      const cell = Math.floor(scaled);
      const found = [cell];
      if (scaled - cell <= 0.5) found.push(cell - 1);
      if (scaled - cell >= 0.5) found.push(cell + 1);
      return found.filter((i) => i >= 0 && i < count);
    };
    for (const ix of around(at[0])) for (const iy of around(at[1])) names.push(`${owner}:${level}:${ix}:${iy}`);
  }
  return names;
}

/**
 * Pasted copies keep the links among themselves (linked mode, §5.42): the copies are detached from the drawing, and
 * their links still name the originals' nodes. A junction named by two or more pasted vertices is renamed to one new
 * junction per old one (kept under its old name, it would join the copies to the originals); a junction named by one
 * is dropped. A survey point's node is kept only when that point is among the copies, and then names its new handle
 * (`handleMap`: old handle to new). Every kept link's stored point moves by `delta`, as the vertex does. Returns whether
 * any link survived, so the caller registers the `MERCATOR` application id in the same command.
 */
export function relinkCopies(copies: readonly Entity[], handleMap: ReadonlyMap<number, number>, delta: Vec2, newJunction: () => NodeId): boolean {
  const uses = new Map<NodeId, number>();
  for (const entity of copies) {
    if (isPointEntity(entity)) continue;
    for (const link of linksOf(entity).values()) if (!link.node.startsWith('H')) uses.set(link.node, (uses.get(link.node) ?? 0) + 1);
  }
  const renamed = new Map<NodeId, NodeId>();
  let survived = false;
  for (const entity of copies) {
    if (isPointEntity(entity)) continue;
    const links = linksOf(entity);
    if (links.size === 0) continue;
    const kept = new Map<number, NodeLink>();
    for (const [index, link] of links) {
      let node: NodeId | null = null;
      if (link.node.startsWith('H')) {
        const fresh = handleMap.get(parseInt(link.node.slice(1), 16));
        if (fresh !== undefined) node = `H${fresh.toString(16).toUpperCase()}`;
      } else if ((uses.get(link.node) ?? 0) >= 2) {
        let name = renamed.get(link.node);
        if (name === undefined) renamed.set(link.node, (name = newJunction()));
        node = name;
      }
      if (node !== null) kept.set(index, { node, at: [link.at[0] + delta[0], link.at[1] + delta[1]] });
    }
    if (kept.size > 0) survived = true;
    setLinks(entity, kept);
  }
  return survived;
}
