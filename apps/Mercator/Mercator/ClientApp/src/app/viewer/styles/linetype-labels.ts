// The shown text of the linetype list's built-in and library entries (styles PRD D21). The Layer and Linetype fields' options
// are built in `referenceOptions` (shape-object.ts), far from the viewer, which knows the translations; the viewer hands
// them over here each time it sets the list (`StylesPage.linetypes`). The picker takes a label per language: all three are
// the user's own.

let labels: ReadonlyMap<string, string> = new Map();

export function setLinetypeLabels(next: ReadonlyMap<string, string>): void {
  labels = next;
}

/** A linetype option's label, or undefined for a linetype that is its own name (the drawing's own). */
export function linetypeLabel(name: string): Record<string, string> | undefined {
  const text = labels.get(name);
  return text === undefined ? undefined : { en: text, fr: text, nl: text };
}
