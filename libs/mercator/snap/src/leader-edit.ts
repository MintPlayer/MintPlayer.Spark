import { Leader, MultiLeader, XYZ } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { Grip } from './grips';
import type { PropertyDef } from './properties-annotation';

// Changing a leader that is in the drawing, in place (annotation PRD D29, M12): its grips and its rows. A MULTILEADER is drawn from its stored geometry,
// so nothing is built again after a change: the context data holds the new place. A LEADER stays a LEADER.

const move = (p: XYZ, dx: number, dy: number): XYZ => new XYZ(p.x + dx, p.y + dy, p.z);

/** The grips of a leader: the tip of each line, and the content (text or block) with its landing; the vertices of an old LEADER. */
export function leaderGrips(entity: MultiLeader | Leader): Grip[] {
  if (entity instanceof Leader) return entity.vertices.map((v, i): Grip => ({ kind: 'vertex', index: i, at: [v.x, v.y] }));
  const c = entity.contextData;
  const grips: Grip[] = [];
  let index = 0;
  for (const root of c.leaderRoots) {
    for (const line of root.lines) {
      const tip = line.points[0];
      if (tip !== undefined) grips.push({ kind: 'end', index, at: [tip.x, tip.y] });
      index++;
    }
  }
  if (c.hasTextContents) grips.push({ kind: 'insert', index: 0, at: [c.textLocation.x, c.textLocation.y] });
  else if (c.hasContentsBlock) grips.push({ kind: 'insert', index: 0, at: [c.blockContentLocation.x, c.blockContentLocation.y] });
  return grips;
}

/** The content moves by (dx, dy) with its landing: the connection points, the text or block, and the block's matrix. */
export function moveLeaderContent(entity: MultiLeader, dx: number, dy: number): void {
  const c = entity.contextData;
  c.textLocation = move(c.textLocation, dx, dy);
  c.contentBasePoint = move(c.contentBasePoint, dx, dy);
  c.blockContentLocation = move(c.blockContentLocation, dx, dy);
  for (const root of c.leaderRoots) root.connectionPoint = move(root.connectionPoint, dx, dy);
  if (c.transformationMatrix.length === 16) {
    c.transformationMatrix[12] += dx;
    c.transformationMatrix[13] += dy;
  }
}

/** A grip dragged to a point. False, and the entity as it was, for a grip it has not. */
export function leaderGripEdit(entity: MultiLeader | Leader, grip: Grip, to: Vec2): boolean {
  if (entity instanceof Leader) {
    const v = entity.vertices[grip.index];
    if (grip.kind !== 'vertex' || v === undefined) return false;
    entity.vertices[grip.index] = new XYZ(to[0], to[1], v.z);
    return true;
  }
  const c = entity.contextData;
  if (grip.kind === 'insert') {
    moveLeaderContent(entity, to[0] - grip.at[0], to[1] - grip.at[1]);
    return true;
  }
  if (grip.kind !== 'end') return false;
  let index = 0;
  for (const root of c.leaderRoots) {
    for (const line of root.lines) {
      if (index++ !== grip.index) continue;
      const tip = line.points[0];
      if (tip === undefined) return false;
      line.points[0] = new XYZ(to[0], to[1], tip.z);
      if (grip.index === 0) c.basePoint = new XYZ(to[0], to[1], c.basePoint.z);
      return true;
    }
  }
  return false;
}

/** The text of a multileader changed: it has text now, or none. */
export function setLeaderText(entity: MultiLeader, value: string): boolean {
  const c = entity.contextData;
  if (value === '' && !c.hasTextContents) return true;
  c.textLabel = value;
  c.hasTextContents = value !== '';
  if (value !== '') {
    c.hasContentsBlock = false;
    entity.contentType = 2;
  } else if (!c.hasContentsBlock) {
    entity.contentType = 0;
  }
  // The box is the text's own again: the file's width and height belonged to the old text.
  c.boundaryWidth = 0;
  c.boundaryHeight = 0;
  return true;
}

