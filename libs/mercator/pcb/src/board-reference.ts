import {
  Arc,
  Circle,
  cloneEntity,
  Insert,
  Line,
  LwPolyline,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  Point,
  TextEntity,
  transformEntity,
  TransformRefused,
  unitFactor,
  XYZ,
  type CadDocument,
  type Entity,
  type Layer,
  type Similarity,
} from '@mintplayer/mercator-cad';

// What a reference to a PCB design shows: the `board` preset (docs/mercator_pcb_PRD.md D22, §5.8 J4). The outline, the holes and each
// connector, at the board's coordinates, in the drawing's unit, so the copy lies on the shapes the board was taken from.

/** The preset's name, as `DocumentLink.preset` holds it. */
export const BOARD_PRESET = 'board';

/** The layers of the copy. The caller makes them in the drawing (the reference's block takes them by name); one it lacks falls back to "0". */
export const BOARD_REFERENCE_LAYERS = { outline: 'Board outline', holes: 'Board holes', connectors: 'Board connectors' } as const;

/** A designator that starts as a connector's does: J, P, X or CN. */
export function isConnectorDesignator(designator: string): boolean {
  return /^(J|P|X|CN)/i.test(designator.trim());
}

/** A connector of the board, where the board has it, in the drawing's unit: a TIE (J7) compares them after an update. */
export interface BoardConnector {
  readonly designator: string;
  readonly x: number;
  readonly y: number;
}

export interface BoardReference {
  /** Fresh entities (handle 0, no owner) for the reference's block. */
  readonly entities: Entity[];
  /** Each connector's designator and origin, in the drawing's unit, in the board's order. */
  readonly connectors: BoardConnector[];
}

/** The similarity of an insert: the block's entities to where the insert draws them (the block's base point is the origin of a footprint). */
function placement(insert: Insert): Similarity {
  const base = insert.block?.blockEntity.basePoint ?? new XYZ(0, 0, 0);
  // The insert's OCS: for a normal along -Z, the world's x is mirrored (a part on the bottom).
  const o = insert.normal.z < 0 ? -1 : 1;
  const c = Math.cos(insert.rotation);
  const s = Math.sin(insert.rotation);
  const a = o * c * insert.xScale;
  const b = s * insert.xScale;
  const cc = -o * s * insert.yScale;
  const d = c * insert.yScale;
  return [a, b, cc, d, -(a * base.x + cc * base.y) + o * insert.insertPoint.x, -(b * base.x + d * base.y) + insert.insertPoint.y];
}

const scaled = (m: Similarity, factor: number): Similarity => [m[0] * factor, m[1] * factor, m[2] * factor, m[3] * factor, m[4] * factor, m[5] * factor];

const roleOf = (entity: Entity): PcbLayerRole => entity.layer?.pcb?.role ?? PcbLayerRole.None;

const isOutline = (entity: Entity): boolean => entity instanceof LwPolyline || entity instanceof Line || entity instanceof Arc || entity instanceof Circle;

/**
 * The `board` preset of a PCB design: its outline (and cut-outs), its holes as circles (the board's own holes and each footprint's
 * mounting holes), and each connector (a part whose designator starts with J, P, X or CN): the outline of its footprint, its fabrication
 * layer, else its courtyard, placed and mirrored as on the board, a point at its origin and its designator as text.
 *
 * `entities` are the board's model space entities, which the caller holds (the worker reads them by cell); the footprints' blocks are
 * in `document`. The copy is scaled from the board's `$INSUNITS` to `target`'s. An entity that cannot be scaled is left out.
 */
export function boardReference(document: CadDocument, entities: Iterable<Entity>, target: CadDocument): BoardReference {
  const factor = unitFactor(document.header.insUnits, target.header.insUnits);
  const unit: Similarity = [factor, 0, 0, factor, 0, 0];
  const layerOf = (name: string): Layer | null => target.layers.get(name) ?? target.layers.get('0');
  const out: Entity[] = [];
  const connectors: BoardConnector[] = [];

  // A fresh copy of `entity` under `m`, on the layer; null when it cannot be moved by `m`.
  const place = (entity: Entity, m: Similarity, layer: string): Entity | null => {
    const copy = cloneEntity(entity);
    try {
      transformEntity(copy, m);
    } catch (error) {
      if (error instanceof TransformRefused) return null;
      throw error;
    }
    copy.layer = layerOf(layer);
    return copy;
  };
  const hole = (x: number, y: number, diameter: number): Entity => {
    const circle = new Circle();
    circle.center = new XYZ(x * factor, y * factor, 0);
    circle.radius = (diameter * factor) / 2;
    circle.layer = layerOf(BOARD_REFERENCE_LAYERS.holes);
    return circle;
  };

  for (const entity of entities) {
    if (entity instanceof PcbPad) {
      if (entity.drill > 0 && entity.pcb?.part == null) out.push(hole(entity.location.x, entity.location.y, entity.drill));
      continue;
    }
    if (roleOf(entity) === PcbLayerRole.Outline && isOutline(entity)) {
      const copy = place(entity, unit, BOARD_REFERENCE_LAYERS.outline);
      if (copy !== null) out.push(copy);
      continue;
    }
    const part = entity instanceof Insert ? (entity.pcb?.part ?? null) : null;
    if (!(entity instanceof Insert) || part === null || entity.block === null) continue;

    const m = placement(entity);
    // The footprint's mounting holes.
    for (const inner of entity.block.entities) {
      if (inner instanceof PcbPad && inner.kind === PcbPadKind.Hole && inner.drill > 0) {
        const x = m[0] * inner.location.x + m[2] * inner.location.y + m[4];
        const y = m[1] * inner.location.x + m[3] * inner.location.y + m[5];
        out.push(hole(x, y, inner.drill * Math.hypot(m[0], m[1])));
      }
    }
    if (!isConnectorDesignator(part.designator)) continue;

    const wanted = (roles: readonly PcbLayerRole[]): Entity[] => entity.block!.entities.filter((inner) => isOutline(inner) && roles.includes(roleOf(inner)));
    const fab = wanted([PcbLayerRole.FabTop, PcbLayerRole.FabBottom]);
    const outline = fab.length > 0 ? fab : wanted([PcbLayerRole.CourtyardTop, PcbLayerRole.CourtyardBottom]);
    const onBoard = scaled(m, factor);
    for (const inner of outline) {
      const copy = place(inner, onBoard, BOARD_REFERENCE_LAYERS.connectors);
      if (copy !== null) out.push(copy);
    }
    const base = entity.block.blockEntity.basePoint;
    const x = (m[0] * base.x + m[2] * base.y + m[4]) * factor;
    const y = (m[1] * base.x + m[3] * base.y + m[5]) * factor;
    const origin = new Point();
    origin.location = new XYZ(x, y, 0);
    origin.layer = layerOf(BOARD_REFERENCE_LAYERS.connectors);
    out.push(origin);
    const label = new TextEntity();
    label.value = part.designator;
    label.insertPoint = new XYZ(x, y, 0);
    label.height = factor;
    label.layer = layerOf(BOARD_REFERENCE_LAYERS.connectors);
    out.push(label);
    connectors.push({ designator: part.designator, x, y });
  }
  return { entities: out, connectors };
}
