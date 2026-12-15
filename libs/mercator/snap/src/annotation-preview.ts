import { buildDimension, dimensionData, effectiveStyle, type AnnotContext, type AnnotEntity, type DimensionData, type DimStyle } from '@mintplayer/mercator-annotate';
import type { Draft } from '@mintplayer/mercator-cad';
import type { AnnotationHost, DimensionDraft } from './dimension-ops';

// What the commands draw while a dimension, a leader or a table is placed (annotation PRD D4, M10): the builder's entities as
// outlines. A text is a box where the builder gives it, so a preview with no fonts still shows where the text goes.

/** The outlines of builder entities, as drafts. Inserts (arrow blocks) and texts show as their box or a mark. */
export function draftsOfEntities(entities: readonly AnnotEntity[], textWidth: (value: string, height: number) => number = (value, height) => value.length * height * 0.6): Draft[] {
  const out: Draft[] = [];
  for (const e of entities) {
    switch (e.kind) {
      case 'line':
        out.push({ kind: 'line', from: [e.a[0], e.a[1]], to: [e.b[0], e.b[1]] });
        break;
      case 'polyline':
        out.push({ kind: 'polyline', vertices: e.points.map((p, i) => [p[0], p[1], e.bulges?.[i] ?? 0] as const), closed: e.closed });
        break;
      case 'fill':
        out.push({ kind: 'polyline', vertices: e.points.map((p) => [p[0], p[1], 0] as const), closed: true });
        break;
      case 'solid': {
        const [a, b, c, d] = e.corners;
        // SOLID's corner order is 1, 2, 4, 3 around: the outline goes 1, 2, 4, 3.
        out.push({ kind: 'polyline', vertices: [a, b, d, c].map((p) => [p[0], p[1], 0] as const), closed: true });
        break;
      }
      case 'arc':
        out.push({ kind: 'arc', center: [e.center[0], e.center[1]], radius: e.radius, start: e.start, end: e.end });
        break;
      case 'circle':
        out.push({ kind: 'circle', center: [e.center[0], e.center[1]], radius: e.radius });
        break;
      case 'point':
      case 'insert':
        out.push({ kind: 'point', at: [e.kind === 'point' ? e.at[0] : e.at[0], e.kind === 'point' ? e.at[1] : e.at[1]] });
        break;
      case 'mtext':
      case 'text': {
        const width = textWidth(e.value, e.height);
        const c = Math.cos(e.rotation);
        const s = Math.sin(e.rotation);
        const corner = (x: number, y: number): readonly [number, number, number] => [e.at[0] + x * c - y * s, e.at[1] + x * s + y * c, 0];
        out.push({ kind: 'polyline', vertices: [corner(-width / 2, -e.height / 2), corner(width / 2, -e.height / 2), corner(width / 2, e.height / 2), corner(-width / 2, e.height / 2)], closed: true });
        break;
      }
    }
  }
  return out;
}

/** The dimension a draft and a style make, as outlines: what a command shows at the cursor. Empty while the page has no fonts. */
export function previewDimension(host: AnnotationHost | null, draft: DimensionDraft, style: DimStyle): Draft[] {
  const context: AnnotContext | null = host?.context() ?? null;
  if (context === null) return [];
  const data: DimensionData = dimensionData({ ...draft, style });
  try {
    return draftsOfEntities(buildDimension(data, context).entities);
  } catch {
    // A half-made dimension (two equal points) is not drawn; the prompt goes on.
    return [];
  }
}

/** The style a new dimension takes: the current one of the drawing, or the first. Null when the drawing has none (the page then has defaults). */
export function currentDimStyle(host: AnnotationHost | null): DimStyle | null {
  if (host === null) return null;
  const styles = host.dimStyles();
  const current = host.currentDimStyle();
  return (styles.find((s) => s.name.toUpperCase() === (current ?? '').toUpperCase()) ?? styles[0])?.style ?? null;
}

/** The style a dimension is drawn with once its own overrides are in, as its block is. */
export const dimensionStyleOf = (data: DimensionData): DimStyle => effectiveStyle(data);
