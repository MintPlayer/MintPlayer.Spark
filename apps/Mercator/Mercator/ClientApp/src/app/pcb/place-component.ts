import type { ClipboardPayload, Draft } from '@mintplayer/mercator-cad';
import type { Body3DSettings, ComponentSource, PlaceChoice } from '@mintplayer/mercator-snap';
import type { PersistentObject } from '@mintplayer/ng-spark/models';
import { recordsOfDrawing } from '../import/drawing-records';
import { gatesOf, packagesOf, parametersOf, pinPadsOf, simulationOfItem } from './pcb-component-rows';
import { listParts, partKey } from './pcb-parts';

// What PLACE takes of a component of the user's library (docs/mercator_pcb_PRD.md §5.5 C3, D5): the component as the design copies it,
// its symbols and footprints as one-block payloads, and each gate's outline for the preview. The CAD and snap libraries load on the
// first component: they are not in the app's first bundle.

/** A component's text attribute. */
const value = (item: PersistentObject, name: string): string => {
  const found = item.attributes.find((attribute) => attribute.name === name)?.value;
  return found === null || found === undefined ? '' : String(found);
};

/** Why a component cannot be placed: a gate without a symbol. */
export class PlaceRefused extends Error {
  constructor(readonly code: 'pcbPlaceNoSymbol' | 'pcbPlaceNoGate') {
    super(code);
  }
}

/** When each of the user's part drawings was last changed, by key (ISO 8601). */
export async function partTimes(): Promise<Map<string, string>> {
  const lists = await Promise.all([listParts('PcbSymbol'), listParts('PcbFootprint')]);
  return new Map(lists.flat().flatMap((part) => (part.modifiedAt === undefined ? [] : [[part.key, part.modifiedAt] as const])));
}

/**
 * A library component's version (§5.5 C9, D5): when it or one of its part drawings was last changed, the latest, as an ISO time. A
 * design's copy keeps it; a later one is a newer version. Empty when nothing says.
 */
export function libraryVersion(item: PersistentObject, times: ReadonlyMap<string, string>): string {
  const ids = [...gatesOf(item).map((gate) => gate.symbol), ...packagesOf(item).map((pack) => pack.footprint)].filter((id): id is string => id !== null);
  const stamps = [value(item, 'ModifiedAt'), ...ids.map((id) => times.get(partKey(id)) ?? '')].map((stamp) => Date.parse(stamp)).filter((ms) => Number.isFinite(ms));
  return stamps.length === 0 ? '' : new Date(Math.max(...stamps)).toISOString();
}

/** Whether a library version is later than the one a copy keeps. */
export const isNewer = (library: string, copied: string): boolean => {
  const now = Date.parse(library);
  const then = Date.parse(copied);
  return Number.isFinite(now) && (!Number.isFinite(then) || now > then);
};

/** A name not among `taken`: the name, else the name and a number. */
const freeOf = (name: string, taken: ReadonlySet<string>): string => {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} (${n})`)) return `${name} (${n})`;
};

/**
 * The design's copy of `item` (a loaded PcbComponent) and its gates' outlines: what the PLACE form answers. An update (C9) gives the
 * design's block names in `taken`: the new version's blocks take free names beside the old ones.
 */
export async function placeChoice(
  item: PersistentObject,
  taken: ReadonlySet<string> = new Set(),
  times?: ReadonlyMap<string, string>,
): Promise<PlaceChoice & { readonly source: ComponentSource }> {
  const gates = gatesOf(item);
  if (gates.length === 0) throw new PlaceRefused('pcbPlaceNoGate');
  if (gates.some((gate) => gate.symbol === null)) throw new PlaceRefused('pcbPlaceNoSymbol');
  const [{ fromRecords }, { body3dSettings, footprintOutline, partBlockPayload, symbolOutline }] = await Promise.all([
    import('@mintplayer/mercator-cad'),
    import('@mintplayer/mercator-snap'),
  ]);
  const blocks: ClipboardPayload[] = [];
  const outlines = new Map<string, Draft[]>();
  const blockNames = new Map<string, string>();
  // §5.10 T6: each footprint drawing's 3D body, which the design's copy keeps.
  const bodies = new Map<string, Body3DSettings | null>();
  const used = new Set(taken);
  // Each part drawing once, as the block named by the drawing's name: a symbol two gates share is one block. A symbol's outline is
  // PLACE's preview on a sheet, the first footprint's on the board (D26).
  const take = async (id: string, wanted: string, outline: 'symbol' | 'footprint' | null): Promise<string> => {
    const known = blockNames.get(id);
    if (known !== undefined) return known;
    const name = freeOf(wanted, used);
    used.add(name);
    const document = fromRecords((await recordsOfDrawing(partKey(id))).records);
    if (outline === 'symbol') outlines.set(id, symbolOutline(document));
    else bodies.set(id, body3dSettings(document.header.pcb?.part?.body));
    if (outline === 'footprint') outlines.set(id, footprintOutline(document.modelSpace()?.entities ?? []));
    blocks.push(partBlockPayload(document, name, partKey(id)));
    blockNames.set(id, name);
    return name;
  };
  const gateBlocks: { name: string; block: string; symbol: string }[] = [];
  for (const gate of gates) gateBlocks.push({ name: gate.name, block: await take(gate.symbol!, gate.symbolName ?? gate.name, 'symbol'), symbol: gate.symbol! });
  const map = pinPadsOf(item);
  const footprints: { block: string; pinPads: { gate: string; pin: string; pads: string[] }[]; body: Body3DSettings | null }[] = [];
  let firstFootprint: string | null = null;
  for (const pack of packagesOf(item)) {
    if (pack.footprint === null) continue;
    firstFootprint ??= pack.footprint;
    const block = await take(pack.footprint, pack.footprintName ?? pack.name, pack.footprint === firstFootprint ? 'footprint' : null);
    // A pin on several pads (a ground pin on three) is one row per pad in the table: here they are one pin with its pads.
    const pins = new Map<string, { gate: string; pin: string; pads: string[] }>();
    for (const row of map.filter((r) => r.package === pack.name)) {
      const key = `${row.gate}\n${row.pin}`;
      const pin = pins.get(key) ?? { gate: row.gate, pin: row.pin, pads: [] };
      pin.pads.push(row.pad);
      pins.set(key, pin);
    }
    footprints.push({ block, pinPads: [...pins.values()], body: bodies.get(pack.footprint) ?? null });
  }
  const source: ComponentSource = {
    libraryId: item.id,
    modified: libraryVersion(item, times ?? (await partTimes())),
    name: value(item, 'Name'),
    prefix: value(item, 'Prefix') || 'U',
    description: value(item, 'Description'),
    datasheet: value(item, 'Datasheet'),
    source: value(item, 'Source'),
    licence: value(item, 'Licence'),
    parameters: parametersOf(item),
    gates: gateBlocks.map(({ name, block }) => ({ name, block })),
    footprints,
    blocks,
    simulation: simulationOfItem(item),
  };
  const boardOutline = firstFootprint === null ? undefined : (outlines.get(firstFootprint) ?? []);
  return { libraryId: item.id, source, gates: gateBlocks.map(({ name, symbol }) => ({ name, outline: outlines.get(symbol) ?? [] })), footprintOutline: boardOutline };
}
