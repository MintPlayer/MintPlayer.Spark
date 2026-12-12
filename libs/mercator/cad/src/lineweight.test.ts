import { describe, expect, it } from 'vitest';
import { LineWeightType, indexedLineWeights, lineWeightFromIndex, lineWeightToIndex } from './index';

// The DWG lineweight index (lineweight.pg, CadUtils.ToIndex/ToValue). A DXF holds any weight in hundredths of a
// millimetre, a DWG only the 24 standard ones: a weight with no index is written as the nearest one, not as Default
// (docs/mercator_PRD.md §5.55, D74).
describe('the DWG lineweight index', () => {
  it('gives every standard weight its own index, and reads it back', () => {
    indexedLineWeights.forEach((weight, index) => {
      expect(lineWeightToIndex(weight)).toBe(index);
      expect(lineWeightFromIndex(index)).toBe(weight);
    });
  });

  it('keeps ByLayer, ByBlock and Default', () => {
    expect(lineWeightFromIndex(lineWeightToIndex(LineWeightType.ByLayer))).toBe(LineWeightType.ByLayer);
    expect(lineWeightFromIndex(lineWeightToIndex(LineWeightType.ByBlock))).toBe(LineWeightType.ByBlock);
    expect(lineWeightFromIndex(lineWeightToIndex(LineWeightType.Default))).toBe(LineWeightType.Default);
  });

  it('writes a weight with no index as the nearest standard one, the thinner on a tie', () => {
    expect(lineWeightFromIndex(lineWeightToIndex(27))).toBe(LineWeightType.W25);
    expect(lineWeightFromIndex(lineWeightToIndex(28))).toBe(LineWeightType.W30);
    expect(lineWeightFromIndex(lineWeightToIndex(7))).toBe(LineWeightType.W5);
    expect(lineWeightFromIndex(lineWeightToIndex(500))).toBe(LineWeightType.W211);
  });

  it('writes any other inheritance as Default', () => {
    expect(lineWeightFromIndex(lineWeightToIndex(LineWeightType.ByDIPs))).toBe(LineWeightType.Default);
  });
});
