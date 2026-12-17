import { Insert, PcbLayerRole, type BlockRecord, type CadDocument, type PcbBody3D, type PcbDesign } from '@mintplayer/mercator-cad';
import { board3d, type Board3D, type FabBoard, type Part3D } from '@mintplayer/mercator-pcb';
import { DrawContext, entityBounds } from '@mintplayer/mercator-render';
import type { PcbModelFile } from '../annotate/annotation.protocol';
import { textOptions } from '../fonts/drawing-fonts';
import type { StylesHost } from '../styles/styles-host';
import { ownerEntities } from './pcb-board-items';

// The board in 3D (docs/mercator_pcb_PRD.md §5.10 T7): the fab board as the fab files take it (pcb-fab.ts), and each placed footprint as
// a part with its placement, its body's outline (the footprint's fabrication drawing) and height, and its model file if its body has one.
// `board3d` (the PCB library) turns that into plain geometry; the page builds the meshes and loads the model files it names.

/** A body's height when the footprint sets none: a surface-mount part's, and a through-hole part's (mm). */
export const SMD_HEIGHT = 1;
export const THT_HEIGHT = 5;

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** An insert's map from its block's coordinates onto the board: x' = a·x + c·y + e, y' = b·x + d·y + f; a part on the bottom is mirrored. */
export function insertPlacement(insert: Insert): [number, number, number, number, number, number] {
  const base = insert.block?.blockEntity.basePoint;
  const [bx, by] = base === undefined ? [0, 0] : [base.x, base.y];
  const cos = Math.cos(insert.rotation);
  const sin = Math.sin(insert.rotation);
  const a = insert.xScale * cos;
  const b = insert.xScale * sin;
  const c = -insert.yScale * sin;
  const d = insert.yScale * cos;
  return [a, b, c, d, insert.insertPoint.x - (a * bx + c * by), insert.insertPoint.y - (b * bx + d * by)];
}

/** The box of a footprint's fabrication drawing (its courtyard when it has none), in the block's coordinates; empty when it has neither. */
export function fabOutline(block: BlockRecord, context: DrawContext): number[] {
  for (const role of [PcbLayerRole.FabTop, PcbLayerRole.CourtyardTop]) {
    let box: [number, number, number, number] | null = null;
    for (const entity of block.entities) {
      if (entity.layer?.pcb?.role !== role) continue;
      const own = entityBounds(entity, context);
      if (own === null) continue;
      box = box === null ? own : [Math.min(box[0], own[0]), Math.min(box[1], own[1]), Math.max(box[2], own[2]), Math.max(box[3], own[3])];
    }
    if (box !== null && box[2] - box[0] > 1e-6 && box[3] - box[1] > 1e-6) return [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]];
  }
  return [];
}

/** The key the page keeps a model file under: the footprint drawing's key and the file's id. */
export const modelKey = (body: Pick<PcbBody3D, 'drawing' | 'file'>): string => `${body.drawing}/${body.file}`;

/** The board in 3D and the model files it names, from the fab board `fab` of the design. */
export async function board3dFacts(host: StylesHost, document: CadDocument, design: PcbDesign, fab: FabBoard): Promise<{ board: Board3D; models: PcbModelFile[]; maskColor: string; silkColor: string }> {
  const board = document.modelSpace();
  const entities = board === null ? [] : [...(await ownerEntities(host, hex(board.handle))).values()].map(({ entity }) => entity);
  const components = new Map(design.components.map((component) => [component.id, component]));
  const context = new DrawContext(document, textOptions());
  const drilled = new Set(fab.pads.filter((pad) => pad.drill > 0).map((pad) => pad.designator));
  const models = new Map<string, PcbModelFile>();
  const parts: Part3D[] = [];
  for (const entity of entities) {
    const part = entity.pcb?.part;
    if (!(entity instanceof Insert) || entity.block === null || part === null || part === undefined) continue;
    const footprint = part.footprint !== '' ? part.footprint : entity.block.name;
    const body = components.get(part.component)?.footprints.find((choice) => choice.block === footprint)?.body ?? null;
    let model: Part3D['model'] = null;
    if (body !== null && body.drawing !== '' && body.file !== '' && body.format !== '') {
      const key = modelKey(body);
      models.set(key, { key, drawing: body.drawing, file: body.file, format: body.format });
      model = { key, offset: [body.offsetX, body.offsetY, body.offsetZ], rotation: [body.rotateX, body.rotateY, body.rotateZ], scale: body.scale > 0 ? body.scale : 1 };
    }
    parts.push({
      designator: part.designator,
      placement: insertPlacement(entity),
      side: part.bottom ? 1 : 0,
      outline: fabOutline(entity.block, context),
      height: body !== null && body.height > 0 ? body.height : drilled.has(part.designator) ? THT_HEIGHT : SMD_HEIGHT,
      // The wizard's package family and sizes (followups PRD D12, #877): BOARD3D builds the body from them.
      ...(body !== null && body.family !== ''
        ? { shape: { family: body.family, sizeX: body.sizeX, sizeY: body.sizeY, centerY: body.centerY, leadLength: body.leadLength, leadWidth: body.leadWidth } }
        : {}),
      model,
    });
  }
  const rules = design.rules;
  return {
    board: board3d(fab, { thickness: rules.boardThickness, maskColor: rules.maskColor, silkColor: rules.silkColor, parts }),
    models: [...models.values()],
    maskColor: rules.maskColor,
    silkColor: rules.silkColor,
  };
}
