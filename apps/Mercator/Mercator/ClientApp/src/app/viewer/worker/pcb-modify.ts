import {
  addEntitiesCommand,
  currentLayer,
  headerCommand,
  Insert,
  layerOfRole,
  newEntitiesCommand,
  PcbExclusion,
  PcbLayerRole,
  recordValueOf,
  replaceCommand,
  type CadDocument,
  type Command,
  type Entity,
  type PcbComponent,
  type PcbDesign,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  addComponentCopy,
  annotate,
  buildInsert,
  componentOf,
  componentValue,
  DESIGNATOR_TAG,
  designatorText,
  fillNewInsert,
  insertSpec,
  isPcbDesign,
  newPart,
  refreshComponent,
  sheetsOf,
  VALUE_TAG,
  type PcbChange,
  type PlacedGate,
  type StyleLookup,
} from '@mintplayer/mercator-snap';
import { placedCopies, type PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import type { ViewRequest } from '../view.protocol';
import { numberInsert } from './annotation-modify';

// The worker's side of a PCB design's own changes (docs/mercator_pcb_PRD.md §5.5 C3, C6, C7): the copy of a component with its blocks,
// a placed gate, ANNOTATE and an excluded check. Each is one undoable command; the design's data (`header.pcb`) changes through a
// header operation in the same command.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const documentOf = (view: Opened): CadDocument => view.builder.entities([]).document;
const stylesOf = (view: Opened): StyleLookup => (name) => documentOf(view).textStyles.get(name) ?? null;
const hex = (handle: number): string => handle.toString(16).toUpperCase();

// The part the gates of the PLACE that is going on belong to, by component: a gate after the first is of the part placed last.
const lastParts = new WeakMap<Opened, Map<string, number>>();

/** The design's data as the head stores it, and the header record its command restores. */
function designOf(view: Opened): { design: PcbDesign; header: RecordObject | undefined } | null {
  const document = documentOf(view);
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return null;
  return { design, header: view.contentHead.document['header'] as RecordObject | undefined };
}

/** The header operation that stores the design as it now is (changed in place). */
const designCommand = (name: string, header: RecordObject | undefined, design: PcbDesign): Command => headerCommand(name, header, { pcb: recordValueOf(design) }, []);

async function finish(host: StylesHost, request: ModifyRequest, command: Command, started: number, said: string[]): Promise<void> {
  const recorded = host.recorded(await host.associated(request.owner, command));
  await host.applyEdit(recorded.operations, [request.owner], started, [], said);
}

export async function pcbModify(host: StylesHost, request: ModifyRequest, change: PcbChange): Promise<void> {
  const started = performance.now();
  const said: string[] = [];
  const { view } = host;
  const held = designOf(view);
  const nothing = (message?: string): Promise<void> => host.applyEdit([], [], started, [], message === undefined ? [] : [message]);
  if (held === null) return nothing('pcbNotDesign');
  const { design, header } = held;
  const op = change.op;
  const name = request.name;

  if (op.op === 'component') {
    // D5: a component is copied into the design once; its later library versions are C9's.
    if (componentOf(design, op.source.libraryId) !== undefined) return nothing();
    let command = emptyCommand(name);
    for (const payload of op.source.blocks) {
      const made = host.payloadBlocks?.(payload, name);
      if (made !== undefined) command = joined(command, made);
    }
    addComponentCopy(design, op.source);
    command = joined(command, designCommand(name, header, design));
    return finish(host, request, command, started, said);
  }

  if (op.op === 'place') {
    const component = componentOf(design, op.libraryId);
    const gate = component?.gates.find((g) => g.name === op.gate);
    const document = documentOf(view);
    const block = gate === undefined ? null : document.blockRecords.get(gate.symbolBlock);
    if (component === undefined || gate === undefined || block === null) return nothing('pcbComponentMissing');
    const owner = document.blockRecords.entries().find((record) => hex(record.handle) === request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
    const parts = lastParts.get(view) ?? new Map<string, number>();
    lastParts.set(view, parts);
    const shape = newPart(design, component, gate.name, op.first ? undefined : parts.get(op.libraryId));
    parts.set(op.libraryId, shape.part!.id);
    const values = { [DESIGNATOR_TAG]: designatorText(shape.part!.designator, gate.name, component), [VALUE_TAG]: componentValue(component) };
    const insert = buildInsert(block, insertSpec(op.at, { rotation: op.rotation, values }), stylesOf(view));
    if (op.mirrored) {
      insert.xScale = -1;
      fillNewInsert(insert, stylesOf(view), new Map(Object.entries(values)));
    }
    insert.pcb = shape;
    // A part goes on the schematic's layer, whatever the current layer is (as a pin does, L6).
    const layer = layerOfRole(document, PcbLayerRole.Schematic) ?? currentLayer(document);
    addEntitiesCommand(name, [insert], owner, layer, view.seed);
    numberInsert(insert, () => view.seed.take());
    const added = newEntitiesCommand(name, [insert]);
    host.placeNew(request.owner, document, [insert], added.operations);
    return finish(host, request, joined(added, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'annotate') {
    const placed = await placedParts(host);
    const document = documentOf(view);
    const sheets = new Map(sheetsOf(document).map((layout, index) => [layout.associatedBlock === null ? '' : hex(layout.associatedBlock.handle), index + 1]));
    const components = new Map(design.components.map((component) => [component.id, component]));
    const gates: PlacedGate[] = placed.flatMap(({ entity }) => {
      const part = entity.pcb?.part;
      const component = part === undefined || part === null ? undefined : components.get(part.component);
      if (!(entity instanceof Insert) || part === null || part === undefined || component === undefined) return [];
      const sheet = sheets.get(entity.owner === null ? '' : hex(entity.owner.handle)) ?? Number.MAX_SAFE_INTEGER;
      return [{ part: part.id, sheet, x: entity.insertPoint.x, y: entity.insertPoint.y, prefix: component.prefix, designator: part.designator }];
    });
    const designators = annotate(gates, op.all);
    const changed = placed.filter(({ entity }) => entity.pcb?.part !== null && entity.pcb?.part !== undefined && designators.has(entity.pcb.part.id));
    if (changed.length === 0) return nothing('pcbAnnotateNothing');
    for (const { entity } of changed) {
      const part = entity.pcb!.part!;
      part.designator = designators.get(part.id)!;
      setDesignator(entity as Insert, designatorText(part.designator, part.gate, components.get(part.component)!));
    }
    said.push(`pcbAnnotated:${changed.length}`);
    return finish(host, request, replaceCommand(name, changed), started, said);
  }

  if (op.op === 'update') {
    // C9: each library version under new block names (the page chose free ones), its copy pointed at them, and every placed gate of it
    // on its gate's new block, with its attributes made again from the new ATTDEFs, keeping their values. One command for them all.
    let command = emptyCommand(name);
    const updated = new Map<number, { oldFootprints: string[] }>();
    for (const source of op.sources) {
      const component = componentOf(design, source.libraryId);
      if (component === undefined) continue;
      for (const payload of source.blocks) {
        const made = host.payloadBlocks?.(payload, name);
        if (made === undefined) continue;
        // In the open document ahead of the command, so the inserts below find the new definitions (as BLOCK's insert does).
        host.prepare(made);
        command = joined(command, made);
      }
      updated.set(component.id, { oldFootprints: component.footprints.map((choice) => choice.block) });
      refreshComponent(component, source);
    }
    if (updated.size === 0) return nothing('pcbComponentMissing');
    const document = documentOf(view);
    const changed: PlacedCopy[] = [];
    for (const copy of await placedParts(host)) {
      const { entity } = copy;
      const part = entity.pcb?.part;
      const was = part === null || part === undefined ? undefined : updated.get(part.component);
      const component = was === undefined ? undefined : design.components.find((c) => c.id === part!.component);
      if (!(entity instanceof Insert) || part === null || part === undefined || was === undefined || component === undefined) continue;
      const gate = component.gates.find((g) => g.name === part.gate) ?? component.gates[0];
      const block = gate === undefined ? null : document.blockRecords.get(gate.symbolBlock);
      if (block === null) continue;
      const values = new Map(entity.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));
      entity.block = block;
      fillNewInsert(entity, stylesOf(view), values);
      numberInsert(entity, () => view.seed.take());
      const at = was.oldFootprints.indexOf(part.footprint);
      part.footprint = component.footprints[at]?.block ?? component.footprints[0]?.block ?? '';
      changed.push(copy);
    }
    if (changed.length > 0) command = joined(command, replaceCommand(name, changed));
    said.push(`pcbUpdated:${updated.size}:${changed.length}`);
    return finish(host, request, joined(command, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'saved') {
    const component = componentOf(design, op.libraryId);
    if (component === undefined) return nothing('pcbComponentMissing');
    component.libraryModified = op.modified;
    component.changedLocally = false;
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  // C7: a check the user excluded, with the reason, kept in the design; a null reason takes the exclusion back.
  const kept = design.exclusions.filter((exclusion) => exclusion.key !== op.key);
  design.exclusions = op.reason === null ? kept : [...kept, Object.assign(new PcbExclusion(), { key: op.key, reason: op.reason })];
  return finish(host, request, designCommand(name, header, design), started, said);
}

/** The placed gates of the design, on every sheet: the INSERTs with a `PcbPart`. */
export function placedParts(host: StylesHost): Promise<PlacedCopy[]> {
  return placedCopies(host, ['"PcbPart"'], (record) => record.$t === 'Insert');
}

/** A placed gate's DESIGNATOR attribute shows `text`. */
function setDesignator(insert: Insert, text: string): void {
  for (const attribute of insert.attributes) if (attribute.tagName.toUpperCase() === DESIGNATOR_TAG) attribute.value = text;
}

/** The component of a placed gate, for the panel and the netlist. */
export const componentOfPart = (design: PcbDesign, entity: Entity): PcbComponent | undefined => {
  const part = entity.pcb?.part;
  return part === null || part === undefined ? undefined : design.components.find((component) => component.id === part.component);
};
