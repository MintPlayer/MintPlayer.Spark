import type { Entity, PdfUnderlay, RasterImage } from '@mintplayer/mercator-cad';
import { DrawContext, drawEntity, multiply, type DrawSink, type Matrix } from './draw';
import type { ImagePlacement } from './image-tiles';

/** What a page of an underlay is, for placing it: its raster in pixels at level 0, and its size in page units. */
export interface UnderlayPage {
  pixels: readonly [width: number, height: number];
  units: readonly [width: number, height: number];
}

/**
 * The pictures of a drawing as placements for the GPU (annotation PRD D17, D26), in the order of the entities: it draws
 * them through the same code as the screen's vectors (`drawEntity`), so the layers' state, the INSERTs' transforms and the
 * clip boundaries are those of the lines. `underlayPage` says what an underlay's page is; an underlay it gives null for
 * (its PDF not read yet) is left out, as is an image without a definition.
 */
export function collectPlacements(
  entities: Iterable<Entity>,
  context: DrawContext,
  underlayPage: (entity: PdfUnderlay) => UnderlayPage | null = () => null,
): ImagePlacement[] {
  const placements: ImagePlacement[] = [];
  const none = (): void => undefined;
  let order = 0;
  const sink: DrawSink = {
    segment: none,
    arc: none,
    point: none,
    glyph: none,
    fill: none,
    image(matrix: Matrix, entity: RasterImage, clip: number[] | null): void {
      const definition = entity.definition;
      if (definition === null) return;
      placements.push({
        id: `${entity.handle.toString(16)}#${placements.length}`,
        imageId: definition.fileName,
        width: entity.size.x,
        height: entity.size.y,
        matrix,
        clip,
        // The corpus has 151 clipped pictures, every one with clip mode 0 and 28 of them polygons, so 0 is the ordinary clip and 1 the inverted one.
        clipInverted: clip !== null && entity.clipMode === 1,
        brightness: entity.brightness,
        contrast: entity.contrast,
        fade: entity.fade,
        order: order++,
      });
    },
    underlay(matrix: Matrix, entity: PdfUnderlay, clip: number[] | null): void {
      const page = underlayPage(entity);
      const definition = entity.definition;
      if (page === null || definition === null) return;
      placements.push({
        id: `${entity.handle.toString(16)}#${placements.length}`,
        imageId: `${definition.file}|${'page' in definition ? String((definition as { page: string }).page) : ''}`,
        width: page.pixels[0],
        height: page.pixels[1],
        // Page units to the unit square: the page's size in units, so (1, 1) is its upper right.
        matrix: multiply(matrix, [page.units[0], 0, 0, page.units[1], 0, 0]),
        clip,
        brightness: 50,
        contrast: entity.contrast,
        fade: entity.fade,
        order: order++,
      });
    },
  };
  for (const entity of entities) drawEntity(entity, sink, context);
  return placements;
}
