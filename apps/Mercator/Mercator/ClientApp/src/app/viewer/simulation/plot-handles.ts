// What the user can take hold of on an instrument's picture (docs/mercator_simulation_PRD.md D33): each channel's ground at the left, the trigger's level at
// the right, and the cursors. Where they stand and which one is taken, apart from the canvas that draws them.

export interface PlotHandle {
  readonly id: string;
  /** `ground` and `level` are marks beside the picture; `across` is an upright line that goes from left to right, `up` a level one that goes up and down. */
  readonly kind: 'ground' | 'level' | 'across' | 'up';
  /** From 0, at the left or at the bottom, to 1. Outside of that it stands at the edge. */
  readonly at: number;
  /** What is written beside it. */
  readonly text: string;
  /** The trace whose colour it has; null for none. */
  readonly slot: number | null;
}

/** The part of the canvas that has the traces, in pixels. */
export interface PlotFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const SCALE = 52;
const BOTTOM = 20;
const EDGE = 8;
/** The room of one ground symbol: they stand beside each other, or those on one height would cover each other. */
export const GROUND_ROOM = 16;
const LEVEL_ROOM = 14;

export function frameOf(handles: readonly PlotHandle[], width: number, height: number): PlotFrame {
  const left = SCALE + GROUND_ROOM * handles.filter(({ kind }) => kind === 'ground').length;
  const right = handles.some(({ kind }) => kind === 'level') ? LEVEL_ROOM : EDGE;
  return { left, top: EDGE, width: Math.max(1, width - left - right), height: Math.max(1, height - BOTTOM - EDGE) };
}

const inside = (share: number): number => Math.max(0, Math.min(1, share));
/** Whether it goes from left to right; the others go up and down. */
export const goesAcross = ({ kind }: PlotHandle): boolean => kind === 'across';

/** Where a mark or a line stands: a mark's middle, or the line's own x or y with the picture's middle for the other. */
export function placeOf(handle: PlotHandle, handles: readonly PlotHandle[], frame: PlotFrame): readonly [x: number, y: number] {
  if (handle.kind === 'across') return [frame.left + inside(handle.at) * frame.width, frame.top + frame.height / 2];
  const y = frame.top + (1 - inside(handle.at)) * frame.height;
  if (handle.kind === 'ground') return [GROUND_ROOM * (handles.filter(({ kind }) => kind === 'ground').indexOf(handle) + 0.5), y];
  return [handle.kind === 'level' ? frame.left + frame.width + LEVEL_ROOM / 2 : frame.left + frame.width / 2, y];
}

/** The one that a press at a place takes: a mark before a line, and the nearest. A finger reaches further than a mouse. */
export function handleAt(handles: readonly PlotHandle[], frame: PlotFrame, x: number, y: number, finger: boolean): PlotHandle | null {
  const within = x >= frame.left && x <= frame.left + frame.width && y >= frame.top && y <= frame.top + frame.height;
  const far = (handle: PlotHandle): number => {
    const [hx, hy] = placeOf(handle, handles, frame);
    if (handle.kind === 'across') return within ? Math.abs(x - hx) : Infinity;
    if (handle.kind === 'up') return within ? Math.abs(y - hy) : Infinity;
    return Math.hypot(x - hx, y - hy);
  };
  const nearest = (among: readonly PlotHandle[], reach: number): PlotHandle | null => {
    let best: PlotHandle | null = null;
    let least = reach;
    for (const handle of among) {
      const distance = far(handle);
      if (distance <= least) [best, least] = [handle, distance];
    }
    return best;
  };
  const isMark = ({ kind }: PlotHandle): boolean => kind === 'ground' || kind === 'level';
  return nearest(handles.filter(isMark), finger ? 24 : 11) ?? nearest(handles.filter((handle) => !isMark(handle)), finger ? 18 : 6);
}

/** Where a place on the canvas is along a handle's way, from 0 to 1. */
export function shareAt(handle: PlotHandle, frame: PlotFrame, x: number, y: number): number {
  return goesAcross(handle) ? (x - frame.left) / frame.width : 1 - (y - frame.top) / frame.height;
}

/** What the wheel turns at a place: the time below the picture, or the scale at its left with the ground that stands there. Null over the traces, where it scrolls. */
export function knobAt(handles: readonly PlotHandle[], frame: PlotFrame, x: number, y: number): { readonly turns: 'time' | 'scale'; readonly ground: string | null } | null {
  if (y > frame.top + frame.height) return { turns: 'time', ground: null };
  if (x >= frame.left) return null;
  return { turns: 'scale', ground: handles.filter(({ kind }) => kind === 'ground')[Math.floor(x / GROUND_ROOM)]?.id ?? null };
}

/** Two upright cursors and two level ones. */
export interface Cursors {
  readonly across: readonly [number, number];
  readonly up: readonly [number, number];
}

/** The cursors with one of them moved: `x1`, `x2`, `y1` or `y2`. */
export function withCursor(cursors: Cursors, id: string, at: number): Cursors {
  const moved = ([first, second]: readonly [number, number]): readonly [number, number] => (id.endsWith('1') ? [at, second] : [first, at]);
  return id.startsWith('x') ? { ...cursors, across: moved(cursors.across) } : { ...cursors, up: moved(cursors.up) };
}

/** The cursors as handles, each with what it reads. */
export function cursorHandles(across: readonly [number, number], up: readonly [number, number] | null, slot: number | null, readX: (at: number) => string, readY: (at: number) => string): PlotHandle[] {
  return [
    ...across.map((at, i): PlotHandle => ({ id: `x${i + 1}`, kind: 'across', at, text: `X${i + 1} ${readX(at)}`, slot: null })),
    ...(up ?? []).map((at, i): PlotHandle => ({ id: `y${i + 1}`, kind: 'up', at, text: `Y${i + 1} ${readY(at)}`, slot })),
  ];
}
