// Which lines of music come on which page, and where.

export interface PageLine {
  /** The index of the line. */
  readonly line: number;
  /** From the top of the page's music down, in the unit of the heights. */
  readonly y: number;
}

/**
 * Fills pages from the top. `first` is the room on the first page, which has the title, and `other` that on each page after it. The room that is left on
 * a full page is divided between its lines, but not more than `stretch` each, so that a page of two lines does not fall apart.
 */
export function pagesOf(heights: readonly number[], first: number, other: number, gap: number, stretch: number): readonly (readonly PageLine[])[] {
  const pages: PageLine[][] = [];
  for (let line = 0; line < heights.length; ) {
    const room = pages.length === 0 ? first : other;
    let end = line + 1;
    let used = heights[line];
    while (end < heights.length && used + gap + heights[end] <= room) used += gap + heights[end++];
    const isLast = end === heights.length;
    const more = isLast || end - line < 2 ? 0 : Math.min(stretch, Math.max(0, room - used) / (end - line - 1));
    let y = 0;
    const page: PageLine[] = [];
    for (; line < end; line++) {
      page.push({ line, y });
      y += heights[line] + gap + more;
    }
    pages.push(page);
  }
  return pages;
}
