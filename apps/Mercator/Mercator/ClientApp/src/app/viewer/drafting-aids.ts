import { toRadians, type AngleUnit } from '@mintplayer/mercator-core';
import { ALL_SNAPS, DEFAULT_INPUT, type InputSettings, type SnapKind } from '@mintplayer/mercator-snap';

/**
 * The status bar's drafting toggles and their settings (PRD §5.39). AutoCAD keeps them in the user's profile, not the
 * drawing, so they live in the browser (`localStorage`); a server-side user setting is open.
 */
export interface DraftingAids {
  grid: boolean;
  snap: boolean;
  ortho: boolean;
  polar: boolean;
  osnap: boolean;
  otrack: boolean;
  dyn: boolean;
  /** "Confirm a point on a shape" (point-on-shape PRD D6): a click on a shape holds the point for the panel. */
  confirm: boolean;
  /**
   * Point confirmation, Pythagoras' Puntbevestiging (docs/mercator_point_confirmation_PRD.md D7): a click on a free spot asks for
   * its coordinates. `confirm` is about a click on a shape.
   */
  coords: boolean;
  /**
   * AROUND (annotation PRD D47): a sheet shows the shapes around its page and its views too, on white, with the page as a
   * frame, as Pythagoras shows a page over its drawing. Off, the grey around the sheet and each view clipped to its frame.
   */
  around: boolean;
  /** Page frames on Model (#850 D10): a frame per plot sheet view and image zone. */
  frames: boolean;
  /** The polar step, in the readout's unit. */
  polarStep: number;
  gridSpacing: number;
  snapSpacing: number;
  /** The running object snaps, EXT and PAR among them. */
  kinds: SnapKind[];
}

/** The toggles, in the status bar's order, with their function keys. */
export const AID_TOGGLES = [
  { id: 'grid', key: 'F7', label: 'app.aidGrid' },
  { id: 'snap', key: 'F9', label: 'app.aidSnap' },
  { id: 'ortho', key: 'F8', label: 'app.aidOrtho' },
  { id: 'polar', key: 'F10', label: 'app.aidPolar' },
  { id: 'osnap', key: 'F3', label: 'app.aidOsnap' },
  { id: 'otrack', key: 'F11', label: 'app.aidOtrack' },
  { id: 'dyn', key: 'F12', label: 'app.aidDyn' },
  { id: 'coords', key: '', label: 'app.aidCoords' },
  { id: 'around', key: '', label: 'app.aidAround' },
  { id: 'frames', key: '', label: 'app.aidFrames' },
] as const;

export type AidToggle = (typeof AID_TOGGLES)[number]['id'];

/**
 * LINK (D11, §5.42): snapping to a vertex shares its node; off, it copies the coordinate. Unlike the others it is no
 * browser setting: the mode is stored in the drawing (an XRecord of its head), and a drawing without one takes the
 * user's default, which the server keeps (`MercatorUserSettings`).
 */
export const LINK_TOGGLE = { id: 'link', key: 'F4', label: 'app.aidLink' } as const;

/** The kinds of the settings' list: what the index finds, plus the two tracked ones. */
export const AID_KINDS: readonly SnapKind[] = [...ALL_SNAPS, 'extension', 'parallel'];

export const DEFAULT_AIDS: DraftingAids = {
  grid: false,
  snap: false,
  ortho: false,
  polar: false,
  osnap: true,
  otrack: false,
  dyn: false,
  confirm: true,
  coords: false,
  around: false,
  frames: false,
  polarStep: 45,
  gridSpacing: 10,
  snapSpacing: 10,
  // Perpendicular, tangent and nearest are off by default in AutoCAD's own list too.
  kinds: ['endpoint', 'midpoint', 'center', 'quadrant', 'node', 'insertion', 'intersection', 'extension', 'parallel'],
};

const STORAGE_KEY = 'mercator.drafting';

export function loadAids(): DraftingAids {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<DraftingAids> | null;
    if (stored === null || typeof stored !== 'object') return DEFAULT_AIDS;
    const kinds = Array.isArray(stored.kinds) ? stored.kinds.filter((k): k is SnapKind => AID_KINDS.includes(k)) : DEFAULT_AIDS.kinds;
    const number = (value: unknown, fallback: number): number => (typeof value === 'number' && value > 0 ? value : fallback);
    const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);
    return {
      grid: flag(stored.grid, DEFAULT_AIDS.grid),
      snap: flag(stored.snap, DEFAULT_AIDS.snap),
      ortho: flag(stored.ortho, DEFAULT_AIDS.ortho),
      polar: flag(stored.polar, DEFAULT_AIDS.polar) && !flag(stored.ortho, false),
      osnap: flag(stored.osnap, DEFAULT_AIDS.osnap),
      otrack: flag(stored.otrack, DEFAULT_AIDS.otrack),
      dyn: flag(stored.dyn, DEFAULT_AIDS.dyn),
      confirm: flag(stored.confirm, DEFAULT_AIDS.confirm),
      coords: flag(stored.coords, DEFAULT_AIDS.coords),
      around: flag(stored.around, DEFAULT_AIDS.around),
      frames: flag(stored.frames, DEFAULT_AIDS.frames),
      polarStep: number(stored.polarStep, DEFAULT_AIDS.polarStep),
      gridSpacing: number(stored.gridSpacing, DEFAULT_AIDS.gridSpacing),
      snapSpacing: number(stored.snapSpacing, DEFAULT_AIDS.snapSpacing),
      kinds,
    };
  } catch {
    return DEFAULT_AIDS;
  }
}

export function saveAids(aids: DraftingAids): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(aids));
  } catch {
    // Storage is full or off: the toggles last for the session.
  }
}

/** The page's toggles as the library's settings; the step is read in the readout's unit. */
export function inputSettings(aids: DraftingAids, unit: AngleUnit | 'dms'): InputSettings {
  return {
    ...DEFAULT_INPUT,
    ortho: aids.ortho,
    polar: aids.polar,
    increment: toRadians(aids.polarStep, unit === 'dms' ? 'deg' : unit),
    otrack: aids.otrack,
    extension: aids.kinds.includes('extension'),
    parallel: aids.kinds.includes('parallel'),
    gridSnap: aids.snap,
    confirm: aids.confirm,
    coords: aids.coords,
    snapSpacing: aids.snapSpacing,
  };
}
