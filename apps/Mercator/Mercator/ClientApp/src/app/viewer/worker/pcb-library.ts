import { Entity, Insert, TextEntity, writeDocumentDxf, type CadDocument } from '@mintplayer/mercator-cad';
import { partTemplate } from '@mintplayer/mercator-pcb';
import { attributeToPlaceholder, componentOf, isPcbDesign, sourceOf, type SimulationSource } from '@mintplayer/mercator-snap';
import { newDrawingTemplate } from '../../import/new-drawing-template';
import type { PcbComponentFacts, PcbPartExport } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';

// A design's components as the library sees them (docs/mercator_pcb_PRD.md §5.5 C9, D5): which library component each copy is of and
// when that was changed then, whether the design changed it, and its blocks written out as the part drawings they were made from.

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const documentOf = (host: StylesHost): CadDocument => host.view.builder.entities([]).document;

/** The design's components, and the names its blocks have (an update's blocks take free ones). */
export function pcbComponents(host: StylesHost): { components: PcbComponentFacts[]; blocks: string[] } {
  const document = documentOf(host);
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return { components: [], blocks: [] };
  return {
    components: design.components.map((component) => ({
      id: component.id,
      libraryId: component.libraryId,
      libraryModified: component.libraryModified,
      name: component.name,
      changedLocally: component.changedLocally,
      blocks: [...component.gates.map((gate) => gate.symbolBlock), ...component.footprints.map((choice) => choice.block)],
    })),
    blocks: document.blockRecords.entries().map((block) => block.name),
  };
}

/** The design's block handles of its components' symbols and footprints, for "changed locally". */
export function componentBlocks(document: CadDocument): Map<string, number[]> {
  const design = document.header.pcb;
  const owners = new Map<string, number[]>();
  if (design === null) return owners;
  for (const component of design.components) {
    for (const name of [...component.gates.map((gate) => gate.symbolBlock), ...component.footprints.map((choice) => choice.block)]) {
      const block = document.blockRecords.get(name);
      if (block === null) continue;
      const key = hex(block.handle);
      owners.set(key, [...(owners.get(key) ?? []), component.id]);
    }
  }
  return owners;
}

/** The simulation model that a component's copy was given, for "Save to library"; null for what Mercator proposes itself. */
export function exportSimulation(host: StylesHost, libraryId: string): SimulationSource | null {
  const design = documentOf(host).header.pcb;
  const simulation = design === null ? undefined : componentOf(design, libraryId)?.simulation;
  return design === null || !simulation?.chosen ? null : sourceOf(design, simulation);
}

/**
 * "Save to library": each of a component's blocks as the part drawing it was made from, a symbol's gate by gate, then its packages'
 * footprints, in the order the library component lists them (a block two gates share once). A DESIGNATOR or VALUE definition is its
 * placeholder text again; layers, line types and text styles are the template's of the same name.
 */
export async function exportComponent(host: StylesHost, libraryId: string): Promise<PcbPartExport[]> {
  const { view } = host;
  const document = documentOf(host);
  const design = document.header.pcb;
  const component = design === null ? undefined : componentOf(design, libraryId);
  if (component === undefined) return [];
  const wanted = [
    ...component.gates.map((gate, index) => ({ block: gate.symbolBlock, kind: 'PcbSymbol' as const, gate: gate.name, index })),
    ...component.footprints.map((choice, index) => ({ block: choice.block, kind: 'PcbFootprint' as const, gate: '', index })),
  ];
  const parts: PcbPartExport[] = [];
  const done = new Set<string>();
  for (const want of wanted) {
    const block = document.blockRecords.get(want.block);
    if (block === null || done.has(want.block)) continue;
    done.add(want.block);
    const target = partTemplate(await newDrawingTemplate(), want.kind === 'PcbSymbol' ? 'Symbol' : 'Footprint');
    const model = target.modelSpace();
    if (model === null) continue;
    let seed = target.header.handleSeed;
    for (const { records } of view.builder.blockEntities(hex(block.handle))) {
      const source = view.builder.detached(records)[0];
      // A block inserted in the part would name a block the part drawing does not have: a part drawing holds none (L6).
      if (!(source instanceof Entity) || source instanceof Insert) continue;
      const entity = attributeToPlaceholder(source) ?? source;
      entity.handle = seed++;
      entity.owner = model;
      entity.layer = target.layers.get(source.layer?.name ?? '0') ?? target.layers.get('0');
      entity.lineType = source.lineType === null ? null : target.lineTypes.get(source.lineType.name);
      if (entity instanceof TextEntity) entity.style = target.textStyles.get(entity.style?.name ?? 'Standard') ?? target.textStyles.get('Standard');
      model.entities.push(entity);
    }
    target.header.handleSeed = seed;
    parts.push({ block: want.block, kind: want.kind, gate: want.gate, index: want.index, dxf: writeDocumentDxf(target).data });
  }
  return parts;
}
