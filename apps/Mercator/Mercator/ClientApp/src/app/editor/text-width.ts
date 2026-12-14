/**
 * Measures a line of text as `element` would draw it at `rem` times the page's font size, in pixels, without drawing it. 0 where
 * there is no canvas, as in a unit test.
 */
export function textWidthIn(element: HTMLElement, rem: number): (text: string) => number {
  const context = element.ownerDocument.createElement('canvas').getContext('2d');
  if (!context) return () => 0;
  const size = rem * (parseFloat(getComputedStyle(element.ownerDocument.documentElement).fontSize) || 16);
  context.font = `${size}px ${getComputedStyle(element).fontFamily}`;
  return (text) => context.measureText(text).width;
}
