import { describe, expect, it } from 'vitest';
import {
  delayMsOf,
  exportFileNames,
  exportProblems,
  frameCount,
  frameTimes,
  hotspotFraction,
  hotspotPx,
  insideZone,
  jiffiesOf,
  maskableZone,
  rowImageFormat,
  safeStem,
  webManifest,
  webSetZone,
  webSnippet,
} from './image-export-plan';
import type { ImageExport, ImageZone } from './image-setup';

const zone = (patch: Partial<ImageZone> = {}): ImageZone => ({ id: 'z1', name: 'Logo', centre: { x: 50, y: 50 }, width: 100, height: 100, angle: 0, ...patch });
const exp = (patch: Partial<ImageExport> = {}): ImageExport => ({
  id: 'e1',
  name: 'app',
  format: 'ico',
  rows: [
    { size: 32, zone: 'z1', imageFormat: 'bmp' },
    { size: 16, zone: 'z1', imageFormat: 'bmp' },
  ],
  ...patch,
});

describe('what stops an export', () => {
  const clips = [{ name: 'spin', durationS: 2, loops: true }];

  it('lets an icon with rows and zones run', () => {
    expect(exportProblems(exp(), [zone()], clips)).toEqual([]);
  });

  it('refuses no rows, a zone that is gone (D3), and an animated format without a clip', () => {
    expect(exportProblems(exp({ rows: [] }), [zone()], clips)).toContain('noRows');
    expect(exportProblems(exp(), [], clips)).toContain('missingZone');
    expect(exportProblems(exp({ format: 'gif' }), [zone()], clips)).toContain('noClip');
  });

  it('refuses a clip the drawing does not have, and lets a still SVG run without one', () => {
    expect(exportProblems(exp({ format: 'gif', clip: 'gone' }), [zone()], clips)).toContain('unknownClip');
    expect(exportProblems(exp({ format: 'svg' }), [zone()], clips)).toEqual([]);
    expect(exportProblems(exp({ format: 'svg', clip: 'spin' }), [zone()], clips)).toEqual([]);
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
    const two = exp({ format: 'svg', rows: [{ size: 16, zone: 'z1' }, { size: 32, zone: 'z2' }] });
    expect(exportFileNames(two, 'logo', names)).toEqual(['logo-Logo.svg', 'logo-Mark.svg']);
  });

  it('keeps a name a file system takes', () => {
    expect(safeStem('a/b:c*')).toBe('abc');
    expect(safeStem('  ', 'icon')).toBe('icon');
  });
});

describe('the web set (D11)', () => {
  it('takes each size from its own row, else from the first row', () => {
    const two = exp({ rows: [{ size: 16, zone: 'z2' }, { size: 512, zone: 'z1' }] });
    expect(webSetZone(two, 512)).toBe('z1');
    expect(webSetZone(two, 180)).toBe('z2');
    expect(webSetZone(exp({ rows: [] }), 180)).toBeNull();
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
    expect(rowImageFormat('ico', { size: 32, zone: 'z1' })).toBe('bmp');
    expect(rowImageFormat('ico', { size: 256, zone: 'z1' })).toBe('png');
    expect(rowImageFormat('ico', { size: 256, zone: 'z1', imageFormat: 'bmp' })).toBe('bmp');
  });
});
