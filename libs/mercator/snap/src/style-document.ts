import { AppId, Layer, layerNameRefusal, readKeyValues, STYLE_APP, writeKeyValues, type BlockRecord, type CadDocument } from '@mintplayer/mercator-cad';
import { seedEntity, styleSettingsPairs } from './style-item-command';
import { styleItemName } from './styles-library';
import type { StyleItemSeed } from './style-files';

// Seeds into a whole document (docs/mercator_styles_symbols_PRD.md D48): a Pythagoras library uploaded on My drawings
// becomes one style drawing per group, each the new-drawing template with the group's items added, written as DXF and
// imported as any upload is. `styleItemCommand` adds one item to an open drawing as records; this adds many to a
// document that is not open anywhere yet.

/** What `addStyleItems` did: the items added, and the names of those it could not name. */
export interface StyleItemsAdded {
  readonly added: number;
  readonly unnamed: readonly string[];
  /** The name each seed got, in the seeds' order: a code library names its items by them. Null for one without. */
  readonly names: readonly (string | null)[];
}

/**
 * Adds `seeds` to `document` as items of a style drawing: per seed, a layer with its MERCATOR_STYLE pairs and its
 * shapes in model space on it, a hotspot or snap point with its role. A name a layer has already gets `_2`, `_3`, ...
 * Handles come from the document's handle seed. The application id is registered once. Lay the seeds out first
 * (`layoutSeeds`): a file draws each round its own origin.
 */
export function addStyleItems(document: CadDocument, seeds: readonly StyleItemSeed[]): StyleItemsAdded {
  const { model, take } = prepared(document);
  const names = document.layers.entries().map((layer: Layer) => layer.name);
  const unnamed: string[] = [];
  const given: (string | null)[] = [];
  let added = 0;
  for (const seed of seeds) {
    const base = styleItemName(seed.name);
    let name: string | null = null;
    for (let n = 1; n <= 99 && name === null; n++) {
      const candidate = n === 1 ? base : `${base}_${n}`;
      if (layerNameRefusal(candidate, names) === null) name = candidate;
    }
    given.push(name);
    if (name === null) {
      unnamed.push(seed.name);
      continue;
    }
    names.push(name);
    const layer = new Layer(name);
    layer.handle = take();
    document.layers.add(layer);
    fillItem(model, layer, seed, take);
    added++;
  }
  return { added, unnamed, names: given };
}

/** What the writers share: the model space, and the document's handle seed taken one at a time, after the application id is registered. */
function prepared(document: CadDocument): { model: BlockRecord; take: () => number } {
  const model = document.modelSpace();
  if (model === null) throw new Error('The document has no model space.');
  // Never a handle the document has: a seed that lags behind its records would reuse one.
  let highest = 0;
  for (const layer of document.layers.entries()) highest = Math.max(highest, layer.handle);
  for (const entity of model.entities) highest = Math.max(highest, entity.handle);
  document.header.handleSeed = Math.max(Number(document.header.handleSeed), highest + 1);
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
  return { model, take };
}

/** Writes a seed's settings on its layer, and its shapes in model space on that layer. */
function fillItem(model: BlockRecord, layer: Layer, seed: StyleItemSeed, take: () => number): void {
  writeKeyValues(layer, STYLE_APP, styleSettingsPairs({ kind: seed.kind, size: seed.size, display: seed.display, rotatable: seed.rotatable, north: seed.north }));
  for (const shape of seed.shapes) {
    const entity = seedEntity(shape);
    if (shape.role !== null) writeKeyValues(entity, STYLE_APP, { role: shape.role });
    entity.handle = take();
    entity.owner = model;
    entity.layer = layer;
    model.entities.push(entity);
  }
}

/** The kinds a layer of a style drawing can have: the layers with one are its items. */
const ITEM_KINDS: readonly string[] = ['symbol', 'lineStyle', 'pattern'];

/** The kind of an item layer, or null for layer 0 and any layer without one. */
function itemKind(layer: Layer): string | null {
  const kind = layer.name === '0' ? undefined : readKeyValues(layer, STYLE_APP).get('kind');
  return typeof kind === 'string' && ITEM_KINDS.includes(kind) ? kind : null;
}

/** One seed of a replacement: the name it has in the drawing, and the layer that is renewed, or null for a new one. */
interface PlannedItem {
  readonly seed: StyleItemSeed;
  readonly name: string;
  readonly layer: Layer | null;
}

interface ReplacementPlan {
  readonly items: readonly PlannedItem[];
  /** Per seed, in order: its name in the drawing, or null for one that can't be named. */
  readonly names: readonly (string | null)[];
  readonly unnamed: readonly string[];
  /** The item layers no seed matched: they stay, or go. */
  readonly absent: readonly Layer[];
}

/**
 * Which layer each seed lands on. The seeds are named as `addStyleItems` names them in an empty drawing (a name the file holds
 * twice gets `_2`, `_3`, ...), so the same file names its items alike every time. A seed whose name and kind a layer has renews
 * that layer; any other is new, under that name or the first `_n` the drawing does not have.
 */
