import { headerCommand, type RecordObject } from '@mintplayer/mercator-cad';
import type { StylesHost } from './styles-host';

// The drawing's own unit (line tools PRD D23): `$INSUNITS`, set in the coordinate strip. It is an edit of the drawing,
// not a setting (D25): it needs the lease, is undoable and saved, and it changes only the header, never the geometry.

/** The drawing's `$INSUNITS` as the stored header holds it; 0 (Unitless) when it holds none. */
export function insUnitsOfHeader(header: RecordObject | undefined): number {
  const value = header?.['insUnits'];
  return typeof value === 'number' ? value : 0;
}

/** Sets the header's `insUnits`: one command, undone as one. A value the drawing already has changes nothing. */
export async function drawingUnitChange(host: StylesHost, request: { name: string; insUnits: number }): Promise<void> {
  const started = performance.now();
  const view = host.view;
  const { name, insUnits } = request;
  if (!Number.isInteger(insUnits) || insUnits < 0 || insUnits === view.styles.insUnits) {
    await host.applyEdit([], [], started);
    return;
  }
  const header = view.contentHead.document['header'] as RecordObject | undefined;
  const command = host.recorded(headerCommand(name, header, { insUnits }, []));
  await host.applyEdit(command.operations, [], started);
}
