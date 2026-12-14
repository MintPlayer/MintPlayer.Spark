import { ANNOT_APP, type Association } from '@mintplayer/mercator-annotate';
import { changeKeyValues, readKeyValues, type Dimension } from '@mintplayer/mercator-cad';

// What a dimension follows (annotation PRD D6): the two functions the worker calls, and nothing else knows where it is kept.
//
// Until the CAD library has the file object `DimensionAssociation` (DIMASSOC, what AutoCAD writes), the link is kept in Mercator's
// own xdata (`MERCATOR_ANNOT`, key `assoc`, as JSON). When the object is there, only these two functions change: read it from the
// object and write it to the object, and keep the xdata for the references AutoCAD has no slot for (`end`, `shape2`).

export const ASSOCIATION_KEY = 'assoc';

/** The association a dimension keeps, or null when it follows nothing (or what it kept is not an association). */
export function readAssociation(dimension: Dimension): Association | null {
  const text = readKeyValues(dimension, ANNOT_APP).get(ASSOCIATION_KEY);
  if (typeof text !== 'string' || text === '') return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const { refs, transSpace } = value as { refs?: unknown; transSpace?: unknown };
    return Array.isArray(refs) ? { refs: refs as Association['refs'], transSpace: transSpace === true } : null;
  } catch {
    return null;
  }
}

/** Writes the association; null takes it away (a dissociated dimension). The caller registers the application id. */
export function writeAssociation(dimension: Dimension, association: Association | null): void {
  changeKeyValues(dimension, ANNOT_APP, { [ASSOCIATION_KEY]: association === null ? null : JSON.stringify(association) });
}
