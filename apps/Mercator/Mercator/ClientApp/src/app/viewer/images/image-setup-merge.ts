import type { ImageSetup } from './image-setup';

// Two tabs that change one setup (docs/mercator_3d_views_PRD.md D37). A setup is saved whole, so what another tab saved in between has to be
// brought in first, or it would be erased.

interface Item {
  readonly id: string;
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What was done here since `base`, item by item, on top of `theirs`. An item that both changed is as it is here: this save is the later one. */
function mergedList<T extends Item>(base: readonly T[], mine: readonly T[], theirs: readonly T[]): readonly T[] {
  const [before, here, there] = [base, mine, theirs].map((list) => new Map(list.map((item) => [item.id, item])));
  const kept = theirs.flatMap((item) => {
    const own = here.get(item.id);
    const old = before.get(item.id);
    // Removed here, unless it is new from there.
    if (own === undefined) return old === undefined ? [item] : [];
    // The same object as long as nothing changed, so a window that looks through this camera has nothing to follow.
    return [(old !== undefined && same(own, old) && !same(own, item)) ? item : own];
  });
  // New here, or changed here while it was removed there.
  const added = mine.filter((item) => !there.has(item.id) && !same(item, before.get(item.id)));
  return [...kept, ...added];
}

export function mergedSetup(base: ImageSetup, mine: ImageSetup, theirs: ImageSetup): ImageSetup {
  return {
    zones: mergedList(base.zones, mine.zones, theirs.zones),
    cameras: mergedList(base.cameras, mine.cameras, theirs.cameras),
    exports: mergedList(base.exports, mine.exports, theirs.exports),
    sections: mergedList(base.sections, mine.sections, theirs.sections),
    views: mergedList(base.views, mine.views, theirs.views),
  };
}
