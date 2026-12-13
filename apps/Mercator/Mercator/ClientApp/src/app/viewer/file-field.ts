/**
 * Shows a file that was dropped in the field it would have been chosen with, which would say "no file chosen" otherwise. It
 * raises no `change` event.
 */
export function showFile(field: HTMLInputElement, file: File): void {
  // The specs' DOM (jsdom) has none.
  if (typeof DataTransfer === 'undefined') return;
  const held = new DataTransfer();
  held.items.add(file);
  field.files = held.files;
}
