import { describe, expect, it } from 'vitest';
import { NotificationType, readDxf } from './index';

const text = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n');

// S4's finding, a requirement of D9: a header name whose entry the drawing does not have is repaired on import.
// ezdxf's samples name $DIMSTYLE ISO-25 without the style; ACadSharp's DWG writer threw on it, ours wrote a null
// handle.
describe('header repairs', () => {
  const variable = (name: string, code: string, value: string) => ['  9', name, code, value];
  const drawing = (layers: string[]) => text([
    '  0', 'SECTION', '  2', 'HEADER',
    ...variable('$ACADVER', '  1', 'AC1015'),
    ...variable('$HANDSEED', '  5', '100'),
    ...variable('$CLAYER', '  8', 'Walls'),
    ...variable('$CELTYPE', '  6', 'Dashy'),
    ...variable('$TEXTSTYLE', '  7', 'Missing'),
    ...variable('$DIMSTYLE', '  2', 'ISO-25'),
    ...variable('$DIMTXSTY', '  7', 'Gone'),
    '  0', 'ENDSEC',
    '  0', 'SECTION', '  2', 'TABLES',
    '  0', 'TABLE', '  2', 'LAYER', '  5', '2', '330', '0', '100', 'AcDbSymbolTable', ' 70', '1',
    ...layers,
    '  0', 'ENDTAB',
    '  0', 'ENDSEC',
    '  0', 'EOF',
  ]);
  const walls = ['  0', 'LAYER', '  5', '10', '330', '2', '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord',
    '  2', 'Walls', ' 70', '0', ' 62', '3', '  6', 'Continuous'];

  it('names the default entry, made when the drawing lacks it too, with a warning each', () => {
    const { document, notifications } = readDxf(drawing([]));
    const header = document.header;
    expect([header.currentLayerName, header.currentLineTypeName, header.currentTextStyleName,
      header.currentDimensionStyleName, header.dimensionTextStyleName]).toEqual(['0', 'ByLayer', 'Standard', 'Standard',
      'Standard']);
    expect(document.layers.get('0')).not.toBeNull();
    expect(document.lineTypes.get('ByLayer')).not.toBeNull();
    expect(document.textStyles.get('Standard')).not.toBeNull();
    expect(document.dimensionStyles.get('Standard')).not.toBeNull();
    expect(notifications.filter(n => n.message.startsWith("The header's")).map(n => [n.type, n.message])).toEqual([
      [NotificationType.Warning, "The header's $CLAYER names Walls, which the drawing does not have: 0 instead"],
      [NotificationType.Warning, "The header's $CELTYPE names Dashy, which the drawing does not have: ByLayer instead"],
      [NotificationType.Warning, "The header's $TEXTSTYLE names Missing, which the drawing does not have: Standard instead"],
      [NotificationType.Warning, "The header's $DIMSTYLE names ISO-25, which the drawing does not have: Standard instead"],
      [NotificationType.Warning, "The header's $DIMTXSTY names Gone, which the drawing does not have: Standard instead"],
    ]);
  });

  it('leaves a header that names the defaults alone, though the drawing has no tables', () => {
    // A DXF without tables names the defaults, as do the owner's DXFs that hold none of the five variables.
    const { document, notifications } = readDxf(text([
      '  0', 'SECTION', '  2', 'HEADER', ...variable('$ACADVER', '  1', 'AC1015'),
      ...variable('$CLAYER', '  8', '0'), ...variable('$DIMSTYLE', '  2', 'STANDARD'), '  0', 'ENDSEC',
      '  0', 'EOF',
    ]));
    expect(notifications.filter(n => n.message.startsWith("The header's")).map(n => n.message)).toEqual([]);
    expect([document.header.currentLayerName, document.header.currentDimensionStyleName]).toEqual(['0', 'STANDARD']);
  });

  it('keeps a name whose entry the drawing has', () => {
    const { document, notifications } = readDxf(drawing(walls));
    expect(document.header.currentLayerName).toBe('Walls');
    expect(notifications.some(n => n.message.includes('$CLAYER'))).toBe(false);
  });
});
