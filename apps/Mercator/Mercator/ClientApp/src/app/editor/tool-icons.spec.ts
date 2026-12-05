import { describe, expect, it } from 'vitest';
import { TOOL_ICONS } from './tool-icons';

/**
 * `<spark-icon>` styles every svg it shows `fill: currentColor` (ng-spark's `spark-icon.component.ts`), for Bootstrap's
 * filled icons. A CSS rule beats an svg's own `fill="none"` attribute, so a stroked icon whose shapes inherit the svg's
 * fill is drawn filled: Lucide's lasso became a speech bubble and its hand a fist (PR #765, the phone check of S3).
 */
describe('TOOL_ICONS', () => {
  it('keeps every stroked icon unfilled under spark-icon: its shapes sit in a <g fill="none">', () => {
    const filled = Object.entries(TOOL_ICONS)
      .filter(([, svg]) => /<svg[^>]*\sstroke="currentColor"/.test(svg))
      .filter(([, svg]) => !/<svg[^>]*>\s*<g fill="none">/.test(svg))
      .map(([name]) => name);

    expect(filled).toEqual([]);
  });

  it('draws Lasso and Pan from Lucide at the house size and weight (D8)', () => {
    for (const name of ['lasso', 'pan']) {
      expect(TOOL_ICONS[name]).toContain('width="16"');
      expect(TOOL_ICONS[name]).toContain('stroke-width="1.8"');
      expect(TOOL_ICONS[name]).not.toContain('class=');
    }
  });
});
