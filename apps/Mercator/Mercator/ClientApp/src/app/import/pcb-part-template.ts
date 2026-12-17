import type { DrawingKind } from '../viewer/style-protocol';

/** Whether a drawing kind is a library part (a symbol or a footprint), which starts from a template of its own. */
export const isPartKind = (kind: DrawingKind): kind is 'PcbSymbol' | 'PcbFootprint' => kind === 'PcbSymbol' || kind === 'PcbFootprint';

/**
 * What "New schematic symbol" and "New footprint" start from (docs/mercator_pcb_PRD.md §5.4 L6, S12): the new-drawing template, which has
 * no survey styles, blocks or layouts of its own (those come with an item, a sheet or an import), in mm, with the PCB design of the
 * kind (`kind`, and a part that is the user's own) and the layers of the kind by role. Imported as any DXF, as the survey's template is.
 * Loaded on the first part: the PCB library is not in the app's first bundle.
 */
export async function pcbPartTemplate(kind: 'PcbSymbol' | 'PcbFootprint'): Promise<Blob> {
  const [{ writeDocumentDxf }, { partTemplate }, { newDrawingTemplate }] = await Promise.all([
    import('@mintplayer/mercator-cad'),
    import('@mintplayer/mercator-pcb'),
    import('./new-drawing-template'),
  ]);
  const document = partTemplate(await newDrawingTemplate(), kind === 'PcbSymbol' ? 'Symbol' : 'Footprint');
  return new Blob([writeDocumentDxf(document).data as BlobPart]);
}
