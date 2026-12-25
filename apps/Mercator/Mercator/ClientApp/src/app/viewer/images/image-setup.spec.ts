import { describe, expect, it } from 'vitest';
import {
  CAMERA_FRAMES,
  defaultImageFormat,
  IMAGE_PRESETS,
  missingRows,
  nextSectionName,
  rowsForPreset,
  validateCamera,
  validateExport,
  validateImageSetup,
  validateSection,
  validateView,
  validateZone,
  type ImageCamera,
  type ImageExport,
  type ImageView,
  type ImageZone,
  type SceneCut,
  type SceneSection,
} from './image-setup';

const ZONE: ImageZone = { id: 'z1', name: 'Logo', centre: { x: 0, y: 0 }, width: 10, height: 10, angle: 0 };
const CAMERA: ImageCamera = {
  id: 'c1',
  name: 'Front',
  position: { x: 0, y: -100, z: 50 },
  aim: { x: 0, y: 0, z: 0 },
  up: { x: 0, y: 0, z: 1 },
  lens: 50,
  width: 1920,
  height: 1080,
  background: null,
  scene: { board: null, cases: 'clear', lids: true, apart: 0, hidden: [], implementations: [] },
};
const EXPORT: ImageExport = { id: 'e1', name: 'app', format: 'png', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }] };

