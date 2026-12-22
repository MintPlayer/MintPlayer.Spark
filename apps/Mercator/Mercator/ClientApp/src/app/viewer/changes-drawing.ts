import type { ViewRequest } from './view.protocol';

/**
 * Whether a request changes the drawing: a command the worker runs among its edits and answers with `edited` (view.worker.ts), so the page
 * reads "unsaved" from the moment it goes (DrawingEditSession.changing). Not a read, a copy, the outlines of a paste that follow the cursor,
 * nor the frame of an animation the timeline shows: those change nothing, and would make "saved" flicker. A command that is refused all the
 * same leaves nothing to save, and the save asked a little later says so.
 */
export function changesDrawing(request: ViewRequest): boolean {
  switch (request.type) {
    case 'draw':
    case 'undo':
    case 'redo':
    case 'modify':
    case 'organise':
    case 'linkMode':
    case 'addLayer':
    case 'pasteShapes':
    case 'pasteSpecial':
    case 'duplicateShapes':
    case 'ucs':
    case 'importInto':
    case 'importPoints':
    case 'switchJob':
    case 'drawCodes':
    case 'changeCodes':
    case 'layerMode':
    case 'plane':
    case 'viewEdit':
      return true;
    case 'animation':
      return request.op.kind === 'clip' || request.op.kind === 'keys';
    default:
      return false;
  }
}
