import { Insert, PcbParameter, type CadDocument, type Entity, type PcbComponent, type PcbDesign, type PcbPart } from '@mintplayer/mercator-cad';
import { symbolPreview } from '@mintplayer/mercator-pcb';
import {
  componentPins,
  dropUnusedModels,
  modelChoices,
  modelFacts,
  partValue,
  proposedSimulation,
  readModelText,
  simulationOf,
  sourceOf,
  storedSimulation,
  type ModelTextFacts,
  type PcbPartSettingsOp,
  type PcbSimulationOp,
} from '@mintplayer/mercator-snap';
import type { PcbPartModel, PcbSimulationFacts } from '../annotate/annotation.protocol';
import type { PlacedCopy } from '../styles/placed-copies';
import type { StylesHost } from '../styles/styles-host';
import { onBoard, placedParts } from './pcb-board';
import { packSymbol } from './pcb-kicad';

// A part's simulation model in a design (docs/mercator_simulation_PRD.md D16, D20, D35): what the window and Properties show, and the change. Only a
// part's symbols keep a model of its own; its footprint has none, as the board is not simulated.

const componentOfPart = (design: PcbDesign, part: PcbPart | null | undefined): PcbComponent | undefined => (part ? design.components.find(({ id }) => id === part.component) : undefined);

/** What Properties says of the selected parts' model: they are symbols of one component. Null for anything else. */
export function partModel(document: CadDocument, design: PcbDesign, entities: readonly Entity[]): PcbPartModel | null {
  const parts = new Map(entities.flatMap((entity) => (entity instanceof Insert && entity.pcb?.part && !onBoard(document, entity) ? [[entity.pcb.part.id, entity.pcb.part] as const] : [])));
  const [first] = parts.values();
  const component = componentOfPart(design, first);
  if (component === undefined || component.gates.length === 0 || [...parts.values()].some((part) => part.component !== component.id)) return null;
  const blocks = document.blockRecords;
  const facts = [...parts.values()].map((part) => modelFacts(design, simulationOf(part, component, blocks), partValue(part.parameters, component), componentPins(component, blocks)));
  // Parts with models of their own differ: then there is nothing to say of them all.
  return facts.every((one) => JSON.stringify(one) === JSON.stringify(facts[0])) ? facts[0] : null;
}

/** What the window for the model of the selected parts shows; null when none is selected, or they are not all of one component. */
export async function simulationFacts(host: StylesHost, document: CadDocument, design: PcbDesign, handles: readonly string[]): Promise<PcbSimulationFacts | null> {
  const placed = await placedParts(host);
  const picked = new Set(handles);
  const ids = new Set(placed.flatMap(({ records, entity }) => (picked.has(records[0][0]) ? (entity.pcb?.part?.id ?? []) : [])));
  const onSheets = new Map(placed.flatMap(({ entity }) => (entity.pcb?.part && !onBoard(document, entity) ? [[entity.pcb.part.id, entity.pcb.part] as const] : [])));
  const parts = [...ids].flatMap((id) => onSheets.get(id) ?? []);
  const component = componentOfPart(design, parts[0]);
  if (component === undefined || component.gates.length === 0 || parts.some((part) => part.component !== component.id)) return null;
  const blocks = document.blockRecords;
  const pins = componentPins(component, blocks);
  const value = partValue(parts[0].parameters, component);
  const current = simulationOf(parts[0], component, blocks);
  const proposed = proposedSimulation(component, blocks);
  return {
    of: parts.map(({ id, designator }) => ({ part: id, designator })),
    component: component.id,
    alike: [...onSheets.values()].filter((part) => part.component === component.id).length,
    own: parts.some(({ simulation }) => simulation !== null),
    value,
    chosen: current.chosen,
    current: sourceOf(design, current),
    proposed: { pins: sourceOf(design, proposed).pins, facts: modelFacts(design, proposed, value, pins) },
    pins,
    symbols: component.gates.flatMap(({ name, symbolBlock }) => {
      const block = blocks.get(symbolBlock);
      return block === null ? [] : [{ gate: name, preview: symbolPreview(packSymbol(block, symbolBlock)) }];
    }),
    choices: modelChoices(component, blocks),
  };
}

/** What a text has for a component of the design; null when the design has the component no more. */
export function simulationText(document: CadDocument, design: PcbDesign, ask: { readonly component: number; readonly text: string; readonly entry: string }): ModelTextFacts | null {
  const component = design.components.find(({ id }) => id === ask.component);
  return component === undefined ? null : readModelText(component, document.blockRecords, ask.text, ask.entry);
}

/**
 * Settings for one placed part alone: its model becomes its own, whatever it was before. The answer is the placed gates that changed; null when the
 * design has the part no more.
 */
export async function changePartSettings(host: StylesHost, document: CadDocument, design: PcbDesign, op: PcbPartSettingsOp): Promise<PlacedCopy[] | null> {
  const copies = (await placedParts(host)).filter(({ entity }) => entity.pcb?.part?.id === op.part && !onBoard(document, entity));
  const component = componentOfPart(design, copies[0]?.entity.pcb?.part);
  if (component === undefined) return null;
  const changed = new Map(op.settings.map(({ name, value }) => [name, value.trim()]));
  const before = simulationOf(copies[0].entity.pcb!.part!, component, document.blockRecords);
  if ([...changed].every(([name, value]) => (before.settings.find((setting) => setting.name === name)?.value ?? '') === value)) return [];
  for (const { entity } of copies) {
    const own = storedSimulation(design, sourceOf(design, before));
    own.chosen = before.chosen;
    own.settings = [
      ...own.settings.filter(({ name }) => !changed.has(name)),
      ...[...changed].filter(([, value]) => value !== '').map(([name, value]) => Object.assign(new PcbParameter(), { name, value })),
    ];
    entity.pcb!.part!.simulation = own;
  }
  return copies;
}

/** The model that was chosen, on the component or on these parts alone. The design changes in place; the answer is the placed parts that did. */
export async function changeSimulation(host: StylesHost, document: CadDocument, design: PcbDesign, op: PcbSimulationOp): Promise<PlacedCopy[] | null> {
  const placed = await placedParts(host);
  const wanted = new Set(op.parts);
  const component = componentOfPart(design, placed.find(({ entity }) => wanted.has(entity.pcb?.part?.id ?? 0))?.entity.pcb?.part);
  if (component === undefined) return null;
  const blocks = document.blockRecords;
  const changed: PlacedCopy[] = [];
  if (op.all) {
    component.simulation = op.model === null ? proposedSimulation(component, blocks) : storedSimulation(design, op.model);
    // "Save to library" offers it.
    if (component.libraryId !== '') component.changedLocally = true;
  }
  for (const copy of placed) {
    const part = copy.entity.pcb?.part;
    if (!part || part.component !== component.id || onBoard(document, copy.entity)) continue;
    if (op.all) {
      if (part.simulation === null) continue;
      part.simulation = null;
    } else if (wanted.has(part.id)) {
      // Without a choice for its component, the proposal is what a part without a model of its own has.
      if (op.model !== null) part.simulation = storedSimulation(design, op.model);
      else part.simulation = component.simulation?.chosen === true ? proposedSimulation(component, blocks) : null;
    } else continue;
    changed.push(copy);
  }
  dropUnusedModels(
    design,
    placed.flatMap(({ entity }) => entity.pcb?.part ?? []),
  );
  return changed;
}
