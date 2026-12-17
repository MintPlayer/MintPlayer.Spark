import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun, type PointAnswer } from './command-session';
import { defaultRole, inRing, ringOf, shapeAt, type LinkShape, type OutlineRole } from './link-shapes';
import type { LinkedShapePick, PcbRulesSettings, ZoneSettings } from './pcb-place';
import type { BoardSetup } from './pcb-stack';

// The board's own commands (docs/mercator_pcb_PRD.md §5.6): BOARDSETUP, the stack in a form, and OUTLINE, the board's edge (B1); ZONE,
// a pour (B6); FLIP, a footprint to the other side (B4); HOLE, a mounting hole (B8). The worker makes what they ask for
// (`pcb-modify.ts`).

/** The dialog that answers BOARDSETUP: the stack as it is, which the page asks the worker for. */
export const PCB_BOARD_SETUP_DIALOG = 'pcbBoardSetup';

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const POLYGON = option('polygon', 'P');
const CLOSE = option('close', 'C');
const UNDO = option('undo', 'U');

/** BOARDSETUP (B1, D9): the copper preset, the thickness, each copper layer's weight and the surface finish, as one step. */
export const boardSetupCommand: CommandRun = async (io) => {
  const setup = await io.dialog<BoardSetup>({ prompt: 'pcbBoardSetup', dialog: PCB_BOARD_SETUP_DIALOG });
  if (setup === null) return;
  io.modify('pcbBoardSetup', [], { kind: 'pcb', op: { op: 'stack', setup } });
};

const corners = (a: Vec2, b: Vec2): Vec2[] => [a, [b[0], a[1]], b, [a[0], b[1]]];
const outlineDraft = (points: readonly Vec2[], closed: boolean): Draft => ({ kind: 'polyline', vertices: points.map(([x, y]) => [x, y, 0] as const), closed });

/** The dialog that answers OUTLINE's Drawing option (§5.8 J6): the drawing chosen, read by the page, as an {@link OutlineSource}. */
export const PCB_OUTLINE_SOURCE_DIALOG = 'pcbOutlineSource';

/** The drawing a board's edge is linked to (§5.8 J6, D22), as the page read it. */
export interface OutlineSource {
  readonly sourceId: string;
  readonly sourceName: string;
  /** When the drawing was last changed (ISO 8601): the link keeps it, and a later one means updates wait. */
  readonly modified: string;
  /** The board's units in a millimetre, for the size a hole is taken at by default. */
  readonly unitsPerMm: number;
  /** Its closed shapes in model space, in the board's units. */
  readonly shapes: readonly LinkShape[];
}

const DRAWING = option('drawing', 'D');
const CUTOUT = option('cutout', 'C');
const HOLE = option('hole', 'H');
const KEEP_OUT = option('keepOut', 'K');

/**
 * OUTLINE (B1): the board's edge, a closed polyline on the outline layer. Two corners give a rectangle, the default answer; P draws a
 * polygon corner by corner, C (or Enter, with three corners) closes it. A second outline inside the first is a cut-out. D takes the
 * edge from a drawing's shapes and keeps them linked (§5.8 J6).
 */
export const outlineCommand: CommandRun = async (io) => {
  const first = await io.point({ prompt: 'pcbOutlineFirst', options: [POLYGON, DRAWING] });
  if (isOption(first, 'drawing')) return linkedOutline(io);
  const vertices = await outlineFrom(io, 'pcbOutline', first);
  if (vertices !== null) io.modify('pcbOutline', [], { kind: 'pcb', op: { op: 'outline', vertices } });
};

/**
 * OUTLINE's Drawing option (§5.8 J6, D22): a drawing's closed shapes show over the board, and each one clicked is copied to it. The
 * first is the board's edge; after it, a small circle is a mounting hole and any other shape a cut-out, unless C, H or K (a keep-out
 * that forbids tracks, vias and pours, §5.9 A8) says which the next one is. U takes the last back; Enter ends. The board keeps the
 * link, so a change to the shapes in the drawing follows.
 */
async function linkedOutline(io: CommandIo): Promise<void> {
  const source = await io.dialog<OutlineSource>({ prompt: 'pcbOutlineDrawing', dialog: PCB_OUTLINE_SOURCE_DIALOG });
  if (source === null) return;
  if (source.shapes.length === 0) {
    io.say('pcbOutlineNoShapes');
    return;
  }
  const offered: Draft[] = source.shapes.map((shape) => ({ kind: 'polyline', vertices: shape.polyline.vertices, closed: true }));
  const picks: LinkedShapePick[] = [];
  let role: OutlineRole | null = null;
  for (;;) {
    const answer = await io.point({
      prompt:
        picks.length === 0
          ? 'pcbOutlinePickEdge'
          : role === null
            ? 'pcbOutlinePick'
            : role === 'hole'
              ? 'pcbOutlinePickHole'
              : role === 'keepOut'
                ? 'pcbOutlinePickKeepOut'
                : 'pcbOutlinePickCutout',
      options: picks.length === 0 ? [] : [CUTOUT, HOLE, KEEP_OUT, UNDO],
      enter: picks.length > 0,
      preview: () => offered,
    });
    if (isOption(answer, 'undo')) {
      picks.pop();
      continue;
    }
    if (isOption(answer, 'cutout') || isOption(answer, 'hole') || isOption(answer, 'keepOut')) {
      role = isOption(answer, 'hole') ? 'hole' : isOption(answer, 'keepOut') ? 'keepOut' : 'cutout';
      continue;
    }
    if (!isPoint(answer)) break;
    const shape = shapeAt(source.shapes, answer);
    if (shape === null) {
      io.say('pcbOutlineNoShape');
      continue;
    }
    if (picks.some((pick) => pick.shape.handle === shape.handle)) {
      io.say('pcbOutlinePicked');
      continue;
    }
    const edge = picks[0];
    if (edge !== undefined) {
      const [x, y] = shape.polyline.vertices[0]!;
      if (!inRing(ringOf(edge.shape.polyline), [x, y])) {
        io.say('pcbOutlineOutside');
        continue;
      }
    }
    const taken = role ?? defaultRole(shape, picks.length, source.unitsPerMm);
    if (taken === 'hole' && shape.circle === null) {
      io.say('pcbOutlineHoleCircle');
      continue;
    }
    picks.push({ shape, role: taken });
    role = null;
  }
  if (picks.length === 0) return;
  io.modify('pcbOutline', [], {
    kind: 'pcb',
    op: { op: 'outlineLink', source: { id: source.sourceId, name: source.sourceName, modified: source.modified }, shapes: picks },
  });
}

