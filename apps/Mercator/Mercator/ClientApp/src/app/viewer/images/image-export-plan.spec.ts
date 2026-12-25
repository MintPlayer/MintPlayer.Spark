import { describe, expect, it } from 'vitest';
import {
  cameraPicturesOf,
  delayMsOf,
  exportFileNames,
  exportProblems,
  frameCount,
  frameTimes,
  hotspotFraction,
  hotspotPx,
  imagesOf,
  insideZone,
  jiffiesOf,
  MASKABLE_ROOM,
  maskableZone,
  previewSizeOf,
  rowImageFormat,
  safeStem,
  webManifest,
  webSetHasSvg,
  webSetSource,
  webSnippet,
} from './image-export-plan';
import type { ImageExport, ImageExportRow, ImageZone } from './image-setup';

const zone = (patch: Partial<ImageZone> = {}): ImageZone => ({ id: 'z1', name: 'Logo', centre: { x: 50, y: 50 }, width: 100, height: 100, angle: 0, ...patch });
const exp = (patch: Partial<ImageExport> = {}): ImageExport => ({
  id: 'e1',
  name: 'app',
  format: 'ico',
  rows: [
    { width: 32, height: 32, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' },
    { width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' },
  ],
  ...patch,
});

const ofCamera = (width: number, height = width, id = 'c1'): ImageExportRow => ({ width, height, source: { kind: 'camera', id } });
const sources = { zones: [zone()], cameras: [{ id: 'c1' }] };

describe('what stops an export', () => {
  const clips = [{ name: 'spin', durationS: 2, loops: true }];

  it('lets an icon with rows and zones run', () => {
    expect(exportProblems(exp(), sources, clips)).toEqual([]);
  });

  it('refuses no rows, a zone that is gone (D3), and an animated format without a clip', () => {
    expect(exportProblems(exp({ rows: [] }), sources, clips)).toContain('noRows');
    expect(exportProblems(exp(), { zones: [], cameras: [] }, clips)).toContain('missingZone');
    expect(exportProblems(exp({ format: 'gif' }), sources, clips)).toContain('noClip');
  });

  it('refuses a clip the drawing does not have, and lets a still SVG run without one', () => {
    expect(exportProblems(exp({ format: 'gif', clip: 'gone' }), sources, clips)).toContain('unknownClip');
    expect(exportProblems(exp({ format: 'svg' }), sources, clips)).toEqual([]);
    expect(exportProblems(exp({ format: 'svg', clip: 'spin' }), sources, clips)).toEqual([]);
  });
});

describe('what stops the pictures of cameras (3D views PRD D8)', () => {
  const clips = [{ name: 'spin', durationS: 2, loops: true }];

  it('lets a still of a camera run, and tells one that is gone from a zone that is', () => {
    expect(exportProblems(exp({ format: 'png', rows: [ofCamera(1280, 640)] }), sources, clips)).toEqual([]);
    expect(exportProblems(exp({ rows: [ofCamera(16, 16, 'gone')] }), sources, clips)).toEqual(['missingCamera']);
  });

  it('refuses a line drawing and a clip of a camera', () => {
    for (const format of ['svg', 'gif', 'apng', 'ani'] as const) expect(exportProblems(exp({ format, rows: [ofCamera(32)] }), sources, clips), format).toEqual(['cameraStill']);
    expect(exportProblems(exp({ format: 'webp', rows: [ofCamera(32)] }), sources, clips)).toEqual([]);
    expect(exportProblems(exp({ format: 'webp', clip: 'spin', rows: [ofCamera(32)] }), sources, clips)).toEqual(['cameraStill']);
  });

  it('asks the page for the pictures of the cameras alone, each at its size', () => {
    const mixed = exp({ format: 'png', rows: [ofCamera(1280, 640), { width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }] });
    expect(cameraPicturesOf(mixed)).toEqual([{ camera: 'c1', width: 1280, height: 640, maskable: false }]);
    expect(cameraPicturesOf(mixed, true)).toEqual([{ camera: 'c1', width: 512, height: 256, maskable: false }]);
  });

  it('asks for a view as for a camera, and says how much smaller its preview is', () => {
    const large = exp({ format: 'png', rows: [{ width: 1920, height: 1080, source: { kind: 'view', id: 'v1' } }] });
    expect(cameraPicturesOf(large)).toEqual([{ camera: 'v1', view: true, width: 1920, height: 1080, maskable: false }]);
    expect(cameraPicturesOf(large, true)).toEqual([{ camera: 'v1', view: true, shrunk: 512 / 1920, width: 512, height: 288, maskable: false }]);
  });

  it('asks for the web set\'s sizes, and once more with the room that a launcher cuts off', () => {
    const asks = cameraPicturesOf(exp({ format: 'webset', rows: [ofCamera(512)] }));
    expect(asks.map(({ width, maskable }) => [width, maskable])).toEqual([[16, false], [32, false], [48, false], [180, false], [192, false], [512, false], [512, true]]);
    // Its frame's square lies in the safe circle: half its diagonal is 0.4 of the page.
    expect((1 - 2 * MASKABLE_ROOM) * Math.SQRT1_2).toBeCloseTo(0.4);
  });

  it('shows a large image smaller in the preview, and never larger', () => {
    expect(previewSizeOf({ width: 1920, height: 1080 })).toEqual({ width: 512, height: 288 });
    expect(previewSizeOf({ width: 8192, height: 1 })).toEqual({ width: 512, height: 1 });
    expect(previewSizeOf({ width: 48, height: 48 })).toEqual({ width: 48, height: 48 });
  });
});

describe('the frames of a clip', () => {
  it('has one frame per 1/fps, and a loop does not repeat its first frame at its end', () => {
    expect(frameCount(2, 10, true)).toBe(20);
    expect(frameTimes(1, 4, true)).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it('shows the last instant of a clip that plays once', () => {
    expect(frameTimes(1, 4, false)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it('makes at least one frame, and no more than the cap', () => {
    expect(frameCount(0, 12, true)).toBe(1);
    expect(frameCount(3600, 60, true)).toBe(600);
  });

  it('gives each format its own delay unit', () => {
    expect(delayMsOf(10)).toBe(100);
    expect(jiffiesOf(10)).toBe(6);
    expect(jiffiesOf(120)).toBe(1);
  });
});

describe('a cursor hot spot (D7)', () => {
  it('is a fraction of the zone, turned back by the zone, y down', () => {
    expect(hotspotFraction(zone(), { x: 0, y: 100 })).toEqual({ x: 0, y: 0 });
    expect(hotspotFraction(zone(), { x: 50, y: 50 })).toEqual({ x: 0.5, y: 0.5 });
    // A zone turned a quarter: its top is the drawing's left.
    const turned = hotspotFraction(zone({ angle: Math.PI / 2 }), { x: 0, y: 50 });
    expect(turned.x).toBeCloseTo(0.5);
    expect(turned.y).toBeCloseTo(0);
  });

  it('knows a point outside the zone', () => {
    expect(insideZone(zone(), { x: 50, y: 50 })).toBe(true);
    expect(insideZone(zone(), { x: 151, y: 50 })).toBe(false);
  });

  it('scales to every size and stays on the image', () => {
    expect(hotspotPx(zone(), { x: 0.5, y: 0.5 }, 32)).toEqual({ x: 16, y: 16 });
    expect(hotspotPx(zone(), { x: 1, y: 1 }, 32)).toEqual({ x: 31, y: 31 });
    expect(hotspotPx(zone(), { x: 0, y: 0 }, 16)).toEqual({ x: 0, y: 0 });
  });

  it('takes a zone that is not square to its place on the square page (D4)', () => {
    // Twice as wide as tall: the zone fills the width and the middle half of the height.
    const wide = { width: 200, height: 100 };
    expect(hotspotPx(wide, { x: 0, y: 0 }, 32)).toEqual({ x: 0, y: 8 });
    expect(hotspotPx(wide, { x: 1, y: 1 }, 32)).toEqual({ x: 31, y: 24 });
  });
});

describe('the files of an export', () => {
  const names = new Map([['z1', 'Logo'], ['z2', 'Mark']]);

  it('names an icon, a cursor and an animated cursor after the export', () => {
    expect(exportFileNames(exp(), 'app')).toEqual(['app.ico']);
    expect(exportFileNames(exp({ format: 'cur' }), 'app')).toEqual(['app.cur']);
    expect(exportFileNames(exp({ format: 'ani', clip: 'spin' }), 'app')).toEqual(['app.ani']);
  });

  it('names a PNG per row by its size, smallest first', () => {
    expect(exportFileNames(exp({ format: 'png' }), 'app')).toEqual(['app-16.png', 'app-32.png']);
  });

  it('names an image that is not square by both its sides, and a JPEG as the world does', () => {
    expect(exportFileNames(exp({ format: 'png', rows: [ofCamera(1280, 640)] }), 'app')).toEqual(['app-1280x640.png']);
    expect(exportFileNames(exp({ format: 'jpeg', rows: [ofCamera(1024)] }), 'app')).toEqual(['app-1024.jpg']);
    expect(exportFileNames(exp({ format: 'bmp', rows: [ofCamera(1024)] }), 'app')).toEqual(['app-1024.bmp']);
  });

  it('never gives two images one name: a camera can be called what a zone is', () => {
    const both = exp({ format: 'png', rows: [{ width: 64, height: 64, source: { kind: 'zone', id: 'z1' } }, ofCamera(64)] });
    expect(exportFileNames(both, 'app', new Map([['z1', 'Logo'], ['c1', 'logo']]))).toEqual(['app-Logo-64.png', 'app-logo-64 (2).png']);
  });

  it('has no SVG in the web set of a camera', () => {
    const of3d = exp({ format: 'webset', rows: [ofCamera(512)] });
    expect(webSetHasSvg(of3d)).toBe(false);
    expect(exportFileNames(of3d, 'site')).not.toContain('icon.svg');
    expect(webSnippet(false)).not.toContain('icon.svg');
    expect(webSnippet()).toContain('icon.svg');
  });

  it('names the web set as D11 lists it', () => {
    expect(exportFileNames(exp({ format: 'webset' }), 'site')).toEqual([
      'favicon.ico',
      'icon.svg',
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-512.png',
      'icon-512-maskable.png',
      'site.webmanifest',
    ]);
  });

  it('makes one SVG per zone, named by the zone when there are several', () => {
    expect(exportFileNames(exp({ format: 'svg' }), 'logo', names)).toEqual(['logo.svg']);
    const two = exp({ format: 'svg', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }, { width: 32, height: 32, source: { kind: 'zone', id: 'z2' } }] });
    expect(exportFileNames(two, 'logo', names)).toEqual(['logo-Logo.svg', 'logo-Mark.svg']);
  });

  it('keeps a name a file system takes', () => {
    expect(safeStem('a/b:c*')).toBe('abc');
    expect(safeStem('  ', 'icon')).toBe('icon');
  });
});

describe('the web set (D11)', () => {
  it('takes each size from its own row, else from the first row', () => {
    const two = exp({ rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z2' } }, { width: 512, height: 512, source: { kind: 'zone', id: 'z1' } }] });
    expect(webSetSource(two, 512)?.id).toBe('z1');
    expect(webSetSource(two, 180)?.id).toBe('z2');
    expect(webSetSource(exp({ rows: [] }), 180)).toBeNull();
  });

  it('has its own sizes, whatever the rows are', () => {
    expect(imagesOf(exp({ format: 'webset', rows: [ofCamera(300)] })).map(({ width }) => width)).toEqual([16, 32, 48, 180, 192, 512]);
  });

  it('writes a manifest with the 192, 512 and maskable icons, and the lines to paste', () => {
    const manifest = JSON.parse(webManifest('My app'));
    expect(manifest.icons.map((i: { sizes: string; purpose?: string }) => `${i.sizes}${i.purpose ? ':' + i.purpose : ''}`)).toEqual(['192x192', '512x512', '512x512:maskable']);
    expect(webSnippet()).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"');
    expect(webSnippet()).toContain('rel="manifest" href="/site.webmanifest"');
  });

  it('puts a maskable icon inside the safe circle', () => {
    // The zone's square corner is 0.4 of the page from its centre.
    const page = maskableZone(zone()).width;
    expect((100 * Math.SQRT1_2) / page).toBeCloseTo(0.4);
  });
});

describe('a row\'s image format (D12)', () => {
  it('is the one it has, else BMP below 256 and PNG at 256', () => {
    expect(rowImageFormat('ico', { width: 32, height: 32, source: { kind: 'zone', id: 'z1' } })).toBe('bmp');
    expect(rowImageFormat('ico', { width: 256, height: 256, source: { kind: 'zone', id: 'z1' } })).toBe('png');
    expect(rowImageFormat('ico', { width: 256, height: 256, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' })).toBe('bmp');
  });
});
