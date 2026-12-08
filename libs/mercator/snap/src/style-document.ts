import { AppId, draftEntity, Layer, layerNameRefusal, STYLE_APP, writeKeyValues, type CadDocument, type Entity, type LineWeightType } from '@mintplayer/mercator-cad';
import { fillEntity, seedColor, styleSettingsPairs } from './style-item-command';
import type { StyleItemSeed } from './style-files';

// Seeds into a whole document (docs/mercator_styles_symbols_PRD.md D48): a Pythagoras library uploaded on My drawings
// becomes one style drawing per group, each the new-drawing template with the group's items added, written as DXF and
// imported as any upload is. `styleItemCommand` adds one item to an open drawing as records; this adds many to a
// document that is not open anywhere yet.

/** A character a layer name cannot hold (`layer-add.ts`'s rule), replaced by `_`. */
const INVALID_NAME = /[<>/\\":;?*|,=`]/g;

/** What `addStyleItems` did: the items added, and the names of those it could not name. */
export interface StyleItemsAdded {
  readonly added: number;
  readonly unnamed: readonly string[];
}

/**
 * Adds `seeds` to `document` as items of a style drawing: per seed, a layer with its MERCATOR_STYLE pairs and its
 * shapes in model space on it, a hotspot or snap point with its role. A name a layer has already gets `_2`, `_3`, ...
 * Handles come from the document's handle seed. The application id is registered once. Lay the seeds out first
 * (`layoutSeeds`): a file draws each round its own origin.
 */
export function addStyleItems(document: CadDocument, seeds: readonly StyleItemSeed[]): StyleItemsAdded {
  const model = document.modelSpace();
  if (model === null) throw new Error('The document has no model space.');
  const take = (): number => {
    const handle = Number(document.header.handleSeed);
    document.header.handleSeed = handle + 1;
    return handle;
  };
  if (!document.appIds.entries().some((app: AppId) => app.name === STYLE_APP)) {
    const app = new AppId(STYLE_APP);
    app.handle = take();
    document.appIds.add(app);
  }
  const names = document.layers.entries().map((layer: Layer) => layer.name);
  const unnamed: string[] = [];
  let added = 0;
  for (const seed of seeds) {
    const base = seed.name.replace(INVALID_NAME, '_').trim().slice(0, 250);
    let name: string | null = null;
    for (let n = 1; n <= 99 && name === null; n++) {
      const candidate = n === 1 ? base : `${base}_${n}`;
      if (layerNameRefusal(candidate, names) === null) name = candidate;
    }
    if (name === null) {
      unnamed.push(seed.name);
      continue;
    }
    names.push(name);
    const layer = new Layer(name);
    layer.handle = take();
    writeKeyValues(layer, STYLE_APP, styleSettingsPairs({ kind: seed.kind, size: seed.size, display: seed.display, rotatable: seed.rotatable, north: seed.north }));
    document.layers.add(layer);
    for (const shape of seed.shapes) {
      const entity: Entity = shape.draft.kind === 'fill' ? fillEntity(shape.draft) : draftEntity(shape.draft);
      if (shape.color !== undefined) entity.color = seedColor(shape.color);
      if (shape.weight !== undefined) entity.lineWeight = shape.weight as LineWeightType;
      if (shape.role !== null) writeKeyValues(entity, STYLE_APP, { role: shape.role });
      entity.handle = take();
      entity.owner = model;
      entity.layer = layer;
      model.entities.push(entity);
    }
    added++;
  }
  return { added, unnamed };
}

/** Groups seeds by their `group`, in the order each group first appears; a seed without one goes under `fallback`. */
export function seedsByGroup<T extends StyleItemSeed>(seeds: readonly T[], fallback: string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const seed of seeds) {
    const group = seed.group?.trim() || fallback;
    const list = groups.get(group);
    if (list === undefined) groups.set(group, [seed]);
    else list.push(seed);
  }
  return groups;
}