function planReplacement(document: CadDocument, seeds: readonly StyleItemSeed[]): ReplacementPlan {
  const own = new Set<string>();
  const filed: (string | null)[] = [];
  for (const seed of seeds) {
    const base = styleItemName(seed.name);
    let name: string | null = null;
    for (let n = 1; n <= 99 && name === null; n++) {
      const candidate = n === 1 ? base : `${base}_${n}`;
      if (layerNameRefusal(candidate, own) === null) name = candidate;
    }
    if (name !== null) own.add(name.toUpperCase());
    filed.push(name);
  }
  const layers = document.layers.entries();
  const taken = new Set([...layers.map((layer: Layer) => layer.name.toUpperCase()), ...own]);
  const items: PlannedItem[] = [];
  const names: (string | null)[] = [];
  const unnamed: string[] = [];
  const matched = new Set<Layer>();
  seeds.forEach((seed, i) => {
    const wanted = filed[i];
    if (wanted === null) {
      unnamed.push(seed.name);
      names.push(null);
      return;
    }
    const layer = document.layers.get(wanted);
    if (layer !== null && itemKind(layer) === seed.kind) {
      matched.add(layer);
      items.push({ seed, name: layer.name, layer });
      names.push(layer.name);
      return;
    }
    let name: string | null = layer === null ? wanted : null;
    for (let n = 2; n <= 99 && name === null; n++) {
      const candidate = `${styleItemName(seed.name)}_${n}`;
      if (layerNameRefusal(candidate, taken) === null) name = candidate;
    }
    if (name === null) {
      unnamed.push(seed.name);
      names.push(null);
      return;
    }
    taken.add(name.toUpperCase());
    items.push({ seed, name, layer: null });
    names.push(name);
  });
  const absent = layers.filter((layer: Layer) => itemKind(layer) !== null && !matched.has(layer));
  return { items, names, unnamed, absent };
}

/** What `replaceStyleItems` did: the items renewed, added, kept and removed, and those it could not name. */
export interface StyleItemsReplaced {
  /** Items of the file that had a layer already: its settings and shapes are the file's now, its handle is the same. */
  readonly renewed: number;
  readonly added: number;
  /** Items the file does not hold, left as they were. */
  readonly kept: number;
  readonly removed: number;
  readonly unnamed: readonly string[];
  /** The name each seed got, in the seeds' order. Null for one without. */
  readonly names: readonly (string | null)[];
}

/** What a replacement would do, known before anything is written: for the dialog that asks first. */
export interface StyleReplacement {
  /** The names of the items that a layer has already, in the file's order. */
  readonly renewed: readonly string[];
  readonly added: readonly string[];
  /** The items of the drawing that the file does not hold: they stay, or go with "Also remove". */
  readonly absent: readonly { readonly name: string; readonly kind: string }[];
  readonly unnamed: readonly string[];
}

/** What `replaceStyleItems(document, seeds, ...)` would do, with `document` left as it is. */
export function styleReplacement(document: CadDocument, seeds: readonly StyleItemSeed[]): StyleReplacement {
  const plan = planReplacement(document, seeds);
  return {
    renewed: plan.items.filter((item) => item.layer !== null).map((item) => item.name),
    added: plan.items.filter((item) => item.layer === null).map((item) => item.name),
    absent: plan.absent.map((layer) => ({ name: layer.name, kind: itemKind(layer)! })),
    unnamed: plan.unnamed,
  };
}

/**
 * Puts `seeds` into `document`, a style drawing as it is now, as a new upload of its library (docs/mercator_library_update_PRD.md
 * D8). A seed with the name and kind of a layer renews it: the layer keeps its handle, and its settings and the shapes on it
 * become the seed's. The others are added, as `addStyleItems` does. An item layer no seed matched stays, or goes with `remove`;
 * layer 0, a layer without a kind and every entity on another layer stay. Handles are never reused. Lay the seeds out first.
 */
export function replaceStyleItems(document: CadDocument, seeds: readonly StyleItemSeed[], { remove }: { remove: boolean }): StyleItemsReplaced {
  const plan = planReplacement(document, seeds);
  const { model, take } = prepared(document);
  const renewing = new Set(plan.items.flatMap((item) => (item.layer === null ? [] : [item.layer])));
  const going = new Set(remove ? plan.absent : []);
  for (let i = model.entities.length - 1; i >= 0; i--) {
    const layer = model.entities[i].layer as Layer;
    if (renewing.has(layer) || going.has(layer)) model.entities.splice(i, 1);
  }
  if (going.size > 0) {
    document.layers.items = document.layers.items.filter((layer: Layer) => !going.has(layer));
    document.layers.byName = new Map(document.layers.items.map((layer: Layer, i: number) => [layer.name.toUpperCase(), i]));
  }
  let added = 0;
  for (const { seed, name, layer } of plan.items) {
    if (layer !== null) {
      fillItem(model, layer, seed, take);
      continue;
    }
    const made = new Layer(name);
    made.handle = take();
    document.layers.add(made);
    fillItem(model, made, seed, take);
    added++;
  }
  return { renewed: renewing.size, added, kept: remove ? 0 : plan.absent.length, removed: going.size, unnamed: plan.unnamed, names: plan.names };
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
