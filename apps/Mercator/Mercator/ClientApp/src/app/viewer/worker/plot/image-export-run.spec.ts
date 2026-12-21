import { decodeAni, decodeIcon, decodePng } from '@mintplayer/image-formats';
import { animationClip, animationKey, animationTrack, AnimationProperty, EntityAnimation, Color } from '@mintplayer/mercator-cad';
import { createFontSet } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { invented, line } from '../../../../../../../../../libs/mercator/plot/src/testing/invented';
import { diskLoader } from '../../../repo-files-test-kit';
import { bytesOf } from '../../images/image-export-delivery';
import { imagesOf } from '../../images/image-export-plan';
import type { CameraPicture, ImageExportJob } from '../../images/image-export-types';
import { ImageJobError } from '../../images/image-files';
import type { ImageExport, ImageZone } from '../../images/image-setup';
import { previewImageExport, runImageExport } from './image-export-run';
import { hostOf } from './plot-test-kit';

// The export in the worker, from a drawing the way the worker holds it (docs/mercator_image_icon_export_PRD.md D3, D5, D7, D11, D12, D18):
// every writer's file read back with the library's own reader. The canvases are recorders that draw nothing, so these tests are about the
// files, their sizes, their names and their frames; the pixels are the plot library's own tests'.

class Recorder {
  globalAlpha = 1;
  fillStyle: unknown = '';
  strokeStyle: unknown = '';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  lineDashOffset = 0;
  constructor(readonly width: number, readonly height: number) {}
  getImageData(_x: number, _y: number, w: number, h: number): { data: Uint8ClampedArray } {
    const data = new Uint8ClampedArray(w * h * 4);
    // One opaque red pixel in the corner, so that an image is not all alpha 0.
    data.set([255, 0, 0, 255], 0);
    return { data };
  }
  setTransform(): void {}
  fillRect(): void {}
  stroke(): void {}
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  arc(): void {}
  closePath(): void {}
  fill(): void {}
  clip(): void {}
  transform(): void {}
  drawImage(): void {}
  setLineDash(): void {}
}
const createCanvas = (w: number, h: number) => {
  const r = new Recorder(w, h);
  return { getContext: () => r };
};

const zone = (id = 'z1', patch: Partial<ImageZone> = {}): ImageZone => ({ id, name: id, centre: { x: 50, y: 50 }, width: 100, height: 100, angle: 0, ...patch });

function drawing(animate = false) {
  const d = invented();
  const shape = line(10, 10, 90, 90);
  shape.color = Color.fromIndex(1);
  if (animate) {
    d.document.header.animationClips = [animationClip(1, 'spin', 2, true)];
    const animation = new EntityAnimation();
    animation.tracks = [
      animationTrack(1, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [10, 0, 0])]),
      animationTrack(1, AnimationProperty.Colour, [animationKey(0, [255, 0, 0]), animationKey(2, [0, 0, 255])]),
    ];
    shape.animation = animation;
  }
  d.add(shape);
  return hostOf(d, 10);
}

