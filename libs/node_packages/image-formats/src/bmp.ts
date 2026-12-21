import type { Rgba } from './png.js';

/**
 * A BMP file of its own: a 14-byte file header, an information header, then the rows from the bottom up. (In an icon the same rows stand
 * without the file header and with a mask behind them: `encodeDib`.) An image without transparency gets the plain form that every program
 * reads: 24 bits, BGR, rows padded to 4 bytes. One with transparency gets 32 bits and a V4 header that says where the alpha is; a
 * program that doesn't know that header shows the colours.
 */
export function encodeBmp({ width, height, data }: Rgba, dotsPerInch = 96): Uint8Array {
  let clear = false;
  for (let i = 3; i < width * height * 4 && !clear; i += 4) clear = data[i] !== 255;
  const header = clear ? 108 : 40;
  const [bytes, stride] = clear ? [4, width * 4] : [3, Math.ceil((width * 3) / 4) * 4];
  const start = 14 + header;
  const out = new Uint8Array(start + stride * height);
  const view = new DataView(out.buffer);
  const perMetre = Math.round(dotsPerInch / 0.0254);
  out[0] = 0x42;
  out[1] = 0x4d;
  view.setUint32(2, out.length, true);
  view.setUint32(10, start, true);
  view.setUint32(14, header, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bytes * 8, true);
  view.setUint32(34, stride * height, true);
  view.setInt32(38, perMetre, true);
  view.setInt32(42, perMetre, true);
  if (clear) {
    // Which bits are which: red, green, blue and alpha, and that the colours are sRGB.
    view.setUint32(30, 3, true);
    [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000, 0x73524742].forEach((v, i) => view.setUint32(54 + i * 4, v, true));
  }
  for (let y = 0; y < height; y++) {
    let o = start + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++, o += bytes) {
      const i = (y * width + x) * 4;
      out[o] = data[i + 2];
      out[o + 1] = data[i + 1];
      out[o + 2] = data[i];
      if (clear) out[o + 3] = data[i + 3];
    }
  }
  return out;
}
