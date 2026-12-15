import { Leader } from './generated/entities/leader';
import { MultiLeader } from './generated/entities/multileader';

// The geometry of a leader, one place for everybody (annotation PRD D4, D29, M12). A MULTILEADER stores where its lines, its landing and its
// text are; a drawer, a builder and a plot all turn that into the same parts, so a leader is as the file says it is on the screen, in the
// preview of the command and on paper. The renderer must not import the builder, so what both need lives here, beside the entity.

export type LeaderPoint = readonly [number, number];

/** One leader line: from the arrow's tip to the point before the root's connection point. The arrow and its size are given where the line overrides its leader's. */
export interface LeaderLineGeometry {
  readonly points: readonly LeaderPoint[];
  readonly arrow?: string;
  readonly arrowSize?: number;
  readonly spline?: boolean;
}

/** A root: the lines that meet at one connection point, and the landing (the hook) that runs from there to the content. */
export interface LeaderRootGeometry {
  readonly lines: readonly LeaderLineGeometry[];
  /** Where the lines end and the landing starts. */
  readonly connection: LeaderPoint;
  /** The direction from the connection point towards the content (a unit vector). */
  readonly direction: LeaderPoint;
  readonly landing: number;
}

/** The text of a leader: where its attachment point is, how it is laid out, and what the engine needs to draw it. */
export interface LeaderTextGeometry {
  readonly value: string;
  /** The top corner of the text box at the side `attachment` names: left, middle or right. */
  readonly at: LeaderPoint;
  /** The text's x axis (a unit vector). */
  readonly direction: LeaderPoint;
  readonly height: number;
  /** The box the text takes, as stored (0 when the file says none). */
  readonly boxWidth: number;
  readonly boxHeight: number;
  /** 1 left, 2 centre, 3 right: the MTEXT attachment of the top row. */
  readonly attachment: 1 | 2 | 3;
  readonly styleName: string | null;
  readonly frame: boolean;
  readonly lineSpacing: number;
  readonly mask: boolean;
}

/** The block a leader points at. */
export interface LeaderBlockGeometry {
  readonly name: string;
  readonly at: LeaderPoint;
  readonly rotation: number;
  readonly scale: LeaderPoint;
}

export type LeaderPath = 'invisible' | 'straight' | 'spline';

export interface MultiLeaderGeometry {
  readonly z: number;
  /** The context's scale factor: sizes below are multiplied by it where AutoCAD does. */
  readonly scale: number;
  /** The arrow's block name; '' is the closed filled arrow. */
  readonly arrow: string;
  readonly arrowSize: number;
  /** Whether a landing is drawn (the style's enable landing and enable dogleg). */
  readonly landingOn: boolean;
  readonly gap: number;
  readonly path: LeaderPath;
  readonly roots: readonly LeaderRootGeometry[];
  readonly text: LeaderTextGeometry | null;
  readonly block: LeaderBlockGeometry | null;
}

/** What a drawer draws, in the order of the parts. */
export type LeaderPart =
  | { readonly kind: 'line'; readonly part: 'leader' | 'landing'; readonly points: readonly LeaderPoint[] }
  /** `body` is the direction from the tip along the arrow's body; the arrow's block points its body towards -x. */
  | { readonly kind: 'arrow'; readonly tip: LeaderPoint; readonly body: LeaderPoint; readonly size: number; readonly name: string }
  | ({ readonly kind: 'text' } & LeaderTextGeometry)
  | ({ readonly kind: 'block' } & LeaderBlockGeometry);

const normal = (name: string): string => name.replace(/^_/, '').toUpperCase();

/** The arrows that sit on the line instead of at its end: they cut nothing off it (AutoCAD's tick, architectural tick, integral, and none). */
const TICKS: ReadonlySet<string> = new Set(['OBLIQUE', 'ARCHTICK', 'INTEGRAL', 'NONE']);

export const isTickArrow = (name: string): boolean => TICKS.has(normal(name));

/** How far an arrow cuts its line off: the size, except for the arrows that sit on it. */
export const arrowTrim = (name: string, size: number): number => (isTickArrow(name) ? 0 : size);

const sub = (a: LeaderPoint, b: LeaderPoint): LeaderPoint => [a[0] - b[0], a[1] - b[1]];
const unit = (v: LeaderPoint): LeaderPoint => {
  const length = Math.hypot(v[0], v[1]);
  return length === 0 ? [1, 0] : [v[0] / length, v[1] / length];
};

