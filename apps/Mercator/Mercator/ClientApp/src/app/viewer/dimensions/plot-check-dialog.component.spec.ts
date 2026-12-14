import type { PlanFinding } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { findingKey, openFindings } from './plot-check-list';

// The list's counting, without a browser: invented findings.
const finding = (code: PlanFinding['code'], shapes: string[] = [], status: PlanFinding['status'] = 'missing'): PlanFinding => ({ code, status, textKey: `app.plotCheck${code}`, shapes, at: null });

describe('the plot check list (D12)', () => {
  const list = [finding('noNorth'), finding('roads', [], 'look'), finding('cornerWithoutName', ['p1']), finding('cornerWithoutName', ['p2'])];

  it('keys two findings of one code apart by their shapes', () => {
    expect(findingKey(list[2])).not.toBe(findingKey(list[3]));
  });

  it('counts what is not ticked off yet', () => {
    expect(openFindings(list, new Set())).toBe(4);
    expect(openFindings(list, new Set([findingKey(list[0]), findingKey(list[3])]))).toBe(2);
  });
});
