import { Insert } from './generated/entities/insert';
import { Entity } from './generated/entities/entity';
import { CadObject } from './generated/cadobject';
import { BlockRecord } from './generated/blocks/blockrecord';
import type { CadDocument } from './generated/document';
import { UnitsType } from './generated/units';
import { scalingAbout, transformEntity, TransformRefused } from './transform';

// A generic reference to another document (docs/mercator_pcb_PRD.md D22, §5.8 J4): a block whose entities are a read-only copy of
// the source's content, at the source's coordinates. It has no PCB type (D3); pcb's `boardReference` makes the copy of a PCB design.

/** How many millimetres a unit is; null for "unitless" and the units that no drawing uses (a copy then keeps its numbers). */
function millimetres(units: UnitsType): number | null {
  switch (units) {
    case UnitsType.Inches:
      return 25.4;
    case UnitsType.Feet:
      return 304.8;
    case UnitsType.Miles:
      return 1609344;
    case UnitsType.Millimeters:
      return 1;
    case UnitsType.Centimeters:
      return 10;
    case UnitsType.Meters:
      return 1000;
    case UnitsType.Kilometers:
      return 1e6;
    case UnitsType.Microinches:
      return 25.4e-6;
    case UnitsType.Mils:
      return 0.0254;
    case UnitsType.Yards:
      return 914.4;
    case UnitsType.Microns:
      return 0.001;
    case UnitsType.Decimeters:
      return 100;
    case UnitsType.USSurveyFeet:
      return 304.8006096;
    case UnitsType.USSurveyInches:
      return 25.4000508;
    case UnitsType.USSurveyYards:
      return 914.4018288;
    case UnitsType.USSurveyMiles:
      return 1609347.2187;
    default:
      return null;
  }
}

/** What a length in `source` units is in `target` units: 1 when either is unitless, so a copy keeps the numbers it cannot convert. */
export function unitFactor(source: UnitsType, target: UnitsType): number {
  const from = millimetres(source);
  const to = millimetres(target);
  return from === null || to === null ? 1 : from / to;
}

/**
 * A fresh copy of an entity, deeply: handle 0 (also for what travels with it, an insert's attributes), no owner, no extension
 * dictionary and no reactors. What the entity only refers to (its layer, its line type, an insert's block) stays the same object.
 */
export function cloneEntity(entity: Entity): Entity {
  const copies = new Map<object, object>();
  const inside = (object: CadObject): boolean => {
    for (let at: CadObject | null = object, hops = 0; at !== null && hops < 64; hops++, at = at.owner) if (at === entity) return true;
    return false;
  };
  const copy = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    const known = copies.get(value);
    if (known !== undefined) return known;
    if (value instanceof CadObject && !inside(value)) return value;
    if (ArrayBuffer.isView(value)) return (value as unknown as Uint8Array).slice();
    if (Array.isArray(value)) {
      const list: unknown[] = [];
      copies.set(value, list);
      for (const item of value) list.push(copy(item));
      return list;
    }
    if (value instanceof Map) {
      const map = new Map();
      copies.set(value, map);
      for (const [key, item] of value) map.set(key, copy(item));
      return map;
    }
    if (value instanceof Set) {
      const set = new Set();
      copies.set(value, set);
      for (const item of value) set.add(copy(item));
      return set;
    }
    const made = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>;
    copies.set(value, made);
    for (const [key, item] of Object.entries(value)) made[key] = copy(item);
    return made;
  };
  const made = copy(entity) as Entity;
  const clear = (object: CadObject): void => {
    object.handle = 0;
    object.xDictionary = null;
    object.reactors = null;
  };
  clear(made);
  made.owner = null;
  for (const [from, to] of copies) if (from !== entity && from instanceof CadObject) clear(to as CadObject);
  return made;
}

/** What a drawing source gives a reference. */
export interface ReferenceCopy {
  /** Fresh entities (handle 0, no owner), in the target's unit, on the target's layers of the same names. */
  readonly entities: Entity[];
  /** What was left out, each with its reason: an insert of another reference ("reference"), of a block the target lacks ("block"), or an entity that cannot be scaled ("scale"). */
  readonly skipped: readonly { readonly kind: string; readonly name: string }[];
}

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/**
 * The copy a reference to a drawing holds (§5.8 J4): the entities of the source's model space on the chosen layers (by name), as fresh
 * entities, at the same coordinates, scaled from the source's `$INSUNITS` to the target's. It expands nothing (an insert stays an
 * insert, of the target's block of that name) and skips the insert of a block that is itself a reference: a reference never copies
 * another reference, so no content goes round (the loop guard). A layer the target lacks leaves the entity on the target's layer "0".
 *
 * `entities` are the source's model space entities when the caller holds them apart from `source.modelSpace()`.
 */
export function drawingReferenceEntities(
  source: CadDocument,
  layers: readonly string[],
  target: CadDocument,
  entities: Iterable<Entity> = source.modelSpace()?.entities ?? [],
): ReferenceCopy {
  const factor = unitFactor(source.header.insUnits, target.header.insUnits);
  const matrix = scalingAbout([0, 0], factor);
  const fallback = target.layers.get('0');
  const copies: Entity[] = [];
  const skipped: { kind: string; name: string }[] = [];
  for (const entity of entities) {
    const layerName = entity.layer?.name ?? '0';
    if (!layers.some((name) => sameName(name, layerName))) continue;
    let block: BlockRecord | null = null;
    if (entity instanceof Insert) {
      if (entity.block?.link != null) {
        skipped.push({ kind: 'reference', name: entity.block.name });
        continue;
      }
      block = entity.block === null ? null : target.blockRecords.get(entity.block.name);
      if (block === null) {
        skipped.push({ kind: 'block', name: entity.block?.name ?? '' });
        continue;
      }
    }
    const copy = cloneEntity(entity);
    copy.layer = target.layers.get(layerName) ?? fallback;
    if (copy instanceof Insert) copy.block = block;
    if (factor !== 1) {
      try {
        transformEntity(copy, matrix);
      } catch (error) {
        if (!(error instanceof TransformRefused)) throw error;
        skipped.push({ kind: 'scale', name: entity.objectName() });
        continue;
      }
    }
    copies.push(copy);
  }
  return { entities: copies, skipped };
}
