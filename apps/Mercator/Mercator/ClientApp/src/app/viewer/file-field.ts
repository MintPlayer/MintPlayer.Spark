/**
 * Shows the files that were dropped in the field they would have been chosen with, which would say "no file chosen" otherwise. It
 * raises no `change` event.
 */
export function showFiles(field: HTMLInputElement, files: readonly File[]): void {
  // The specs' DOM (jsdom) has none.
  if (typeof DataTransfer === 'undefined') return;
  const held = new DataTransfer();
  for (const file of files) held.items.add(file);
  field.files = held.files;
}
