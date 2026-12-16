// The clips of a drawing (D16, D17): new, rename, delete, duration and loop, on the plain list the header's `animationClips` holds.

export interface ClipData {
  id: number;
  name: string;
  duration: number;
  loops: boolean;
}

export type ClipChange =
  | { readonly kind: 'new'; readonly name: string }
  | { readonly kind: 'rename'; readonly id: number; readonly name: string }
  | { readonly kind: 'delete'; readonly id: number }
  | { readonly kind: 'duration'; readonly id: number; readonly duration: number }
  | { readonly kind: 'loops'; readonly id: number; readonly loops: boolean };

export type ClipRefusal = 'empty' | 'duplicate' | 'unknown' | 'duration';

/** The longest a clip may be, in seconds: a clip is an icon's or a cursor's motion. */
export const LONGEST_CLIP = 600;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The list after the change, with the id of a new clip, or why it cannot be. */
export function changedClips(clips: readonly ClipData[], change: ClipChange): { clips: ClipData[]; id: number | null } | { refused: ClipRefusal } {
  const list = clips.map((clip) => ({ ...clip }));
  if (change.kind === 'new') {
    const name = change.name.trim();
    if (name === '') return { refused: 'empty' };
    if (list.some((clip) => same(clip.name, name))) return { refused: 'duplicate' };
    const id = list.reduce((top, clip) => Math.max(top, clip.id), 0) + 1;
    list.push({ id, name, duration: 1, loops: true });
    return { clips: list, id };
  }
  const found = list.find((clip) => clip.id === change.id);
  if (found === undefined) return { refused: 'unknown' };
  switch (change.kind) {
    case 'rename': {
      const name = change.name.trim();
      if (name === '') return { refused: 'empty' };
      if (list.some((clip) => clip !== found && same(clip.name, name))) return { refused: 'duplicate' };
      found.name = name;
      return { clips: list, id: found.id };
    }
    case 'delete':
      return { clips: list.filter((clip) => clip !== found), id: null };
    case 'duration':
      if (!(change.duration > 0) || change.duration > LONGEST_CLIP) return { refused: 'duration' };
      found.duration = Math.round(change.duration * 1000) / 1000;
      return { clips: list, id: found.id };
    case 'loops':
      found.loops = change.loops;
      return { clips: list, id: found.id };
  }
}

/** A name for a new clip that no clip has: "Clip 1", "Clip 2"... */
export function freshClipName(clips: readonly ClipData[], stem: string): string {
  for (let n = 1; ; n++) if (!clips.some((clip) => same(clip.name, `${stem} ${n}`))) return `${stem} ${n}`;
}
