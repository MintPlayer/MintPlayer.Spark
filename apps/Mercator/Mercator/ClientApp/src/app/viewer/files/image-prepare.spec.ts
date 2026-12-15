import { describe, expect, it } from 'vitest';
import { findWorldFile, inspectImage, isWorldFileName, megabytesText, pictureToUpload, pngName, storageAfter } from './image-prepare';

/** A 24-bit BMP of invented pixels. */
function bmp24(width: number, height: number): Uint8Array {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const out = new Uint8Array(54 + stride * height);
  const dv = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, width, true);
  dv.setInt32(22, height, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  for (let i = 54; i < out.length; i++) out[i] = (i * 7) & 255;
  return out;
}

/** The start of a JPEG with a frame header (baseline) and nothing else: enough for its size. */
function jpegHeader(width: number, height: number): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}

const file = (name: string, bytes: Uint8Array | string): File => new File([bytes as BlobPart], name);

describe('names', () => {
  it('knows a world file by its extension', () => {
    expect(isWorldFileName('plan.tfw')).toBe(true);
    expect(isWorldFileName('PLAN.JGW')).toBe(true);
    expect(isWorldFileName('plan.wld')).toBe(true);
    expect(isWorldFileName('plan.tif')).toBe(false);
  });

  it('finds the world file of a picture, in any case, and not another picture\'s', () => {
    const companions = [file('other.tfw', '1'), file('PLAN.TFW', '2'), file('plan.wld', '3')];
    expect(findWorldFile('plan.tif', companions)?.name).toBe('PLAN.TFW');
    expect(findWorldFile('plan.jpg', companions)?.name).toBe('plan.wld');
    expect(findWorldFile('none.png', companions)).toBeNull();
  });

  it('names a converted picture', () => {
    expect(pngName('scan.bmp')).toBe('scan.png');
    expect(pngName('a.b.tif')).toBe('a.b.png');
    expect(pngName('noext')).toBe('noext.png');
  });
});

describe('storage', () => {
  it('adds a picture to what is used and says whether it fits', () => {
    expect(storageAfter(100, 500, 50)).toEqual({ after: 150, max: 500, fraction: 0.3, over: false });
    expect(storageAfter(480, 500, 50).over).toBe(true);
    expect(storageAfter(0, 0, 10).fraction).toBe(1);
  });

  it('writes bytes the way a user reads them', () => {
    expect(megabytesText(10)).toBe('1 KB');
    expect(megabytesText(340 * 1024)).toBe('340 KB');
    expect(megabytesText(12.4 * 1024 * 1024)).toBe('12 MB');
    expect(megabytesText(3.26 * 1024 * 1024)).toBe('3.3 MB');
  });
});

describe('inspectImage', () => {
  it('reads the size of a JPEG without decoding it and keeps it byte for byte', async () => {
    const jpeg = file('plan.jpg', jpegHeader(4000, 3000));
    const result = await inspectImage(jpeg);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.header.width).toBe(4000);
    expect(result.image.pixels).toBe(12_000_000);
    expect(result.image.megapixels).toBe(12);
    expect(result.image.willConvert).toBe(false);
    expect(result.image.storedName).toBe('plan.jpg');
    // Above about 10 megapixels the server cuts it.
    expect(result.image.cutBy).toBe('server');
    expect(result.image.acceptable).toBe(true);
    expect((await pictureToUpload(result.image)).blob).toBe(jpeg);
  });

  it('writes a BMP as PNG, without loss, under a new name', async () => {
    const result = await inspectImage(file('scan.bmp', bmp24(30, 20)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.willConvert).toBe(true);
    expect(result.image.storedName).toBe('scan.png');
    expect(result.image.cutBy).toBe('browser');
    const upload = await pictureToUpload(result.image);
    expect(upload.name).toBe('scan.png');
    const head = new Uint8Array(await upload.blob.slice(0, 8).arrayBuffer());
    expect([...head]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it('reads the world file chosen with the picture, and says when it cannot', async () => {
    const jpeg = file('plan.jpg', jpegHeader(100, 100));
    const good = await inspectImage(jpeg, [file('plan.jgw', '0.5\n0\n0\n-0.5\n150000\n170000\n')]);
    expect(good.ok && good.image.worldFile?.name).toBe('plan.jgw');
    expect(good.ok && good.image.worldFile?.parsed.a).toBe(0.5);
    const bad = await inspectImage(jpeg, [file('plan.jgw', 'not numbers')]);
    expect(bad.ok && bad.image.worldFile).toBeNull();
    expect(bad.ok && bad.image.warnings).toContain('worldFileUnreadable');
  });

  it('refuses what is not a picture, in plain terms', async () => {
    const result = await inspectImage(file('notes.txt', 'hello there, this is text'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('notPicture');
  });

  it('does not accept more than the server takes', async () => {
    const result = await inspectImage(file('huge.jpg', jpegHeader(65000, 20000)));
    expect(result.ok && result.image.warnings).toContain('tooManyPixels');
    expect(result.ok && result.image.acceptable).toBe(false);
  });
});
