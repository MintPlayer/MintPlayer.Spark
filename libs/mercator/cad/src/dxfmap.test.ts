import { describe, expect, it } from 'vitest';
import {
  DxfClassMap,
  DxfMap,
  dimensionStyleDxfMap,
  layerDxfMap,
  lineDxfMap,
  vertex2DDxfMap,
  viewportEntityHeaderDxfMap,
} from './index';

// A class map as code -> member name, the codes in ascending order.
function members<T>(classMap: DxfClassMap<T> | null | undefined): Record<number, string> {
  const result: Record<number, string> = {};
  if (!classMap) return result;
  for (const code of [...classMap.properties.keys()].sort((a, b) => a - b)) {
    result[code] = classMap.properties.get(code)!.name;
  }
  return result;
}

function subClassNames<T>(map: DxfMap<T>): string[] {
  return [...map.subClassNames];
}

// The expectations are ACadSharp's own DxfMap.Create<T>() @4ef6c6a, less the members the model does not keep
// (an entity's material, plot style and book color; a layer's material).
describe('DxfMap', () => {
  it('puts CadObject\'s codes on the map, and each subclass\'s members under its marker, the base first', () => {
    expect(members(lineDxfMap.properties)).toEqual({ 5: 'handle', 330: 'owner' });
    expect(subClassNames(lineDxfMap)).toEqual(['AcDbEntity', 'AcDbLine']);
    expect(members(lineDxfMap.subClass('AcDbEntity'))).toEqual({
      6: 'lineType', 8: 'layer', 48: 'lineTypeScale', 60: 'isInvisible', 62: 'color', 347: 'material',
      370: 'lineWeight', 420: 'color', 440: 'transparency',
    });
    expect(members(lineDxfMap.subClass('AcDbLine'))).toEqual({
      10: 'startPoint', 11: 'endPoint', 20: 'startPoint', 21: 'endPoint', 30: 'startPoint', 31: 'endPoint',
      39: 'thickness', 210: 'normal', 220: 'normal', 230: 'normal',
    });
  });

  it('gives an empty subclass\'s members to the subclass below it, and keeps its marker with none', () => {
    expect(subClassNames(layerDxfMap)).toEqual(['AcDbSymbolTableRecord', 'AcDbLayerTableRecord']);
    expect(members(layerDxfMap.subClass('AcDbSymbolTableRecord'))).toEqual({});
    expect(members(layerDxfMap.subClass('AcDbLayerTableRecord'))).toEqual({
      2: 'name', 6: 'lineType', 62: 'color', 70: 'flags', 290: 'plotFlag', 347: 'material', 370: 'lineWeight',
      390: 'plotStyleName', 420: 'color', 430: 'color',
    });
    expect(subClassNames(vertex2DDxfMap)).toEqual(['AcDbEntity', 'AcDbVertex', 'AcDb2dVertex']);
    expect(members(vertex2DDxfMap.subClass('AcDb2dVertex'))).toEqual({
      10: 'location', 20: 'location', 30: 'location', 40: 'startWidth', 41: 'endWidth', 42: 'bulge', 50: 'curveTangent',
      70: 'flags', 91: 'id',
    });
  });

  it('reads a dimension style\'s handle from DXF 105', () => {
    expect(members(dimensionStyleDxfMap.properties)).toEqual({ 105: 'handle', 330: 'owner' });
  });

  it('keeps an empty subclass with nothing below it, without its members, where ACadSharp\'s map throws', () => {
    // ViewportEntityHeader has no marker of its own; TableEntry's AcDbSymbolTableRecord is empty.
    expect(subClassNames(viewportEntityHeaderDxfMap)).toEqual(['AcDbSymbolTableRecord']);
    expect(members(viewportEntityHeaderDxfMap.subClass('AcDbSymbolTableRecord'))).toEqual({});
  });
});
