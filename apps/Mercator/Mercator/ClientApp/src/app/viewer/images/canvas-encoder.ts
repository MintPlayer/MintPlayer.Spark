import type { Rgba } from '@mintplayer/image-formats';

/** An image as a file that the browser itself can write: JPEG in every browser, WebP in some. `quality` is from 0 to 1. */
export async function encodeOnCanvas(image: Rgba, type: 'image/jpeg' | 'image/webp', quality: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('No canvas to make the image with.');
  context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  const blob = await canvas.convertToBlob({ type, quality });
  // A browser gives a PNG for a type that it can't write.
  if (blob.type !== type) throw new Error(`The browser cannot encode ${type}.`);
  return new Uint8Array(await blob.arrayBuffer());
}
