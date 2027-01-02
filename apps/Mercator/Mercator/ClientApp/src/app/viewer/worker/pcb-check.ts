import type { CadDocument, PcbDesign } from '@mintplayer/mercator-cad';
import { erc, ErcGate, ErcPart, ErcSeverity, netlist, Schematic, type Circuit } from '@mintplayer/mercator-pcb';
import { isPcbDesign, offGridJoints, sheetsOf } from '@mintplayer/mercator-snap';
import type { PcbMarker } from '../annotate/annotation.protocol';
import { boardRef, inImplementation } from '../pcb/board-refs';
import type { StylesHost } from '../styles/styles-host';
import { circuitOf, designPlan, designSchematic, offFootprint, type DesignPlan, type DesignSheets } from './pcb-board';
import { openSymbols } from './pcb-board-symbols';
import { connectionMarkers } from './pcb-connection-state';
import { addSheet, connectionPoints, newSheetIndex, sheetItems } from './pcb-sheet';

// The electrical rules check of a design (docs/mercator_pcb_PRD.md §5.5 C7, D13): every sheet read as the netlist reads it, the
// netlist, and the rules (`erc`), each marker with its sheet, the shapes it is about and whether the user excluded it.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * A marker's key, for its exclusion: what it is and where, which stays the same while the sheet does. Its place is rounded to a
 * thousandth of a millimetre.
 */
export const markerKey = (code: string, sheet: string, x: number, y: number, args: readonly string[]): string =>
  [code, sheet, Math.round(x * 1000), Math.round(y * 1000), ...args].join('|');

/**
 * C9's red ends (C5): the wire ends on one sheet that touch nothing, for the overlay, which draws them red until they join something.
 * The sheet's own netlist says which; none when the drawing is no design or `owner` is no sheet of it. With them the connection points
 * that are off the grid, which WIRE and the labels join where they are (followups PRD D32).
 */
export async function pcbDangling(host: StylesHost, owner: string): Promise<{ ends: [number, number][]; offGrid: [number, number][] }> {
  const document: CadDocument = host.view.builder.entities([]).document;
  const none = { ends: [], offGrid: [] };
  if (!isPcbDesign(document)) return none;
  if (!sheetsOf(document).some((layout) => layout.associatedBlock !== null && hex(layout.associatedBlock.handle) === owner)) return none;
  const schematic = new Schematic();
  const items = await sheetItems(host, owner);
  addSheet(schematic, 1, [...items].map(([handle, { entity }]) => [handle, entity] as const), newSheetIndex());
  return {
    ends: netlist(schematic).dangling.map((end): [number, number] => [end.x, end.y]),
    offGrid: offGridJoints([...items.values()].flatMap(({ entity }) => connectionPoints(entity))).map(([x, y]): [number, number] => [x, y]),
  };
}

/** The design's markers, errors first; none when the drawing is no design. */
export async function pcbCheck(host: StylesHost): Promise<PcbMarker[]> {
  const { view } = host;
  const document: CadDocument = view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return [];
  const read = await designSchematic(host, document);
  const { schematic, index, sheets, parts: placed, gates: placedGates, anchors } = read;
  const parts = [...placed.values()].map((part) => {
    // §5.9 A5: each gate of the part's component, whether one of its symbols is placed, and whether its pins reach pads on the part's
    // footprint (a gate that is all power pins of a shared supply may have none).
    const component = design.components.find((candidate) => candidate.id === part.component);
    const footprint = component?.footprints.find((choice) => choice.block === part.footprint) ?? component?.footprints[0];
    const gates = (component?.gates ?? []).map((gate) =>
      Object.assign(new ErcGate(), {
        name: gate.name,
        placed: placedGates.get(part.id)?.has(gate.name) ?? false,
        hasPads: footprint?.pinPads.some((map) => map.gate === gate.name && map.pads.length > 0) ?? false,
      }),
    );
    return Object.assign(new ErcPart(), { part: part.id, designator: part.designator, hasFootprint: part.footprint !== '', gates });
  });
  const circuit = circuitOf(read, design);
  const markers = erc(schematic, netlist(schematic), parts).filter((marker) => marker.code !== 'multipleNames' || !namedPerSide(circuit, marker.items));
  const excluded = new Map(design.exclusions.map((exclusion) => [exclusion.key, exclusion.reason]));
  const own = markers.map((marker): PcbMarker => {
    const layout = marker.sheet >= 1 ? sheets[marker.sheet - 1] : undefined;
    const sheet = layout?.name ?? '';
    const args = [...marker.args];
    // The key keeps ERC's own place, so an exclusion made before still holds.
    const key = markerKey(marker.code, sheet, marker.x, marker.y, args);
    // A part with no pin is on no sheet for ERC: its marker is shown where the part's first gate is (followups PRD D19, #881).
    const anchor = layout === undefined ? marker.items.map((id) => anchors.get(id)).find((found) => found !== undefined) : undefined;
    return {
      code: marker.code,
      severity: marker.severity === ErcSeverity.Error ? 'error' : 'warning',
      board: null,
      sheet: anchor === undefined ? sheet : (sheets.find((candidate) => hex(candidate.associatedBlock!.handle) === anchor.owner)?.name ?? ''),
      owner: layout !== undefined ? hex(layout.associatedBlock!.handle) : (anchor?.owner ?? null),
      x: anchor?.x ?? marker.x,
      y: anchor?.y ?? marker.y,
      args,
      handles: [...new Set(marker.items.map((id) => index.handles.get(id)).filter((handle): handle is string => handle !== undefined))],
      key,
      excluded: excluded.get(key) ?? null,
    };
  });
  const all = await designPlan(host, document, design);
  const connections = connectionMarkers(document, design, all, (code, place, args) => markerKey(code, place, 0, 0, args));
  const divided = [...padMarkers(document, design, read), ...symbolMarkers(read, circuit), ...boardMarkers(design, read, all), ...connections];
  return [...divided.map((marker) => ({ ...marker, excluded: excluded.get(marker.key) ?? null })), ...own];
}

