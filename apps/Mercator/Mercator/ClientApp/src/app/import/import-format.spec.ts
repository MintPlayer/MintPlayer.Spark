import { describe, expect, it } from 'vitest';
import { importPhases } from './drawing-import.service';
import { importFormatOfHead } from './import.protocol';
import { isLibrary } from './drawing-upload.service';
import { isDrawingFile } from './file-kind';

// What Upload and Import into read (styles PRD D48, D49): a file's format by its first bytes, and a library by its name.

describe('an import file', () => {
  it('is a DWG by its version, a Pythagoras drawing by its signature, and a DXF otherwise', () => {
    expect(importFormatOfHead('AC1032\0\0')).toBe('dwg');
    expect(importFormatOfHead('SFS_ADW1')).toBe('pyt');
    // Before Pythagoras 15 (#831).
    expect(importFormatOfHead('SFS_ADW0')).toBe('pyt');
    expect(importFormatOfHead('  0\r\nSEC')).toBe('dxf');
  });

  it('reads a Pythagoras drawing in one counted phase, as a DWG, and a DXF in two passes of bytes', () => {
    const t = (key: string) => key;
    expect(importPhases('pyt', 100, t).map((p) => p.key)).toEqual(['entities', 'cells', 'rasters', 'upload', 'commit']);
    expect(importPhases('dxf', 100, t).map((p) => p.key)).toEqual(['head', 'entities', 'cells', 'rasters', 'upload', 'commit']);
  });

  it('is a drawing by its name, or by its first bytes when the name does not say it', () => {
    expect(isDrawingFile('Plan.DWG', '')).toBe(true);
    for (const head of ['AC1032\0\0', 'SFS_ADW1', 'SFS_ADW0', 'AutoCAD Binary DXF\r\n', '  0\r\nSECTION\r\n  2\r\nHEADER', '999\nmade by a program\n  0\nSECTION\n']) expect(isDrawingFile('plan', head)).toBe(true);
    expect(isDrawingFile('points.csv', '1,2,3')).toBe(false);
    expect(isDrawingFile('points', '1001\t150000.1\t170000.2')).toBe(false);
  });

  it('is a library by its extension, in any case', () => {
    expect(isLibrary('PYTHAGOR.LIB')).toBe(true);
    expect(isLibrary('symbols.lib')).toBe(true);
    expect(isLibrary('survey.pyt')).toBe(false);
    expect(isLibrary('lib.dwg')).toBe(false);
  });
});
