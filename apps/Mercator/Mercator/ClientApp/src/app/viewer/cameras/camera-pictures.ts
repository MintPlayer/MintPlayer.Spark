import { lookOfCamera, NodeSource, renderStill, type PlacedCamera, type Rgba, type SceneNode, type StillPicture } from '@mintplayer/mercator-view3d';
import { MASKABLE_ROOM } from '../images/image-export-plan';

/** `#rrggbb` as the renderer takes it. */
export function colorOf(hex: string): Rgba {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255, 1];
}

export interface PictureSize {
  readonly width: number;
  readonly height: number;
  /** With the room round it that a launcher cuts off. */
  readonly maskable?: boolean;
}

/** A camera's picture of these nodes. In a picture of another shape than its frame there is more to be seen beside the frame. */
export function pictureOf(camera: PlacedCamera, background: string | null, nodes: readonly SceneNode[], { width, height, maskable = false }: PictureSize, signal?: AbortSignal): Promise<StillPicture> {
  return renderStill(
    {
      look: lookOfCamera(camera, { width, height }, maskable ? MASKABLE_ROOM : 0),
      width,
      height,
      cut: [],
      points: 20_000_000,
      spacing: 1,
      pointSize: 2,
      sources: nodes.map((node) => new NodeSource(node)),
      background: background === null ? null : colorOf(background),
    },
    signal,
  );
}

/** The picture as a PNG file. */
export async function pngOf({ width, height, data }: StillPicture): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('No canvas to make the picture with.');
  context.putImageData(new ImageData(data, width, height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob === null ? reject(new Error('The canvas gave no image.')) : resolve(blob)), 'image/png'));
}
