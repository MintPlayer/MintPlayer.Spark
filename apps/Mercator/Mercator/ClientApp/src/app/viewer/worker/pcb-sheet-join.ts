import {
  addEntitiesCommand,
  currentLayer,
  footprintOfPart,
  implementationOf,
  layerOfRole,
  newEntitiesCommand,
  PcbLabel,
  PcbLabelKind,
  PcbLayerRole,
  XYZ,
  type CadDocument,
  type Command,
  type PcbBoard,
  type PcbDesign,
} from '@mintplayer/mercator-cad';
import { netlist, SheetLabelKind, type Schematic } from '@mintplayer/mercator-pcb';
import { joinOf, padKey, padsOfNet, type JoinNet } from '@mintplayer/mercator-snap';
import { joined, type StylesHost } from '../styles/styles-host';
import { boardFootprints, designSchematic, netFacts, partFacts, placedParts } from './pcb-board';
import { isPlacedGate, placedPins, samePoint, sheetItems } from './pcb-sheet';

// The schematic follows a track that makes two nets one (docs/mercator_command_ui_PRD.md D48): a label of one name at a pin of each. The board's
// nets come from the sheets, so the footprints' pads get their net from the same command.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The nets nothing is joined to yet, by name: one pin, and no label of any kind. A name another net has too, two parts being `R?`, is not among them. */
export function freeNetNames(schematic: Schematic): Set<string> {
  const { nets } = netlist(schematic);
  const isFree = (net: (typeof nets)[number]): boolean => !net.named && net.pins.length === 1;
  const taken = new Set(nets.filter((net) => !isFree(net)).map((net) => net.name));
  return new Set(nets.filter(isFree).flatMap((net) => (taken.has(net.name) ? [] : [net.name])));
}

/** The labels' command, the name they give, and the sheets they stand on; null when the two nets cannot be joined by a label. */
export async function joinOnSheets(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  board: PcbBoard,
  name: string,
  netIds: readonly number[],
): Promise<{ readonly command: Command; readonly net: string; readonly owners: readonly string[] } | null> {
  const { schematic, index, sheets, parts } = await designSchematic(host, document);
  const { nets } = netlist(schematic);
  // A net is found by its pins' pads, not by its name: two parts that are both `R?` have nets of one name.
  // The pads are those of the board's own implementation, which may have another footprint for a part (multi-board PRD D42).
  const implementation = implementationOf(design, board);
  const facing = new Map([...partFacts(parts)].map(([id, part]) => [id, implementation === null ? part : { ...part, footprint: footprintOfPart(implementation, id, part.footprint) }]));
  const padsOf = netFacts(schematic, nets).map((net) => padsOfNet(design, facing, net));
  const netOfPad = new Map(
    boardFootprints(document, await placedParts(host), implementation).flatMap(({ entity }) => {
      const part = entity.pcb!.part!;
      return part.padNets.map((padNet) => [padKey(part.id, padNet.pad), padNet.net] as const);
    }),
  );
  const pins = new Map(schematic.pins.map((pin) => [pin.id, pin]));
  const labels = new Map(schematic.labels.map((label) => [label.id, label]));
  const facts = netIds.map((id): JoinNet | null => {
    const found = nets.find((_, at) => padsOf[at].some((pad) => netOfPad.get(pad) === id));
    if (found === undefined) return null;
    const own = found.labels.flatMap((label) => labels.get(label) ?? []).filter((label) => label.kind === SheetLabelKind.Local && label.name === found.name);
    return {
      name: found.name,
      named: found.named,
      rank: found.topRank,
      pins: found.pins.flatMap((pin) => (pins.has(pin) ? [{ id: pin, sheet: pins.get(pin)!.sheet }] : [])),
      sheets: own.map((label) => label.sheet),
    };
  });
  const taken = new Set([...nets.map((net) => net.name), ...schematic.labels.map((label) => label.name)]);
  const join = facts.some((net) => net === null) ? null : joinOf(facts as JoinNet[], taken);
  if (join === null) return null;

  const layer = layerOfRole(document, PcbLayerRole.Schematic) ?? currentLayer(document);
  let command: Command | null = null;
  const owners = new Set<string>();
  for (const place of join.at) {
    const pin = pins.get(place.id)!;
    const sheet = sheets[pin.sheet - 1].associatedBlock!;
    const gate = (await sheetItems(host, hex(sheet.handle))).get(index.handles.get(pin.id) ?? '')?.entity;
    const way = gate !== undefined && isPlacedGate(gate) ? placedPins(gate).find(({ at }) => samePoint(at, [pin.x, pin.y])) : undefined;
    const label = Object.assign(new PcbLabel(), {
      name: join.name,
      kind: join.global ? PcbLabelKind.Global : PcbLabelKind.Local,
      location: new XYZ(pin.x, pin.y, 0),
      rotation: way?.away ?? 0,
    });
    addEntitiesCommand(name, [label], sheet, layer, host.view.seed);
    const added = newEntitiesCommand(name, [label]);
    host.placeNew(hex(sheet.handle), document, [label], added.operations);
    command = command === null ? added : joined(command, added);
    owners.add(hex(sheet.handle));
  }
  return command === null ? null : { command, net: join.name, owners: [...owners] };
}
