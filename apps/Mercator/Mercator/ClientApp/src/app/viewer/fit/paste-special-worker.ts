import { exchangeAxes, pointsAmong, transformEntity, type ClipboardShape, type Entity, type HeightAt, type Similarity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { detachVertices, mapped, pasteCorner, placeBaseAt, wholePlan, type PastePlan } from '@mintplayer/mercator-snap';
import { NO_HEIGHT } from '../shape-names';

// Paste special in the worker (docs/mercator_surveying_PRD.md D31): the part of a paste that is not one matrix. With exchanged
// axes, each shape is brought to the coordinate system, seen from the front or the side there, and then taken to its place. At a
// point, that place is known only when all shapes are as the changes leave them. Any other plan is one matrix, and goes through
// the paste's `placement`.

/** What the paste needs to change the shapes, and to place them. */
export interface SpecialPaste {
  readonly plan: PastePlan;
  /** The base point the shapes were copied with, if any. */
  readonly base: Vec2 | null;
  /** The height of the survey point that stands at a place of the system's plan. */
  readonly heightAt: HeightAt;
}

/** How fine the places of survey points are told apart: a millimetre. A link is a place, not a name. */
const GRID = 1000;

/**
 * The paste of a plan that exchanges the axes or ends at a point; null for a plan that is one matrix. The heights come from the survey points among
 * the shapes: a corner linked to one stands where it does, so its height is the point's (D31).
 */
export function specialPaste(shapes: readonly ClipboardShape[], plan: PastePlan, base: Vec2 | null = null): SpecialPaste | null {
  if (plan.axes === 'none' && plan.at === undefined) return null;
  const heights = new Map<string, number>();
  for (const point of pointsAmong(shapes.flat(), null)) {
    if (point.height === null) continue;
    const [x, y] = mapped(plan.before, [point.x, point.y]);
    heights.set(`${Math.round(x * GRID)}/${Math.round(y * GRID)}`, point.height);
  }
  const heightAt: HeightAt = (x, y) => {
    const [cx, cy] = [Math.round(x * GRID), Math.round(y * GRID)];
    // A place on the edge between two squares is found in either.
    for (const dx of [0, -1, 1]) {
      for (const dy of [0, -1, 1]) {
        const height = heights.get(`${cx + dx}/${cy + dy}`);
        if (height !== undefined) return height;
      }
    }
    return null;
  };
  return { plan, base, heightAt };
}

/** What became of a shape: where it is now, or why it is left out (its type name, with the reason when it is the lack of a height). */
export type SpecialOutcome = { readonly entity: Entity } | { readonly left: string };

/** A detached shape, as the plan leaves it: in the system, seen from the front or the side, and in its place. */
export function specialShape({ plan, heightAt }: SpecialPaste, entity: Entity): SpecialOutcome {
  const whole = wholePlan(plan);
  if (whole !== null || plan.axes === 'none') {
    if (whole !== null) transformEntity(entity, whole);
    return { entity };
  }
  const name = entity.objectName();
  transformEntity(entity, plan.before);
  const outcome = exchangeAxes(entity, plan.axes, heightAt);
  if (outcome.kind === 'no-height') return { left: name + NO_HEIGHT };
  if (outcome.kind === 'unsupported') return { left: name };
  // The links named places and nodes of the plan: they have no meaning in the elevation.
  detachVertices(outcome.entity, null);
  transformEntity(outcome.entity, plan.after as Similarity);
  return { entity: outcome.entity };
}

/** A paste at a point: the shapes' base point goes there, now that each is as the changes leave it. `places` are the points they are drawn through. */
export function placeSpecial({ plan, base, heightAt }: SpecialPaste, entities: readonly Entity[], places: readonly Vec2[]): Similarity | null {
  const { at } = plan;
  if (at === undefined) return null;
  const corner = pasteCorner(at, base, places, base === null ? null : heightAt(...mapped(plan.before, base)));
  const move = placeBaseAt(corner, at.point);
  for (const entity of entities) transformEntity(entity, move);
  return move;
}
