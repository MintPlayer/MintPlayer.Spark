import { eraseCommand, headerCommand, Insert, recordValueOf, replaceCommand, type CadDocument, type Command, type PcbDesign, type RecordObject } from '@mintplayer/mercator-cad';
import { DESIGNATOR_TAG, fillNewInsert, footprintPadNets } from '@mintplayer/mercator-snap';
import type { PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { numberInsert } from './annotation-modify';
import { boardOwner, padNetsOf, padNumbers, type DesignPlan, type Overlay } from './pcb-board';
import { ownerEntities } from './pcb-board-items';
import { applyConnectors, connectorBlocks } from './pcb-connect';

/**
 * The command that applies `all` (named `name`) to the boards that follow, or an empty one: the footprints taken away, swapped (the part's
 * new block, its attributes made again keeping their values, its pads' nets from the plan) and given their pads' new nets, the connectors between the
 * boards (multi-board PRD D9), the copper of a net that is no net any more on the net that took its pads (followups PRD D1), and the design's own data.
 * A frozen board is left as it is (D4). `header` is the head's header record, which the design's command restores. The copper the command itself
 * changes (`overlay`) is left as the command leaves it. `edges` are the boards whose edge it moves.
 */
export async function applyDesignPlan(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  header: RecordObject | undefined,
  all: DesignPlan,
  name: string,
  { overlay = new Map(), own = new Set(), edges = new Set() }: { readonly overlay?: Overlay; readonly own?: ReadonlySet<string>; readonly edges?: ReadonlySet<number> } = {},
): Promise<Command> {
  const { nets, implementations } = all;
  const erased: PlacedCopy[] = [];
  const changed = new Map<string, PlacedCopy>();
  const styles = (style: string) => document.textStyles.get(style) ?? null;
  // The ids the plan gave are taken from here on.
  design.nextId = Math.max(design.nextId, all.nextId);
  const { command: blocks, made } = await connectorBlocks(host, document, design, all, name);
  for (const { plan, footprints } of implementations) {
    const following = (handle: string): PlacedCopy | undefined => {
      const found = footprints.get(handle);
      return found === undefined || found.board.frozen ? undefined : found.copy;
    };
    erased.push(...plan.remove.flatMap((handle) => following(handle) ?? []));
    for (const { handle, footprint } of plan.swap) {
      const copy = following(handle);
      const block = document.blockRecords.get(footprint);
      if (copy === undefined || block === null || !(copy.entity instanceof Insert)) continue;
      const insert = copy.entity;
      const part = insert.pcb!.part!;
      const values = new Map(insert.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));
      if (!values.has(DESIGNATOR_TAG)) values.set(DESIGNATOR_TAG, part.designator);
      insert.block = block;
      fillNewInsert(insert, styles, values);
      numberInsert(insert, () => host.view.seed.take());
      part.footprint = footprint;
      part.padNets = padNetsOf(footprintPadNets(plan, part.id, padNumbers(block)));
      changed.set(handle, copy);
    }
    for (const { handle, padNets } of plan.padNets) {
      const copy = following(handle);
      if (copy === undefined || changed.has(handle)) continue;
      copy.entity.pcb!.part!.padNets = padNetsOf(padNets);
      changed.set(handle, copy);
    }
  }
  const connectors = await applyConnectors(host, document, design, all, name, { overlay, edges }, changed);
  erased.push(...connectors.erased);
  let command = joined(blocks, connectors.command);
  if (erased.length > 0) command = joined(command, eraseCommand(name, erased.map(({ records }) => records)));

  for (const board of nets.renumbered.size === 0 ? [] : design.boards) {
    const owner = board.frozen ? null : boardOwner(document, board);
    if (owner === null) continue;
    const gone = new Set(erased.map(({ records }) => records[0][0]));
    const copper = [...(await ownerEntities(host, owner))].filter(([handle, { entity }]) => !own.has(handle) && !changed.has(handle) && !gone.has(handle) && nets.renumbered.has(entity.pcb?.net ?? 0));
    const shapes = await host.readShapes(
      copper.map(([handle, { cell }]) => ({ handle, cell })),
      true,
    );
    for (const shape of shapes) changed.set(shape.records[0][0], shape as PlacedCopy);
  }
  for (const { entity } of changed.values()) if (entity.pcb !== null && entity.pcb !== undefined) entity.pcb.net = nets.renumbered.get(entity.pcb.net) ?? entity.pcb.net;
  if (changed.size > 0) command = joined(command, replaceCommand(name, [...changed.values()]));

  if (nets.netsChanged) design.nets = [...nets.nets];
  if (nets.netsChanged || made || connectors.stored) command = joined(command, headerCommand(name, header, { pcb: recordValueOf(design) }, []));
  return command;
}
