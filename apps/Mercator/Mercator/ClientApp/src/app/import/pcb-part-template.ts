import type { CadDocument } from '@mintplayer/mercator-cad';
import type { StatedDesign } from '../viewer/annotate/annotation.protocol';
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

/**
 * What "New PCB design" starts from (§5.5 C2): the new-drawing template in mm with the design's `PcbDesign` and the layers of the schematic
 * and a 2-layer board (D9), and its first sheet, "Sheet 1" in the user's language: A4 landscape with a frame and a title block. The board
 * is model space (S2). `text` translates the sheet's name and the title block's labels.
 */
export async function pcbDesignTemplate(text: (key: string) => string): Promise<Blob> {
  const [{ writeDocumentDxf }, { newDrawingTemplate }, build] = await Promise.all([import('@mintplayer/mercator-cad'), import('./new-drawing-template'), newDesignOf(text, 1)]);
  return new Blob([writeDocumentDxf(build(await newDrawingTemplate())).data as BlobPart]);
}

/** The same with several boards (docs/mercator_multi_board_PRD.md D29), which "New board" would have made: made into a design by what this answers. */
export async function newDesignOf(text: (key: string) => string, boards: number): Promise<(template: CadDocument) => CadDocument> {
  const [{ designTemplate }, { addBoard, firstSchematicSheet }] = await Promise.all([import('@mintplayer/mercator-pcb'), import('@mintplayer/mercator-snap')]);
  return (template) => {
    const document = designTemplate(template);
    firstSchematicSheet(document, text('app.pcbFirstSheet'), undefined, text);
    const design = document.header.pcb!;
    const [first] = design.boards;
    for (let n = 2; n <= boards; n++) {
      const board = addBoard(document, design, design.implementations[0], { name: text('app.pcbBoardNumber').replace('{n}', String(n)), copperLayers: first.copperLayers, like: first.id });
      if (board === null) throw new Error('The drawing can hold no more boards.');
    }
    return document;
  };
}

/** What the editor would state of such a design (`viewer/worker/stated-content.ts`): its boards, with nothing on them. */
export function stateOfNewDesign(document: CadDocument): StatedDesign {
  const { boards, implementations } = document.header.pcb!;
  return {
    boards: implementations.flatMap(({ id: implementation, name: implementationName, boards: own }) =>
      boards
        .filter(({ id }) => own.includes(id))
        .map(({ id, name }) => ({ id, name, implementation, implementationName, width: 0, height: 0, parts: 0, unplaced: 0, frozen: false, waiting: 0 })),
    ),
    connections: [],
  };
}