/**
 * A closed outline, as OUTLINE and ZONE ask for one: two corners of a rectangle, or with P a polygon corner by corner, which C (or
 * Enter, with three corners) closes. Null when it is given up. `prompts` starts the prompts' keys: First, Other, Next.
 */
async function closedOutline(io: CommandIo, prompts: string): Promise<Vec2[] | null> {
  return outlineFrom(io, prompts, await io.point({ prompt: `${prompts}First`, options: [POLYGON] }));
}

/** The rest of a closed outline after its first answer: a corner, or P for a polygon (OUTLINE, ZONE, KEEPOUT). */
export async function outlineFrom(io: CommandIo, prompts: string, first: PointAnswer): Promise<Vec2[] | null> {
  if (isOption(first, 'polygon')) return polygonOutline(io, prompts);
  if (!isPoint(first)) return null;
  const other = await io.point({ prompt: `${prompts}Other`, from: first, preview: (to) => [outlineDraft(corners(first, to), true)] });
  if (!isPoint(other) || other[0] === first[0] || other[1] === first[1]) return null;
  return corners(first, other);
}

async function polygonOutline(io: CommandIo, prompts: string): Promise<Vec2[] | null> {
  const points: Vec2[] = [];
  for (;;) {
    const last = points[points.length - 1];
    const answer = await io.point({
      prompt: points.length === 0 ? `${prompts}First` : `${prompts}Next`,
      options: points.length >= 3 ? [CLOSE, UNDO] : points.length > 0 ? [UNDO] : [],
      enter: points.length >= 3,
      ...(last === undefined ? {} : { from: last, preview: (to: Vec2) => [outlineDraft([...points, to], points.length >= 2)] }),
    });
    if (isOption(answer, 'undo')) {
      points.pop();
      continue;
    }
    if (isPoint(answer)) {
      points.push(answer);
      continue;
    }
    // Enter or C: closed, with three corners or more.
    return points.length >= 3 ? points : null;
  }
}

/** The dialog that answers ZONE: the zone's net, layer and rules, from the design's nets and copper layers. */
export const PCB_ZONE_DIALOG = 'pcbZone';

/**
 * ZONE (B6, D12): a pour's net, copper layer and rules in a form, then its outline as OUTLINE draws one (a rectangle, or P for a
 * polygon). The fill is the worker's: derived from the outline and the copper around it, never stored.
 */
export const zoneCommand: CommandRun = async (io) => {
  const zone = await io.dialog<ZoneSettings>({ prompt: 'pcbZone', dialog: PCB_ZONE_DIALOG });
  if (zone === null) return;
  const vertices = await closedOutline(io, 'pcbZone');
  if (vertices !== null) io.modify('pcbZone', [], { kind: 'pcb', op: { op: 'zone', vertices, zone } });
};

/** FLIP (B4, D9): the footprints picked go to the other side of the board, mirrored where they are, as one step. */
export const flipCommand: CommandRun = async (io) => {
  const picked = await io.select({ prompt: 'pcbFlipSelect' });
  if (picked.length === 0) return;
  io.modify('pcbFlip', picked, { kind: 'pcb', op: { op: 'flip', handles: picked.map((entity) => entity.handle) } });
};

/** The dialog that answers RULES: the board's rules and net classes, with the fab presets. */
export const PCB_RULES_DIALOG = 'pcbRules';

/** RULES (B7, D13): the board's minimums, a fab's preset, the net classes and which nets are in them, as one step. */
export const rulesCommand: CommandRun = async (io) => {
  const rules = await io.dialog<PcbRulesSettings>({ prompt: 'pcbRules', dialog: PCB_RULES_DIALOG });
  if (rules !== null) io.modify('pcbRules', [], { kind: 'pcb', op: { op: 'rules', rules } });
};

/** M3's clearance hole: the default drill of HOLE, in mm. */
export const HOLE_DRILL = 3.2;

/** HOLE (B8): mounting holes, each a pad of the board's own without copper and net: the drill first, then a click per hole. */
export const holeCommand: CommandRun = async (io) => {
  const drill = await io.length({ prompt: 'pcbHoleDrill', default: HOLE_DRILL });
  if (typeof drill !== 'number' || !(drill > 0)) return;
  for (;;) {
    const at = await io.point({ prompt: 'pcbHoleAt', enter: true, preview: (cursor) => [{ kind: 'circle', center: cursor, radius: drill / 2 }] });
    if (!isPoint(at)) return;
    io.modify('pcbHole', [], { kind: 'pcb', op: { op: 'hole', at, drill } });
  }
};
