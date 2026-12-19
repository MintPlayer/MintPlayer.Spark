import { type CadDocument } from '@mintplayer/mercator-cad';
import { erc, ErcGate, ErcPart, ErcSeverity, netlist, Schematic } from '@mintplayer/mercator-pcb';
import { isPcbDesign, sheetsOf } from '@mintplayer/mercator-snap';
import type { PcbMarker } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { designSchematic } from './pcb-board';
import { addSheet, sheetItems } from './pcb-sheet';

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
 * The sheet's own netlist says which; none when the drawing is no design or `owner` is no sheet of it.
 */
export async function pcbDangling(host: StylesHost, owner: string): Promise<[number, number][]> {
  const document: CadDocument = host.view.builder.entities([]).document;
  if (!isPcbDesign(document)) return [];
  if (!sheetsOf(document).some((layout) => layout.associatedBlock !== null && hex(layout.associatedBlock.handle) === owner)) return [];
  const schematic = new Schematic();
  const items = await sheetItems(host, owner);
  addSheet(schematic, 1, [...items].map(([handle, { entity }]) => [handle, entity] as const), { handles: new Map() });
  return netlist(schematic).dangling.map((end): [number, number] => [end.x, end.y]);
}

/** The design's markers, errors first; none when the drawing is no design. */
export async function pcbCheck(host: StylesHost): Promise<PcbMarker[]> {
  const { view } = host;
  const document: CadDocument = view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return [];
  const { schematic, index, sheets, parts: placed, gates: placedGates, anchors } = await designSchematic(host, document);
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
  const markers = erc(schematic, netlist(schematic), parts);
  const excluded = new Map(design.exclusions.map((exclusion) => [exclusion.key, exclusion.reason]));
  return markers.map((marker): PcbMarker => {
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
}