describe('presets', () => {
  it('have the sizes of D3', () => {
    const sizes = Object.fromEntries(IMAGE_PRESETS.map(p => [p.name, p.sizes]));
    expect(sizes['Windows icon']).toEqual([16, 20, 24, 32, 40, 48, 64, 256]);
    expect(sizes['Favicon']).toEqual([16, 32]);
    expect(sizes['Web app']).toEqual([180, 192, 512]);
    expect(sizes['Cursor']).toEqual([32, 48, 64]);
    expect(sizes['Social preview']).toEqual([[1280, 640]]);
  });

  it('fill their rows from one zone, BMP below 256 and PNG at 256 in an icon', () => {
    const rows = rowsForPreset(IMAGE_PRESETS[0], { kind: 'zone', id: 'z1' });
    expect(rows.every(r => r.source.id === 'z1' && r.width === r.height)).toBe(true);
    expect(rows.find(r => r.width === 64)?.imageFormat).toBe('bmp');
    expect(rows.find(r => r.width === 256)?.imageFormat).toBe('png');
  });

  it('are valid exports', () => {
    for (const preset of IMAGE_PRESETS) {
      expect(validateExport({ id: 'e', name: preset.name, format: preset.format, rows: rowsForPreset(preset, { kind: 'camera', id: 'c1' }) })).toBeNull();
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
    expect(validateImageSetup({ zones: [ZONE], sections: [], views: [], cameras: [], exports: [EXPORT] })).toBeNull();
  });

  it('keeps a row whose zone is gone, and reports it', () => {
    const exp: ImageExport = { ...EXPORT, rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'gone' } }] };
    expect(validateImageSetup({ zones: [ZONE], sections: [], views: [], cameras: [], exports: [exp] })).toBeNull();
    expect(missingRows(exp, { zones: [ZONE], cameras: [] })).toHaveLength(1);
    expect(missingRows(EXPORT, { zones: [ZONE], cameras: [] })).toHaveLength(0);
  });

  it('knows a zone from a camera with the same id', () => {
    const exp: ImageExport = { ...EXPORT, rows: [{ width: 16, height: 16, source: { kind: 'camera', id: 'z1' } }] };
    expect(missingRows(exp, { zones: [ZONE], cameras: [] })).toHaveLength(1);
    expect(missingRows(exp, { zones: [], cameras: [{ id: 'z1' }] })).toHaveLength(0);
  });

  it('takes a width and a height, but an icon and a site\'s icons are square', () => {
    const wide = { width: 1280, height: 640, source: { kind: 'camera', id: 'c1' } } as const;
    for (const format of ['png', 'jpeg', 'bmp', 'webp'] as const) expect(validateExport({ ...EXPORT, format, rows: [wide] }), format).toBeNull();
    for (const format of ['ico', 'cur', 'webset'] as const) expect(validateExport({ ...EXPORT, format, rows: [{ ...wide, width: 128, height: 64 }] }), format).toMatch(/as wide as/);
  });

  it('accepts a camera in each frame that is offered, and refuses one that sees nothing', () => {
    for (const { width, height } of CAMERA_FRAMES) expect(validateCamera({ ...CAMERA, width, height })).toBeNull();
    expect(validateCamera({ ...CAMERA, aim: CAMERA.position })).not.toBeNull();
    expect(validateCamera({ ...CAMERA, up: { x: 0, y: 0, z: 0 } })).not.toBeNull();
    expect(validateCamera({ ...CAMERA, lens: 7 })).not.toBeNull();
    expect(validateCamera({ ...CAMERA, width: 8193 })).not.toBeNull();
    expect(validateCamera({ ...CAMERA, background: 'white' })).not.toBeNull();
    expect(validateCamera({ ...CAMERA, scene: { ...CAMERA.scene, apart: 2 } })).not.toBeNull();
    expect(validateImageSetup({ zones: [], sections: [], views: [], cameras: [CAMERA, CAMERA], exports: [] })).toMatch(/same id/);
  });

  it('accepts cuts of each kind in a camera, and refuses one without a place, a direction or a size', () => {
    const [at, up] = [{ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 1 }];
    const block: SceneCut = { kind: 'box', at, size: { x: 5, y: 6, z: 7 }, turn: 0.5 };
    const check = (...cuts: SceneCut[]): string | null => validateCamera({ ...CAMERA, scene: { ...CAMERA.scene, cuts } });
    expect(check({ kind: 'plane', at, normal: up }, { kind: 'slice', at, normal: up, thickness: 2 }, block)).toBeNull();
    expect(check({ kind: 'cone' as 'box', at })).not.toBeNull();
    expect(check({ kind: 'plane', at })).not.toBeNull();
    expect(check({ kind: 'plane', at: { ...at, y: Number.NaN }, normal: up })).not.toBeNull();
    expect(check({ kind: 'plane', at, normal: { x: 0, y: 0, z: 0 } })).not.toBeNull();
    expect(check({ kind: 'slice', at, normal: up, thickness: null })).not.toBeNull();
    expect(check({ ...block, size: { x: 5, y: 0, z: 7 } })).not.toBeNull();
    expect(check(block, block)).toBeNull();
    expect(check(block, block, { kind: 'plane', at, normal: up })).toMatch(/12 cutting planes/);
  });

  it('refuses sizes out of range, over 256 in an icon, and twice', () => {
    expect(validateExport({ ...EXPORT, rows: [{ width: 0, height: 0, source: { kind: 'zone', id: 'z1' } }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, rows: [{ width: 8193, height: 8193, source: { kind: 'zone', id: 'z1' } }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, rows: [{ width: 8192, height: 8192, source: { kind: 'zone', id: 'z1' } }] })).toBeNull();
    expect(validateExport({ ...EXPORT, format: 'ico', rows: [{ width: 257, height: 257, source: { kind: 'zone', id: 'z1' } }] })).not.toBeNull();
    const two = [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }, { width: 16, height: 16, source: { kind: 'zone', id: 'z2' } }] as const;
    // An icon has one image of a size; files of their own can have the same size.
    expect(validateExport({ ...EXPORT, format: 'ico', rows: two })).toMatch(/once/);
    expect(validateExport({ ...EXPORT, rows: two })).toBeNull();
    expect(validateExport({ ...EXPORT, rows: [two[0], two[0]] })).toMatch(/once/);
  });

  it('allows an image format only in an icon, cursor or animated cursor', () => {
    expect(validateExport({ ...EXPORT, rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'png' }] })).not.toBeNull();
    expect(validateExport({ ...EXPORT, format: 'ani', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }] })).toBeNull();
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

  it('accepts a section of each kind of model, and refuses one without a name, a direction or an owner', () => {
    const section: SceneSection = { id: 's1', name: 'A', board: 0, drawing: false, cut: { kind: 'plane', at: { x: 0, y: 0, z: 1 }, normal: { x: 0, y: 0, z: 1 } } };
    expect([section, { ...section, board: null }, { ...section, board: null, drawing: true }].map(validateSection)).toEqual([null, null, null]);
    for (const bad of [{ id: 'S 1' }, { name: ' ' }, { board: -1 }, { board: 0.5 }, { drawing: true }, { cut: { ...section.cut, normal: null } }]) {
      expect(validateSection({ ...section, ...bad }), JSON.stringify(bad)).toEqual(expect.any(String));
    }
    expect(validateImageSetup({ zones: [], cameras: [], exports: [], views: [], sections: [section, section] })).toMatch(/same id/);
  });

  it('accepts a view that fits or has a scale, and refuses one that looks nowhere', () => {
    const view: ImageView = { id: 'v1', name: 'Front', direction: { x: 0, y: 1, z: 0 }, up: { x: 0, y: 0, z: 1 }, scale: 10, background: null, scene: CAMERA.scene };
    expect([view, { ...view, scale: null, background: '#ffffff' }].map(validateView)).toEqual([null, null]);
    for (const bad of [{ id: 'V' }, { name: '' }, { direction: { x: 0, y: 0, z: 0 } }, { up: { x: 0, y: 0, z: Number.NaN } }, { scale: 0 }, { scale: 1e6 }, { background: 'white' }]) {
      expect(validateView({ ...view, ...bad }), JSON.stringify(bad)).toEqual(expect.any(String));
    }
    const row = { width: 300, height: 200, source: { kind: 'view', id: 'v1' } } as const;
    expect(missingRows({ rows: [row] }, { zones: [], cameras: [{ id: 'v1' }], views: [view] })).toEqual([]);
    expect(missingRows({ rows: [row] }, { zones: [], cameras: [{ id: 'v1' }] })).toEqual([row]);
  });

  it('names sections by the first letter that is free, without those that look like a number', () => {
    const named = (...names: string[]) => nextSectionName(names.map((name) => ({ name })));
    expect([named(), named('A', 'b'), named('A', 'C'), named(...'ABCDEFGH')]).toEqual(['A', 'C', 'B', 'J']);
    expect(named(...'ABCDEFGHJKLMNPRSTUVWXYZ')).toBe('AA');
  });

  it('refuses bad ids, names and zones', () => {
    expect(validateExport({ ...EXPORT, id: 'E 1' })).not.toBeNull();
    expect(validateExport({ ...EXPORT, name: '  ' })).not.toBeNull();
    expect(validateExport({ ...EXPORT, format: 'jpg' as never })).not.toBeNull();
    expect(validateZone({ ...ZONE, width: 0 })).not.toBeNull();
    expect(validateZone({ ...ZONE, centre: { x: NaN, y: 0 } })).not.toBeNull();
    expect(validateImageSetup({ zones: [ZONE, ZONE], sections: [], views: [], cameras: [], exports: [] })).toMatch(/same id/);
    expect(validateImageSetup({ zones: [], sections: [], views: [], cameras: [], exports: [EXPORT, EXPORT] })).toMatch(/same id/);
  });
});
