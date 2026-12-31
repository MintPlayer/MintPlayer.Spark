import { dockOpenPanes, openDockPane, type DockLayoutNode, type DockLayoutSnapshot } from '@mintplayer/ng-bootstrap/dock';
import { INSTRUMENT_PREFIX, isInstrumentPane, isRecord, withToolPane, type ToolDock } from './tool-windows';

/*
 * The instruments' windows (docs/mercator_simulation_PRD.md D36). Where the tool windows stand is one arrangement for every drawing; which
 * instruments are open is the drawing's own, as its sketches are, because an instrument is known by its handle there.
 */

export const instrumentPane = (handle: string): string => INSTRUMENT_PREFIX + handle;
export const instrumentOf = (pane: string): string => pane.slice(INSTRUMENT_PREFIX.length);

/** An open instrument, and where it floats; without bounds it stands among the other windows. */
export interface KeptInstrument {
  readonly pane: string;
  readonly bounds: { readonly left: number; readonly top: number; readonly width: number; readonly height: number } | null;
}

/** So many drawings are remembered, and so many instruments of each. */
const MOST_DRAWINGS = 50;
const MOST_INSTRUMENTS = 40;

const panesIn = (node: DockLayoutNode | null): readonly string[] => (node === null ? [] : node.kind === 'stack' ? node.panes : node.children.flatMap(panesIn));

/** The instruments a layout shows. */
export function openInstruments(layout: DockLayoutSnapshot): readonly KeptInstrument[] {
  return dockOpenPanes(layout)
    .filter(isInstrumentPane)
    .map((pane) => {
      const bounds = layout.floating.find(({ root }) => panesIn(root).includes(pane))?.bounds;
      return { pane, bounds: bounds?.width === undefined || bounds.height === undefined ? null : { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height } };
    });
}

/** The layout with these instruments open, those that the drawing still has. */
export function withInstruments(layout: DockLayoutSnapshot, kept: readonly KeptInstrument[], dock: ToolDock): DockLayoutSnapshot {
  return kept.reduce((arranged, { pane, bounds }) => {
    if (!(pane in dock.options) || dockOpenPanes(arranged).includes(pane)) return arranged;
    // One that floated on a larger screen, or beside the drawing on a phone, takes a new place.
    if (bounds === null || bounds.left + bounds.width > dock.width || bounds.top + bounds.height > dock.height) return withToolPane(arranged, pane, dock);
    return openDockPane(arranged, pane, dock.options, { kind: 'floating', bounds });
  }, layout);
}

export function keptInstruments(stored: unknown, drawing: string): readonly KeptInstrument[] {
  const kept = isRecord(stored) && Object.hasOwn(stored, drawing) ? stored[drawing] : null;
  if (!Array.isArray(kept)) return [];
  return kept.slice(0, MOST_INSTRUMENTS).flatMap((one: unknown): KeptInstrument[] => {
    if (!isRecord(one) || typeof one['pane'] !== 'string' || !isInstrumentPane(one['pane'])) return [];
    const bounds = isRecord(one['bounds']) ? one['bounds'] : {};
    const [left, top, width, height] = [bounds['left'], bounds['top'], bounds['width'], bounds['height']];
    const sound = [left, top, width, height].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
    return [{ pane: one['pane'], bounds: sound ? ({ left, top, width, height } as KeptInstrument['bounds']) : null }];
  });
}

/** What the browser keeps, with this drawing's instruments: the drawings used last, each once. One without any takes no room. */
export function keepInstruments(stored: unknown, drawing: string, open: readonly KeptInstrument[]): Record<string, unknown> {
  const others = Object.entries(isRecord(stored) ? stored : {}).filter(([key]) => key !== drawing);
  const kept: [string, unknown][] = open.length === 0 ? others : [...others, [drawing, open.slice(0, MOST_INSTRUMENTS)]];
  return Object.fromEntries(kept.slice(-MOST_DRAWINGS));
}