/** The landing's length: the text or block moves along the landing by what it grew. */
export function setLeaderLanding(entity: MultiLeader, distance: number): void {
  const c = entity.contextData;
  const root = c.leaderRoots[0];
  const was = root?.landingDistance ?? entity.landingDistance;
  const grow = distance - was;
  entity.landingDistance = distance;
  entity.enableLanding = distance > 0;
  entity.enableDogleg = distance > 0;
  for (const r of c.leaderRoots) {
    const d = r.direction.x === 0 && r.direction.y === 0 ? new XYZ(-1, 0, 0) : r.direction;
    const length = Math.hypot(d.x, d.y) || 1;
    r.landingDistance = distance;
    if (r === root) {
      // The content sits on the side the landing runs to.
      const dx = (d.x / length) * grow;
      const dy = (d.y / length) * grow;
      c.textLocation = move(c.textLocation, dx, dy);
      c.blockContentLocation = move(c.blockContentLocation, dx, dy);
      c.contentBasePoint = move(c.contentBasePoint, dx, dy);
      if (c.transformationMatrix.length === 16) {
        c.transformationMatrix[12] += dx;
        c.transformationMatrix[13] += dy;
      }
    }
  }
}

const number = (key: string, get: (e: MultiLeader) => number, set: (e: MultiLeader, v: number) => void): PropertyDef => ({
  key,
  kind: 'number',
  get,
  set: (e: MultiLeader, v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? (set(e, v), true) : false),
});

/** The rows of a multileader that have an operation (M12): the text, the arrow's size, the landing, the gap, the text's height, whether it is framed, whether the line is a curve. */
export const MULTILEADER_EDIT_ROWS: readonly PropertyDef[] = [
  { key: 'leaderText', kind: 'text', get: (e: MultiLeader) => e.contextData.textLabel, set: (e: MultiLeader, v) => (typeof v === 'string' ? setLeaderText(e, v) : false) },
  number('leaderArrowSize', (e) => e.contextData.arrowheadSize, (e, v) => {
    e.arrowheadSize = v;
    e.contextData.arrowheadSize = v;
    for (const root of e.contextData.leaderRoots) for (const line of root.lines) line.overrideFlags &= ~16;
  }),
  number('leaderLanding', (e) => e.contextData.leaderRoots[0]?.landingDistance ?? e.landingDistance, (e, v) => setLeaderLanding(e, v)),
  number('leaderGap', (e) => e.contextData.landingGap, (e, v) => {
    e.contextData.landingGap = v;
  }),
  number('leaderTextHeight', (e) => e.contextData.textHeight, (e, v) => {
    e.contextData.textHeight = v;
  }),
  {
    key: 'leaderFrame',
    kind: 'bool',
    get: (e: MultiLeader) => e.textFrame,
    set: (e: MultiLeader, v) => (typeof v === 'boolean' ? ((e.textFrame = v), true) : false),
  },
  {
    key: 'leaderCurve',
    kind: 'bool',
    get: (e: MultiLeader) => e.pathType === 2,
    set: (e: MultiLeader, v) => {
      if (typeof v !== 'boolean') return false;
      e.pathType = v ? 2 : 1;
      for (const root of e.contextData.leaderRoots) for (const line of root.lines) line.pathType = v ? 2 : 1;
      return true;
    },
  },
];

/** The rows of an old LEADER that have an operation: the arrow, and the height of its text. */
export const LEADER_EDIT_ROWS: readonly PropertyDef[] = [
  { key: 'leaderArrow', kind: 'bool', get: (e: Leader) => e.arrowHeadEnabled, set: (e: Leader, v) => (typeof v === 'boolean' ? ((e.arrowHeadEnabled = v), true) : false) },
  { key: 'leaderTextHeight', kind: 'number', get: (e: Leader) => e.textHeight, set: (e: Leader, v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? ((e.textHeight = v), true) : false) },
];