/** A Catmull-Rom curve through the points, as a polyline: what a spline leader is drawn as. */
export function splinePoints(points: readonly LeaderPoint[], perSegment = 8): LeaderPoint[] {
  if (points.length < 3) return [...points];
  const out: LeaderPoint[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 0; s < perSegment; s++) {
      const t = s / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** A line from its tip to a point, cut by its arrow: the arrow's part and the line's. */
function strokeLine(points: readonly LeaderPoint[], arrow: string, size: number, path: LeaderPath): LeaderPart[] {
  if (points.length < 2) return [];
  const parts: LeaderPart[] = [];
  const body = unit(sub(points[1], points[0]));
  const first = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
  const shown = size > 0 && !(normal(arrow) === 'NONE');
  const cut = shown ? Math.min(arrowTrim(arrow, size), first) : 0;
  if (shown) parts.push({ kind: 'arrow', tip: points[0], body, size, name: arrow });
  const line: LeaderPoint[] = [[points[0][0] + body[0] * cut, points[0][1] + body[1] * cut], ...points.slice(1)];
  parts.push({ kind: 'line', part: 'leader', points: path === 'spline' ? splinePoints(line) : line });
  return parts;
}

/** The parts of a multileader: its lines with their arrows, its landings, then its text or its block. */
export function layoutMultiLeader(g: MultiLeaderGeometry): LeaderPart[] {
  const parts: LeaderPart[] = [];
  if (g.path !== 'invisible') {
    for (const root of g.roots) {
      for (const line of root.lines) {
        const size = (line.arrowSize ?? g.arrowSize) * (g.scale || 1);
        const path: LeaderPath = line.spline === undefined ? g.path : line.spline ? 'spline' : 'straight';
        parts.push(...strokeLine([...line.points, root.connection], line.arrow ?? g.arrow, size, path));
      }
    }
  }
  for (const root of g.roots) {
    const landing = root.landing * (g.scale || 1);
    if (g.landingOn && landing > 0 && root.lines.length > 0) {
      const d = unit(root.direction);
      parts.push({ kind: 'line', part: 'landing', points: [root.connection, [root.connection[0] + d[0] * landing, root.connection[1] + d[1] * landing]] });
    }
  }
  if (g.text !== null && g.text.value !== '') parts.push({ kind: 'text', ...g.text });
  if (g.block !== null) parts.push({ kind: 'block', ...g.block });
  return parts;
}

const point = (p: { readonly x: number; readonly y: number }): LeaderPoint => [p.x, p.y];

/** The geometry a MULTILEADER entity stores. Its text style's name is the context's, else the entity's. */
export function geometryOfMultiLeader(entity: MultiLeader): MultiLeaderGeometry {
  const c = entity.contextData;
  const direction = c.direction.x === 0 && c.direction.y === 0 ? ([1, 0] as const) : unit(point(c.direction));
  const attachment = c.textAttachmentPoint === 2 || c.textAttachmentPoint === 3 ? c.textAttachmentPoint : 1;
  const path = entity.pathType === 2 ? 'spline' : entity.pathType === 0 ? 'invisible' : 'straight';
  return {
    z: c.textLocation.z,
    scale: c.scaleFactor || 1,
    arrow: entity.arrowhead?.name ?? '',
    arrowSize: c.arrowheadSize,
    landingOn: entity.enableLanding && entity.enableDogleg,
    gap: c.landingGap,
    path,
    roots: c.leaderRoots.map((root) => ({
      lines: root.lines.map((line) => ({
        points: line.points.map(point),
        ...((line.overrideFlags & 32) !== 0 ? { arrow: line.arrowhead?.name ?? '' } : {}),
        ...((line.overrideFlags & 16) !== 0 ? { arrowSize: line.arrowheadSize } : {}),
        ...((line.overrideFlags & 1) !== 0 ? { spline: line.pathType === 2 } : {}),
      })),
      connection: point(root.connectionPoint),
      direction: root.direction.x === 0 && root.direction.y === 0 ? ([-1, 0] as const) : unit(point(root.direction)),
      landing: root.landingDistance,
    })),
    text:
      c.hasTextContents && c.textLabel !== ''
        ? {
            value: c.textLabel,
            at: point(c.textLocation),
            direction,
            height: c.textHeight,
            boxWidth: c.boundaryWidth,
            boxHeight: c.boundaryHeight,
            attachment,
            styleName: c.textStyle?.name ?? entity.textStyle?.name ?? null,
            frame: entity.textFrame,
            lineSpacing: c.lineSpacingFactor || 1,
            mask: c.backgroundFillEnabled,
          }
        : null,
    block:
      c.hasContentsBlock && c.blockContent !== null
        ? { name: c.blockContent.name, at: point(c.blockContentLocation), rotation: c.blockContentRotation, scale: [c.blockContentScale.x || 1, c.blockContentScale.y || 1] }
        : null,
  };
}

/** What an old LEADER draws: its line and its arrow, by its dimension style's arrow block and size. */
export function layoutLeader(entity: Leader): LeaderPart[] {
  const points = entity.vertices.map(point);
  const style = entity.style;
  const size = entity.arrowHeadEnabled ? (style?.arrowSize ?? 0.18) * (style?.scaleFactor || 1) : 0;
  return strokeLine(points, style?.leaderArrow?.name ?? '', size, entity.pathType === 1 ? 'spline' : 'straight');
}