/** Whether a net with more than one name has one on each side of a board connection symbol, which is what a symbol is for (multi-board PRD D49). */
function namedPerSide(circuit: Circuit, labels: readonly number[]): boolean {
  const pieces = circuit.pieces.filter(({ net }) => net.labels.some((label) => labels.includes(label)));
  return pieces.length > 1 && pieces.every(({ net }) => net.topNames.length <= 1);
}

type Found = Omit<PcbMarker, 'excluded'>;

/** The wired pins without a pad on their part's footprint, each at its pin: once for a footprint, however many implementations have it. */
function padMarkers(document: CadDocument, design: PcbDesign, read: DesignSheets): Found[] {
  const { schematic, index, sheets } = read;
  const found = new Map<string, Found>();
  for (const implementation of design.implementations.length > 0 ? design.implementations : [null]) {
    for (const { part, gate, number, designator, footprint } of offFootprint(document, design, read, implementation)) {
      const pin = schematic.pins.find((one) => one.part === part && one.gate === gate && one.number === number);
      const layout = pin === undefined ? undefined : sheets[pin.sheet - 1];
      if (pin === undefined || layout === undefined) continue;
      const args = [designator, number, footprint];
      const key = markerKey('pinNoPad', layout.name, pin.x, pin.y, args);
      const handle = index.handles.get(pin.id);
      found.set(key, {
        code: 'pinNoPad',
        severity: 'error',
        board: null,
        sheet: layout.name,
        owner: hex(layout.associatedBlock!.handle),
        x: pin.x,
        y: pin.y,
        args,
        handles: handle === undefined ? [] : [handle],
        key,
      });
    }
  }
  return [...found.values()];
}

/** The symbols that don't part the circuit (D44): what still joins their sides, one marker for each net, or the part that stands on both. */
function symbolMarkers({ index, sheets, parts, schematic }: DesignSheets, circuit: Circuit): Found[] {
  const designatorOf = (part: number): string => parts.get(part)?.designator ?? '';
  return openSymbols(circuit, index).flatMap(({ handle, state }) => {
    const [first] = index.symbols.get(handle)!;
    const wire = schematic.wires.find(({ id }) => id === first)!;
    const layout = sheets[wire.sheet - 1];
    const [x, y] = [(wire.x0 + wire.x1) / 2, (wire.y0 + wire.y1) / 2];
    const marker = (code: string, args: string[]): Found => ({
      code,
      severity: 'error',
      board: null,
      sheet: layout.name,
      owner: hex(layout.associatedBlock!.handle),
      x,
      y,
      args,
      handles: [handle],
      key: markerKey(code, layout.name, x, y, args),
    });
    if (state.samePart !== null) return [marker('boardSymbolSamePart', [designatorOf(state.samePart)])];
    return state.joins.map(({ name, from, to }) => marker('boardSymbolOpen', [name, designatorOf(from), designatorOf(to)]));
  });
}

/** What an implementation with several boards still misses (D16, D42): a part with no board, and a signal between two boards with no symbol in it. */
function boardMarkers(design: PcbDesign, { sheets, parts }: DesignSheets, { implementations, circuit, anchors }: DesignPlan): Found[] {
  return implementations.flatMap(({ implementation, places }) => {
    if (implementation.boards.length < 2) return [];
    const own = inImplementation(design, implementation.id);
    const marker = (code: string, severity: PcbMarker['severity'], part: number, args: string[]): Found => {
      const anchor = anchors.get(part);
      const sheet = sheets.find((layout) => anchor !== undefined && hex(layout.associatedBlock!.handle) === anchor.owner)?.name ?? '';
      // In the key the implementation's own id: the same part may miss its board in another one too.
      const last = args.length - 1;
      return {
        code,
        severity,
        board: null,
        sheet,
        owner: anchor?.owner ?? null,
        x: anchor?.x ?? 0,
        y: anchor?.y ?? 0,
        args: args.map((arg, at) => (at === last ? `${arg}${own}` : arg)),
        handles: [],
        key: markerKey(code, `${implementation.id}`, 0, 0, args),
      };
    };
    const without = [...parts.values()].filter(({ id, footprint }) => footprint !== '' && places.of(id) === null).map(({ id, designator }) => marker('partNoBoard', 'warning', id, [designator]));
    const across = circuit.pieces.flatMap((piece) => {
      const at = piece.supply ? [] : piece.parts.flatMap((part) => ((board) => (board === null || board < 0 ? [] : [{ part, board }]))(places.of(part)));
      const other = at.find(({ board }) => board !== at[0].board);
      if (other === undefined) return [];
      return [marker('netAcrossBoards', 'error', at[0].part, [piece.name, parts.get(at[0].part)?.designator ?? '', boardRef(at[0].board), parts.get(other.part)?.designator ?? '', boardRef(other.board)])];
    });
    return [...across, ...without];
  });
}
