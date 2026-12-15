import { buildLinear, type BuildOptions } from './dim-linear';
import { buildAngular, buildArcLength, buildOrdinate, buildRadial } from './dim-other';
import type { DimensionData } from './dim-style';
import type { AnnotContext, BuildResult } from './types';

/**
 * The entities of a dimension's `*D` block, as AutoCAD lays them out (annotation PRD D4, D5): lines, SOLID or arrow inserts,
 * MTEXT and DEFPOINTS points. Linear and aligned dimensions are exact within the S4 numbers (F10); the other kinds follow
 * AutoCAD's documented behaviour and set `flags.approximateKind`.
 *
 * Only the plane z = const (normal +Z) is built.
 */
export function buildDimension(d: DimensionData, ctx: AnnotContext, options: BuildOptions = {}): BuildResult {
  if (Math.abs(d.normal[2] - 1) > 1e-6) {
    return {
      entities: [],
      blocks: new Map(),
      textMiddlePoint: d.textMiddlePoint,
      measurement: d.measurement,
      flags: { approximateTextParts: false, approximateKind: false, unsupportedPlane: true, textKept: false },
    };
  }
  switch (d.kind) {
    case 'linear':
    case 'aligned':
      return buildLinear(d, ctx, options);
    case 'radius':
    case 'diameter':
      return buildRadial(d, ctx);
    case 'angular2':
    case 'angular3':
      return buildAngular(d, ctx);
    case 'ordinate':
      return buildOrdinate(d, ctx);
    case 'arc':
      return buildArcLength(d, ctx);
  }
}