const hooks = () => ({ signal: new AbortController().signal, fonts: createFontSet(diskLoader), createCanvas });
const exp = (patch: Partial<ImageExport> = {}): ImageExport => ({
  id: 'e1',
  name: 'app',
  format: 'ico',
  rows: [
    { width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' },
    { width: 32, height: 32, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' },
    { width: 256, height: 256, source: { kind: 'zone', id: 'z1' }, imageFormat: 'png' },
  ],
  ...patch,
});
const job = (patch: Partial<ImageExport> = {}, zones: ImageZone[] = [zone()]): ImageExportJob => ({ export: exp(patch), zones, cameras: [], pictures: [], stem: 'app', wasmUrl: null });
const bytes = (file: { blob: Blob }): Promise<Uint8Array> => bytesOf(file.blob);
const text = async (file: { blob: Blob }): Promise<string> => new TextDecoder().decode(await bytes(file));

describe('an icon, a cursor and PNGs', () => {
  it('writes one ICO with an image per row, smallest first, each in its own format (D12)', async () => {
    const { files } = await runImageExport(drawing(), job(), hooks());
    expect(files.map((f) => f.name)).toEqual(['app.ico']);
    const icon = decodeIcon(await bytes(files[0]));
    expect(icon.kind).toBe('ico');
    expect(icon.entries.map((e) => [e.width, e.height, e.encoding])).toEqual([
      [16, 16, 'bmp'],
      [32, 32, 'bmp'],
      [256, 256, 'png'],
    ]);
  });

  it('puts the hot spot in a cursor, scaled to each size (D7)', async () => {
    const { files } = await runImageExport(drawing(), job({ format: 'cur', hotspot: { x: 0.5, y: 0.25 } }), hooks());
    const cursor = decodeIcon(await bytes(files[0]));
    expect(cursor.kind).toBe('cur');
    expect(cursor.entries.map((e) => e.hotspot)).toEqual([
      { x: 8, y: 4 },
      { x: 16, y: 8 },
      { x: 128, y: 64 },
    ]);
  });

  it('makes a PNG per row, named by its size, at exactly that size and with an alpha channel', async () => {
    const { files } = await runImageExport(drawing(), job({ format: 'png', rows: [{ width: 24, height: 24, source: { kind: 'zone', id: 'z1' } }, { width: 64, height: 64, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    expect(files.map((f) => f.name)).toEqual(['app-24.png', 'app-64.png']);
    const small = decodePng(await bytes(files[0]));
    expect([small.width, small.height]).toEqual([24, 24]);
    expect(Array.from(small.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
  });

  it('makes each row from its own zone (several zones in one icon, #850)', async () => {
    const seen: number[] = [];
    const turned = (w: number, h: number) => {
      seen.push(w);
      return createCanvas(w, h);
    };
    const two = job({ rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }, { width: 32, height: 32, source: { kind: 'zone', id: 'z2' }, imageFormat: 'bmp' }] }, [zone('z1'), zone('z2', { width: 40, height: 40 })]);
    await runImageExport(drawing(), two, { ...hooks(), createCanvas: turned });
    expect(seen).toEqual([16, 32]);
  });

  it('refuses to run when a row\'s zone is gone, naming the reason (D3)', async () => {
    await expect(runImageExport(drawing(), job({}, []), hooks())).rejects.toMatchObject({ reason: 'missingZone' });
    await expect(runImageExport(drawing(), job({ rows: [] }), hooks())).rejects.toBeInstanceOf(ImageJobError);
  });

  it('stops when it is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runImageExport(drawing(), job(), { ...hooks(), signal: controller.signal })).rejects.toBeDefined();
  });

  it('reports its progress up to the end', async () => {
    const steps: number[] = [];
    await runImageExport(drawing(), job(), { ...hooks(), progress: (p) => steps.push(p.fraction) });
    expect(steps[0]).toBeCloseTo(1 / 3);
    expect(steps.at(-1)).toBe(1);
  });
});

describe('images of cameras beside those of zones (3D views PRD D8)', () => {
  /** The page's picture: one colour, half of it to be seen through. */
  const picture = (width: number, height: number, maskable = false): CameraPicture => ({ camera: 'c1', width, height, maskable, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => [0, 0, 255, 128][i % 4]) });
  const of3d = (width: number, height: number) => ({ width, height, source: { kind: 'camera', id: 'c1' } }) as const;
  const withCamera = (patch: Partial<ImageExport>, pictures: CameraPicture[]): ImageExportJob => ({ ...job(patch), cameras: [{ id: 'c1', name: 'Front' }], pictures });

  it('writes the picture that the page made as it is, and the zone from the drawing', async () => {
    const mixed = withCamera({ format: 'png', rows: [{ width: 24, height: 24, source: { kind: 'zone', id: 'z1' } }, of3d(40, 20)] }, [picture(40, 20)]);
    const { files } = await runImageExport(drawing(), mixed, hooks());
    expect(files.map(({ name }) => name)).toEqual(['app-z1-24.png', 'app-Front-40x20.png']);
    const image = decodePng(await bytes(files[1]));
    expect([image.width, image.height, ...image.data.slice(0, 4)]).toEqual([40, 20, 0, 0, 255, 128]);
  });

  it('puts the background behind a JPEG, which has no alpha', async () => {
    const seen: number[][] = [];
    const jpeg = async (image: { data: Uint8ClampedArray | Uint8Array }) => {
      seen.push([...image.data.slice(0, 4)]);
      return new Uint8Array([0xff, 0xd8]);
    };
    for (const matte of [null, '#000000']) await runImageExport(drawing(), withCamera({ format: 'jpeg', matte, rows: [of3d(4, 4)] }, [picture(4, 4)]), { ...hooks(), jpeg });
    expect(seen).toEqual([
      [127, 127, 255, 255],
      [0, 0, 128, 255],
    ]);
  });

  it('writes a BMP', async () => {
    const { files } = await runImageExport(drawing(), withCamera({ format: 'bmp', rows: [of3d(4, 2)] }, [picture(4, 2)]), hooks());
    const bmp = await bytes(files[0]);
    expect(files[0].name).toBe('app-4x2.bmp');
    expect(String.fromCharCode(bmp[0], bmp[1])).toBe('BM');
  });

  it('refuses a camera that is gone', async () => {
    const gone = { ...withCamera({ format: 'png', rows: [of3d(4, 2)] }, []), cameras: [] };
    await expect(runImageExport(drawing(), gone, hooks())).rejects.toMatchObject({ reason: 'missingCamera' });
  });
});

describe('the web set (D11)', () => {
  it('makes the files a site needs, the manifest and the lines to paste', async () => {
    const result = await runImageExport(drawing(), job({ format: 'webset', rows: [{ width: 512, height: 512, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    expect(result.files.map((f) => f.name)).toEqual(['favicon.ico', 'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'site.webmanifest']);
    expect(decodeIcon(await bytes(result.files[0])).entries.map((e) => e.width)).toEqual([16, 32, 48]);
    expect(decodePng(await bytes(result.files[2])).width).toBe(180);
    expect(decodePng(await bytes(result.files[5])).width).toBe(512);
    expect(JSON.parse(await text(result.files[6])).icons).toHaveLength(3);
    expect(result.snippet).toContain('apple-touch-icon');
    expect(await text(result.files[1])).toContain('<svg');
  });
});

describe('SVG and WebP stills', () => {
  it('writes a still SVG of the zone, transparent', async () => {
    const { files } = await runImageExport(drawing(), job({ format: 'svg', rows: [{ width: 32, height: 32, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    expect(files.map((f) => f.name)).toEqual(['app.svg']);
    const svg = await text(files[0]);
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('animate');
  });

  it('encodes a still WebP per row with the encoder it is given', async () => {
    const encoded: number[] = [];
    const webp = async (image: { width: number }) => {
      encoded.push(image.width);
      return new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    };
    const { files } = await runImageExport(drawing(), job({ format: 'webp', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }, { width: 48, height: 48, source: { kind: 'zone', id: 'z1' } }] }), { ...hooks(), webp });
    expect(files.map((f) => f.name)).toEqual(['app-16.webp', 'app-48.webp']);
    expect(encoded).toEqual([16, 48]);
  });
});

describe('a clip', () => {
  const clipJob = (patch: Partial<ImageExport> = {}): ImageExportJob => job({ clip: 'spin', fps: 4, ...patch });

  it('makes an animated cursor with a frame per 1/fps, each frame a cursor with the export\'s rows, at the right rate', async () => {
    const { files } = await runImageExport(drawing(true), clipJob({ format: 'ani', hotspot: { x: 0, y: 0 }, rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }, { width: 32, height: 32, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }] }), hooks());
    expect(files.map((f) => f.name)).toEqual(['app.ani']);
    const ani = decodeAni(await bytes(files[0]));
    // 2 s at 4 fps, looping: 8 frames, 15 jiffies (a quarter of a second) each.
    expect(ani.frames).toHaveLength(8);
    expect(ani.jiffies.every((j) => j === 15)).toBe(true);
    expect(decodeIcon(ani.frames[0]).entries.map((e) => e.width)).toEqual([16, 32]);
  });

  it('makes an APNG per row with the clip\'s frames and a loop that is forever', async () => {
    const { files } = await runImageExport(drawing(true), clipJob({ format: 'apng', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    const png = await bytes(files[0]);
    const at = findChunk(png, 'acTL')!;
    const view = new DataView(png.buffer, png.byteOffset + at + 8);
    expect(view.getUint32(0)).toBe(8);
    expect(view.getUint32(4)).toBe(0);
  });

  it('makes a GIF with the matte it is given', async () => {
    const { files } = await runImageExport(drawing(true), clipJob({ format: 'gif', matte: '#101010', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    expect(files.map((f) => f.name)).toEqual(['app-16.gif']);
    expect(new TextDecoder().decode((await bytes(files[0])).slice(0, 6))).toBe('GIF89a');
  });

  it('refuses an animated format without its clip', async () => {
    await expect(runImageExport(drawing(true), job({ format: 'gif', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }] }), hooks())).rejects.toMatchObject({ reason: 'noClip' });
    await expect(runImageExport(drawing(true), clipJob({ format: 'gif', clip: 'gone' }), hooks())).rejects.toMatchObject({ reason: 'noClip' });
  });

  it('refuses frames that are more than an export can hold', async () => {
    await expect(runImageExport(drawing(true), clipJob({ format: 'apng', fps: 120, rows: [{ width: 1024, height: 1024, source: { kind: 'zone', id: 'z1' } }] }), hooks())).rejects.toMatchObject({ reason: 'tooLarge' });
  });

  it('writes an animated SVG: each kind of track an element of its own in the shape\'s group', async () => {
    const { files } = await runImageExport(drawing(true), clipJob({ format: 'svg', rows: [{ width: 32, height: 32, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    const svg = await text(files[0]);
    expect(svg).toContain('<animateTransform attributeName="transform" type="translate"');
    expect(svg).toContain('attributeName="stroke"');
    expect(svg).toContain('calcMode="spline"');
    expect(svg).toContain('dur="2s"');
  });
});

describe('the preview', () => {
  it('draws every row at its size, as a PNG', async () => {
    const { rows, fps } = await previewImageExport(drawing(), job(), hooks());
    expect(rows.map((r) => r.width)).toEqual([16, 32, 256]);
    expect(rows.every((r) => r.frames.length === 1)).toBe(true);
    expect(fps).toBeNull();
    expect(decodePng(await bytes({ blob: rows[0].frames[0] })).width).toBe(16);
  });

  it('shows a clip\'s frames, at the export\'s rate', async () => {
    const { rows, fps } = await previewImageExport(drawing(true), job({ clip: 'spin', fps: 4, format: 'gif', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }] }), hooks());
    expect(rows[0].frames).toHaveLength(8);
    expect(fps).toBe(4);
  });

  it('shows the web set at its sizes', () => {
    expect(imagesOf(exp({ format: 'webset', rows: [{ width: 512, height: 512, source: { kind: 'zone', id: 'z1' } }] })).map((r) => r.width)).toEqual([16, 32, 48, 180, 192, 512]);
  });
});

/** The offset of a PNG chunk's length field, or null. */
function findChunk(png: Uint8Array, type: string): number | null {
  let at = 8;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  while (at + 8 <= png.length) {
    const length = view.getUint32(at);
    if (String.fromCharCode(...png.slice(at + 4, at + 8)) === type) return at;
    at += 12 + length;
  }
  return null;
}
