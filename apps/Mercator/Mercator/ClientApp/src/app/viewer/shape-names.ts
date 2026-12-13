// What a kind of shape is called in a message. The document names kinds as a DXF file does ("LWPOLYLINE", "INSERT"), which nobody
// but a file says.

/** Behind a kind's name when a shape was left out because a corner has no height (surveying PRD D31). */
export const NO_HEIGHT = ' (no height)';

interface Texts {
  t(key: string, fallback?: string): string;
}

/** The name of a kind of shape in the user's language. A kind without one keeps the name the file gives it. */
export function shapeName(texts: Texts, typeName: string): string {
  const noHeight = typeName.endsWith(NO_HEIGHT);
  const kind = noHeight ? typeName.slice(0, -NO_HEIGHT.length) : typeName;
  // The clipboard names these two by their class, not as a file does.
  const key = kind === 'RasterImage' ? 'IMAGE' : /Underlay$/i.test(kind) ? 'UNDERLAY' : kind;
  const name = texts.t(`app.shape_${key}`, kind);
  return noHeight ? `${name} (${texts.t('app.shapeNoHeight')})` : name;
}
