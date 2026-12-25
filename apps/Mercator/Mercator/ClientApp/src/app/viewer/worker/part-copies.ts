import { headerCommand, Insert, recordValueOf, type Command, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import { connectorNames, DESIGNATOR_TAG, isPcbDesign, nextDesignator } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import { onBoard, placedParts } from './pcb-board';

/**
 * A copied schematic part is a part of its own (docs/mercator_pcb_followups_PRD.md D33): the gates among `copies` get a new part id and the next
 * free designator, in the entities themselves. The gates of one part that were copied together stay one part. A part that was cut keeps
 * both, as it is on no sheet any more; one `foreign` to this design never does, because its id was another design's.
 *
 * Returns the command that keeps the design's counter, for the same step as the copies; null when no copy got a new id.
 */
export async function numberCopies(host: StylesHost, name: string, copies: readonly Entity[], foreign: boolean): Promise<Command | null> {
  const { view } = host;
  const { document } = view.builder.entities([]);
  const design = document.header.pcb;
  const gates = copies.filter((entity): entity is Insert => entity instanceof Insert && (entity.pcb?.part?.gate ?? '') !== '' && !onBoard(document, entity));
  if (gates.length === 0 || design === null || !isPcbDesign(document)) return null;

  const header = view.contentHead.document['header'] as RecordObject | undefined;
  const placed = await placedParts(host);
  const taken = new Set(placed.filter(({ entity }) => !onBoard(document, entity)).map(({ entity }) => entity.pcb!.part!.id));
  const designators = new Set([...placed.map(({ entity }) => entity.pcb!.part!.designator), ...connectorNames(design)]);
  // ARRAY makes several copies of one gate: the second one of a gate is of the second new part.
  const times = new Map<string, number>();
  const parts = new Map<string, { id: number; designator: string }>();
  for (const insert of gates) {
    const part = insert.pcb!.part!;
    const gate = `${part.id}/${part.gate}`;
    const time = times.get(gate) ?? 0;
    times.set(gate, time + 1);
    if (!foreign && time === 0 && !taken.has(part.id)) continue;
    const key = `${part.id}/${time}`;
    let fresh = parts.get(key);
    if (fresh === undefined) {
      fresh = { id: design.nextId++, designator: nextDesignator(part.designator.replace(/[\d?]+$/, ''), designators) };
      designators.add(fresh.designator);
      parts.set(key, fresh);
    }
    // The text is the designator, and the gate's name behind it when the part has more gates than one.
    for (const attribute of insert.attributes) {
      if (attribute.tagName.toUpperCase() === DESIGNATOR_TAG && attribute.value.startsWith(part.designator)) attribute.value = fresh.designator + attribute.value.slice(part.designator.length);
    }
    part.id = fresh.id;
    part.designator = fresh.designator;
    part.boardFirst = false;
  }
  return parts.size === 0 ? null : headerCommand(name, header, { pcb: recordValueOf(design) }, []);
}
