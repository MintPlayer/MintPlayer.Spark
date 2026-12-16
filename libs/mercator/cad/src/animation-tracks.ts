import { AnimationProperty } from './generated/animation';
import type { AnimationTrack } from './generated/animation';
import type { Similarity } from './transform';

// R2 (docs/mercator_image_icon_export_PRD.md): an animation follows its shape. When `transformEntity` moves, turns, scales or mirrors
// an entity, it calls this with the same similarity, so the tracks keep meaning the same motion of the same shape. This module is
// apart from animation.ts (which evaluates frames with transformEntity) so the two do not import each other.
//
// What a similarity does to each kind of track:
// - a base point is a point of the shape's rest pose: it goes through the similarity;
// - a move vector and a vertex offset are vectors: the linear part (turn, scale, mirror) alone, no translation;
// - a rotation's angle changes sign under a mirror (a counter-clockwise turn is clockwise in the mirror image);
// - a scale factor, a colour and an opacity do not change.

/** The tracks (of an entity's or a layer's animation) after the shape went through `m`, in place. */
export function transformTracks(tracks: readonly AnimationTrack[], m: Similarity): void {
  const [a, b, c, d, e, f] = m;
  const mirrored = a * d - b * c < 0;
  for (const track of tracks) {
    const x = track.baseX;
    const y = track.baseY;
    track.baseX = a * x + c * y + e;
    track.baseY = b * x + d * y + f;
    for (const key of track.keys) {
      const values = key.values;
      if (track.property === AnimationProperty.Move || track.property === AnimationProperty.Vertex) {
        const dx = values[0] ?? 0;
        const dy = values[1] ?? 0;
        values[0] = a * dx + c * dy;
        values[1] = b * dx + d * dy;
      } else if (track.property === AnimationProperty.Rotate && mirrored) {
        values[0] = -(values[0] ?? 0);
      }
    }
  }
}
