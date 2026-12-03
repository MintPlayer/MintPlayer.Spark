/** Room for this many linetypes in the shader, index 0 being continuous. */
export const MAX_LINETYPES = 16;
/** Dash and gap elements per linetype in the shader. */
export const MAX_ELEMENTS = 6;

/**
 * Mercator's own linetypes under the ISO 128 names (D16): Autodesk's acad.lin is never shipped. Lengths in drawing
 * units (metres) at LTSCALE 1; positive draws, negative is a gap, 0 is a dot.
 */
export const ISO_LINETYPES: Readonly<Record<string, number[]>> = {
  ISO02W100: [1.2, -0.3], // dashed
  ISO04W100: [2.4, -0.3, 0, -0.3], // long dash dot
  ISO05W100: [2.4, -0.3, 0, -0.3, 0, -0.3], // long dash double dot
  ISO07W100: [0, -0.3], // dotted
  ISO10W100: [1.2, -0.3, 0, -0.3], // dash dot
};

/**
 * The linetype table the shader reads: linetype names to an index (0 is continuous) and a Float32Array of
 * `MAX_LINETYPES` rows, each the pattern's total length followed by `MAX_ELEMENTS` elements.
 */
export class LinetypeTable {
  readonly data = new Float32Array(MAX_LINETYPES * (MAX_ELEMENTS + 1));
  private readonly indices = new Map<string, number>();

  /** `linetypes`: a drawing's own patterns by name, which win over the ISO ones of the same name. */
  constructor(linetypes: Readonly<Record<string, readonly number[]>> = {}) {
    for (const [name, pattern] of Object.entries(linetypes)) if (pattern.length) this.add(name, pattern);
    for (const [name, pattern] of Object.entries(ISO_LINETYPES)) this.add(name, pattern);
  }

  /** The shader index of a linetype; 0 (continuous) for an unknown name or a full table. */
  index(name: string | undefined): number {
    if (!name) return 0;
    return this.indices.get(name.toUpperCase()) ?? 0;
  }

  private add(name: string, pattern: readonly number[]): void {
    const key = name.toUpperCase();
    if (this.indices.has(key)) return;
    const index = this.indices.size + 1;
    if (index >= MAX_LINETYPES) return;
    const row = index * (MAX_ELEMENTS + 1);
    const elements = pattern.slice(0, MAX_ELEMENTS);
    // A dot (0) is drawn as a dash one pixel long by the shader; here it adds no length.
    this.data[row] = elements.reduce((total, e) => total + Math.abs(e), 0);
    elements.forEach((e, i) => (this.data[row + 1 + i] = e));
    this.indices.set(key, index);
  }
}
