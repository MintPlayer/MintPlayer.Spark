import { INSTRUMENT_SETTINGS, instrumentSetting, instrumentShape, instrumentTerminals, PcbModelKind, type CadDocument, type PcbDesign, type PcbInstrument, type PcbSimulation } from '@mintplayer/mercator-cad';
import { netlist } from '@mintplayer/mercator-pcb';
import { DrawContext, entityBounds } from '@mintplayer/mercator-render';
import { partValue, simulationOf, simulationPlan } from '@mintplayer/mercator-snap';
import { flowOf, readChart } from '../simulation/flow/flow-chart';
import type { Operated, SheetBox, SimulatedExit, SimulatedInstrument, SimulatedPart, SimulationInput } from '../simulation/simulation-input';
import type { StylesHost } from '../styles/styles-host';
import { designSchematic, onBoard, placedParts } from './pcb-board';
import { leftOff, variantPart } from './pcb-variant';

// The design as a circuit to simulate (docs/mercator_simulation_PRD.md §8.3): the plan for the engine, and where its nets, pins, parts and instruments
// are on the sheets.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

function operatedBy(simulation: PcbSimulation): Operated | null {
  if (simulation.kind === PcbModelKind.Switch) return simulation.pins.some(({ node }) => node === 'com' || node === 'c') ? 'change' : 'switch';
  return simulation.kind === PcbModelKind.Part && simulation.part === 'generic potentiometer' ? 'slider' : null;
}

function instrumentBox(instrument: PcbInstrument): SheetBox {
  const { lines, circles, at } = instrumentShape(instrument);
  const points = [...lines.flatMap(([ax, ay, bx, by]) => [at(ax, ay), at(bx, by)]), ...circles.flatMap(([x, y, r]) => [at(x - r, y - r), at(x + r, y + r)])];
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export async function simulationInput(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<SimulationInput> {
  const { schematic, index, sheets, parts } = await designSchematic(host, document, new Map(), true);
  const nets = netlist(schematic).nets;
  const placed = [...index.instruments];
  const blocks = document.blockRecords;
  const { plan, grounds, unwired, lost, supplies } = simulationPlan(design, {
    schematic,
    nets,
    parts,
    blocks,
    instruments: placed.map(([, instrument]) => instrument),
    fitted: (part) => ({ fitted: !leftOff(design, part), parameters: variantPart(design, part).parameters }),
  });

  // D34: what the design keeps as a text is a flowchart for the engine.
  for (const part of plan.parts) {
    const chart = readChart(part.setting('flow') ?? '');
    if (part.model === 'pins' && chart.blocks.length > 1) part.flow = flowOf(chart);
  }

  const owners = sheets.map((sheet) => hex(sheet.associatedBlock!.handle));
  const ownerOf = (sheet: number): string => owners[sheet - 1] ?? '';
  const netsOf = (pick: (net: (typeof nets)[number]) => readonly number[]): ReadonlyMap<number, number> => new Map(nets.flatMap((net, at) => pick(net).map((id) => [id, at] as const)));
  const [ofWire, ofPin, ofLabel, ofSheetPin] = [netsOf((net) => net.wires), netsOf((net) => net.pins), netsOf((net) => net.labels), netsOf((net) => net.sheetPins)];

  const exits: SimulatedExit[] = [
    ...schematic.labels.map(({ id, sheet, x, y }) => ({ owner: ownerOf(sheet), net: ofLabel.get(id) ?? -1, x, y })),
    ...schematic.symbols.flatMap(({ sheet, pins }) => pins.map(({ id, x, y }) => ({ owner: ownerOf(sheet), net: ofSheetPin.get(id) ?? -1, x, y }))),
  ].filter(({ net }) => net >= 0);

  const context = new DrawContext(document);
  const places = new Map<number, SimulatedPart['places'][number][]>();
  for (const { records, entity } of await placedParts(host)) {
    const part = entity.pcb?.part;
    if (!part || entity.owner === null || onBoard(document, entity)) continue;
    const box = entityBounds(entity, context);
    const own = places.get(part.id) ?? [];
    if (box !== null) own.push({ handle: records[0][0], owner: hex(entity.owner.handle), box: [box[0], box[1], box[2], box[3]] });
    places.set(part.id, own);
  }
  const components = new Map(design.components.map((component) => [component.id, component]));

  return {
    plan,
    grounds,
    unwired,
    lost,
    supplies,
    nets: nets.map(({ name, ground }) => ({ name, ground })),
    wires: schematic.wires.map(({ id, sheet, x0, y0, x1, y1 }) => ({ owner: ownerOf(sheet), net: ofWire.get(id) ?? -1, ends: [x0, y0, x1, y1] as const })),
    exits,
    pins: schematic.pins.map(({ id, sheet, part, number, name, x, y }) => ({ id, part, number, name, net: ofPin.get(id) ?? -1, owner: ownerOf(sheet), x, y })),
    parts: [...parts.values()].flatMap((part) => {
      const component = components.get(part.component);
      if (component === undefined || leftOff(design, part)) return [];
      const simulation = simulationOf(part, component, blocks);
      return [
        {
          id: part.id,
          designator: part.designator,
          value: partValue(variantPart(design, part).parameters, component),
          component: component.name,
          kind: simulation.kind,
          model: simulation.part,
          settings: Object.fromEntries(simulation.settings.map(({ name, value }) => [name, value])),
          operated: operatedBy(simulation),
          places: places.get(part.id) ?? [],
        },
      ];
    }),
    instruments: placed.map(([handle, { entity }], at): SimulatedInstrument => ({
      handle,
      owner: entity.owner === null ? '' : hex(entity.owner.handle),
      designator: entity.designator,
      kind: entity.kind,
      settings: Object.fromEntries(Object.keys(INSTRUMENT_SETTINGS[entity.kind] ?? {}).map((name) => [name, instrumentSetting(entity, name)])),
      box: instrumentBox(entity),
      terminals: instrumentTerminals(entity).map(({ name, at: [x, y] }, i) => ({ name, net: plan.instruments[at].nets[i] ?? -1, x, y })),
    })),
  };
}
