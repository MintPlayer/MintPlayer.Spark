import { lookOfCamera, lookOfView, NodeSource, unionBounds, type Bounds3, type Look, type Vec3, renderStill, type CutPlane, type HeightRange, type PlacedCamera, type Rgba, type SceneNode, type SceneSource, type StillPicture } from '@mintplayer/mercator-view3d';
import { MASKABLE_ROOM } from '../images/image-export-plan';
import type { ImageView, ScenePoint } from '../images/image-setup';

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

/** What there is to see. */
export interface PictureContent {
  readonly nodes: readonly SceneNode[];
  readonly sources?: readonly SceneSource[];
  /** The heights between these two are shown in colour. */
  readonly heights?: HeightRange | null;
  /** What these take away isn't seen. */
  readonly cut?: readonly CutPlane[];
}

function drawn(look: Look, background: string | null, { nodes, sources = [], heights = null, cut = [] }: PictureContent, { width, height }: PictureSize, signal?: AbortSignal): Promise<StillPicture> {
  return renderStill(
    {
      look,
      width,
      height,
      cut,
      points: 20_000_000,
      spacing: 1,
      pointSize: 2,
      heights,
      sources: [...nodes.map((node) => new NodeSource(node)), ...sources],
      background: background === null ? null : colorOf(background),
    },
    signal,
  );
}

/** A camera's picture. In a picture of another shape than its frame there is more to be seen beside the frame. */
export function pictureOf(camera: PlacedCamera, background: string | null, content: PictureContent, size: PictureSize, signal?: AbortSignal): Promise<StillPicture> {
  return drawn(lookOfCamera(camera, size, size.maskable === true ? MASKABLE_ROOM : 0), background, content, size, signal);
}

const vectorOf = ({ x, y, z }: ScenePoint): Vec3 => [x, y, z];

/** A picture of a view (D38), round everything that it sees: a cut takes something away, and doesn't move the rest. */
export function viewPictureOf({ direction, up, scale: whole, background }: Pick<ImageView, 'direction' | 'up' | 'scale' | 'background'>, content: PictureContent, size: PictureSize & { readonly shrunk?: number }, signal?: AbortSignal): Promise<StillPicture> {
  const scale = whole === null ? null : whole * (size.shrunk ?? 1);
  const boxes = [...content.nodes.map((node) => node.worldBounds()), ...(content.sources ?? []).map((source) => source.main?.() ?? source.bounds())];
  const bounds = boxes.reduce<Bounds3 | null>((all, box) => unionBounds(all, box), null) ?? { min: [-1, -1, -1], max: [1, 1, 1] };
  return drawn(lookOfView({ direction: vectorOf(direction), up: vectorOf(up) }, bounds, size, scale, size.maskable === true ? MASKABLE_ROOM : 0), background, content, size, signal);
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
