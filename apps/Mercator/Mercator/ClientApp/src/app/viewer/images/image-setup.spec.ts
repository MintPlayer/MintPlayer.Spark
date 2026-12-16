import { describe, expect, it } from 'vitest';
import {
  defaultImageFormat,
  IMAGE_PRESETS,
  missingZoneRows,
  rowsForPreset,
  validateExport,
  validateImageSetup,
  validateZone,
  type ImageExport,
  type ImageZone,
} from './image-setup';

const ZONE: ImageZone = { id: 'z1', name: 'Logo', centre: { x: 0, y: 0 }, width: 10, height: 10, angle: 0 };
const EXPORT: ImageExport = { id: 'e1', name: 'app', format: 'png', rows: [{ size: 16, zone: 'z1' }] };

describe('presets', () => {
  it('have the sizes of D3', () => {
    const sizes = Object.fromEntries(IMAGE_PRESETS.map(p => [p.name, p.sizes]));
    expect(sizes['Windows icon']).toEqual([16, 20, 24, 32, 40, 48, 64, 256]);
    expect(sizes['Favicon']).toEqual([16, 32]);
    expect(sizes['Web app']).toEqual([180, 192, 512]);
    expect(sizes['Cursor']).toEqual([32, 48, 64]);
  });

  it('fill their rows from one zone, BMP below 256 and PNG at 256 in an icon', () => {
    const rows = rowsForPreset(IMAGE_PRESETS[0], 'z1');
    expect(rows.every(r => r.zone === 'z1')).toBe(true);
    expect(rows.find(r => r.size === 64)?.imageFormat).toBe('bmp');
    expect(rows.find(r => r.size === 256)?.imageFormat).toBe('png');
  });

  it('are valid exports', () => {
    for (const preset of IMAGE_PRESETS) {
      expect(validateExport({ id: 'e', name: preset.name, format: preset.format, rows: rowsForPreset(preset, 'z1') })).toBeNull();
    }
  });
});

describe('defaultImageFormat', () => {
  it('is for icons, cursors and animated cursors only', () => {
    expect(defaultImageFormat('ico', 255)).toBe('bmp');
    expect(defaultImageFormat('cur', 256)).toBe('png');
    expect(defaultImageFormat('ani', 32)).toBe('bmp');
    expect(defaultImageFormat('png', 32)).toBeNull();
  });
});

describe('validation', () => {
  it('accepts a plain setup', () => {
    expect(validateImageSetup({ zones: [ZONE], exports: [EXPORT] })).toBeNull();
  });

  it('keeps a row whose zone is gone, and reports it', () => {
    const exp = { ...EXPORT, rows: [{ size: 16, zone: 'gone' }] };
    expect(validateImageSetup({ zones: [ZONE], exports: [exp] })).toBeNull();
    expect(missingZoneRows(exp, [ZONE])).toHaveLength(1);
    expect(missingZoneRows(EXPORT, [ZONE])).toHaveLength(0);
  });

  it('refuses sizes out of range, over 256 in an icon, and twice', () => {
    expect(validateExport({ ...EXPORT, rows: [{ size: 0, zone: 'z1' }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, rows: [{ size: 1025, zone: 'z1' }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, rows: [{ size: 1024, zone: 'z1' }] })).toBeNull();
    expect(validateExport({ ...EXPORT, format: 'ico', rows: [{ size: 257, zone: 'z1' }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, rows: [{ size: 16, zone: 'z1' }, { size: 16, zone: 'z2' }] })).toMatch(/once/);
  });

  it('allows an image format only in an icon, cursor or animated cursor', () => {
    expect(validateExport({ ...EXPORT, rows: [{ size: 16, zone: 'z1', imageFormat: 'png' }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, format: 'ani', rows: [{ size: 16, zone: 'z1', imageFormat: 'bmp' }] })).toBeNull();
  });

  it('allows clip, frame rate and loop only in an animated format, and a hot spot only in a cursor', () => {
    expect(validateExport({ ...EXPORT, clip: 'spin' })).not.toBeNull();
    expect(validateExport({ ...EXPORT, format: 'gif', clip: 'spin', fps: 12, loop: true })).toBeNull();
    expect(validateExport({ ...EXPORT, format: 'gif', fps: 0 })).not.toBeNull();
    expect(validateExport({ ...EXPORT, hotspot: { x: 0, y: 0 } })).not.toBeNull();
    expect(validateExport({ ...EXPORT, format: 'cur', hotspot: { x: 0.5, y: 1 } })).toBeNull();
    expect(validateExport({ ...EXPORT, format: 'cur', hotspot: { x: 1.5, y: 0 } })).not.toBeNull();
    expect(validateExport({ ...EXPORT, matte: 'red' })).not.toBeNull();
  });

  it('refuses bad ids, names and zones', () => {
    expect(validateExport({ ...EXPORT, id: 'E 1' })).not.toBeNull();
    expect(validateExport({ ...EXPORT, name: '  ' })).not.toBeNull();
    expect(validateExport({ ...EXPORT, format: 'jpg' as never })).not.toBeNull();
    expect(validateZone({ ...ZONE, width: 0 })).not.toBeNull();
    expect(validateZone({ ...ZONE, centre: { x: NaN, y: 0 } })).not.toBeNull();
    expect(validateImageSetup({ zones: [ZONE, ZONE], exports: [] })).toMatch(/same id/);
    expect(validateImageSetup({ zones: [], exports: [EXPORT, EXPORT] })).toMatch(/same id/);
  });
});
