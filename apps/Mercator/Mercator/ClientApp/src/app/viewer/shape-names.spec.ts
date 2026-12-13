import { describe, expect, it } from 'vitest';
import { NO_HEIGHT, shapeName } from './shape-names';

// The names of shapes in messages (docs/mercator_surveying_PRD.md D31).

const TEXTS: Record<string, string> = { 'app.shape_LWPOLYLINE': 'Polylijn', 'app.shape_IMAGE': 'Afbeelding', 'app.shape_UNDERLAY': 'Onderlegger', 'app.shapeNoHeight': 'geen hoogte' };
const texts = { t: (key: string, fallback?: string) => TEXTS[key] ?? fallback ?? key };

describe('shapeName', () => {
  it("gives a kind's name in the user's language, with the reason it was left out", () => {
    expect(shapeName(texts, 'LWPOLYLINE')).toBe('Polylijn');
    expect(shapeName(texts, `LWPOLYLINE${NO_HEIGHT}`)).toBe('Polylijn (geen hoogte)');
  });

  it('knows the kinds the clipboard names by their class', () => {
    expect(shapeName(texts, 'RasterImage')).toBe('Afbeelding');
    expect(shapeName(texts, 'PdfUnderlay')).toBe('Onderlegger');
  });

  it("keeps the file's name for a kind without one", () => {
    expect(shapeName(texts, 'ACAD_PROXY_ENTITY')).toBe('ACAD_PROXY_ENTITY');
  });
});
