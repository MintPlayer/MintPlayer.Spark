import { computed, signal } from '@angular/core';
import { MAX_CUT_PLANES, vec3Add, vec3Scale, type Cut, type Vec3 } from '@mintplayer/mercator-view3d';
import { CUT_PLANES, validateCuts, type SceneCut, type ScenePoint } from '../images/image-setup';

// The cuts of a 3D window (docs/mercator_3d_views_PRD.md D34). They are in the scene's millimetres, with heights as they are: a window that shows
// heights larger stretches them for its picture.

const pointOf = ([x, y, z]: Vec3): ScenePoint => ({ x, y, z });
const vectorOf = ({ x, y, z }: ScenePoint): Vec3 => [x, y, z];

/** A cut as a camera and the browser keep it. */
export function keptCut(cut: Cut): SceneCut {
  switch (cut.kind) {
    case 'plane':
      return { kind: 'plane', at: pointOf(cut.at), normal: pointOf(cut.normal) };
    case 'slice':
      return { kind: 'slice', at: pointOf(cut.at), normal: pointOf(cut.normal), thickness: cut.thickness };
    case 'box':
      return { kind: 'box', at: pointOf(cut.center), size: pointOf(cut.size), turn: cut.turn };
  }
}

export function cutOf({ kind, at, normal, thickness, size, turn }: SceneCut): Cut {
  if (kind === 'box') return { kind, center: vectorOf(at), size: vectorOf(size!), turn: turn ?? 0 };
  const plane = { at: vectorOf(at), normal: vectorOf(normal!) };
  return kind === 'slice' ? { kind, ...plane, thickness: thickness! } : { kind, ...plane };
}

export class SceneCuts {
  private readonly cuts = signal<readonly Cut[]>([]);
  private readonly picked = signal(-1);
  readonly all = this.cuts.asReadonly();
  /** Which one has its handles in the picture and its numbers under it; -1 for none. */
  readonly chosen = computed(() => (this.picked() < this.cuts().length ? this.picked() : -1));
  readonly cut = computed<Cut | null>(() => this.cuts()[this.chosen()] ?? null);
  /** The scene is shown whole for a moment. The cuts are kept. */
  readonly off = signal(false);
  /** The next click on a face puts a plane on it. */
  readonly waiting = signal(false);
  readonly active = computed<readonly Cut[]>(() => (this.off() ? [] : this.cuts()));

  /** Whether a picture takes one more of this kind. */
  room(kind: Cut['kind']): boolean {
    return this.cuts().reduce((planes, one) => planes + CUT_PLANES[one.kind], CUT_PLANES[kind]) <= MAX_CUT_PLANES;
  }

  add(cut: Cut): void {
    this.waiting.set(false);
    if (!this.room(cut.kind)) return;
    this.off.set(false);
    this.cuts.update((now) => [...now, cut]);
    this.picked.set(this.cuts().length - 1);
  }

  /** The chosen one gets another place, direction or size. */
  change(cut: Cut): void {
    const at = this.chosen();
    this.cuts.update((now) => now.map((one, i) => (i === at ? cut : one)));
  }

  remove(): void {
    const at = this.chosen();
    this.cuts.update((now) => now.filter((_, i) => i !== at));
    this.picked.set(this.cuts().length - 1);
  }

  /** The handles of one, or of none when it had them. */
  choose(at: number): void {
    this.off.set(false);
    this.picked.set(this.chosen() === at ? -1 : at);
  }

  /** Those of a camera, or of the window as it was. */
  show(cuts: readonly Cut[], off = false): void {
    this.cuts.set(cuts);
    this.picked.set(-1);
    this.off.set(off);
    this.waiting.set(false);
  }

  /** What is shown already was changed elsewhere, by an undo or in a form: the one in hand stays in hand, and what is off stays off. */
  follow(cuts: readonly Cut[]): void {
    if (JSON.stringify(cuts) !== JSON.stringify(this.cuts())) this.cuts.set(cuts);
  }
}

// ---- as they read in a window ----

/** So many millimetres in one of the units that a window shows lengths in, and what the scene's 0 is in those. */
export interface SceneMeasure {
  readonly unit: number;
  readonly origin: Vec3;
}

export const MILLIMETRES: SceneMeasure = { unit: 1, origin: [0, 0, 0] };

const UNIT_NAMES: ReadonlyMap<number, string> = new Map([
  [1, 'mm'],
  [10, 'cm'],
  [1000, 'm'],
  [25.4, 'in'],
  [304.8, 'ft'],
]);

/** Empty for a unit that has no short name here. */
export const unitName = ({ unit }: SceneMeasure): string => UNIT_NAMES.get(unit) ?? '';

const scaled = (cut: Cut, times: number): Cut => {
  if (cut.kind === 'box') return { ...cut, center: vec3Scale(cut.center, times), size: vec3Scale(cut.size, times) };
  const at = vec3Scale(cut.at, times);
  return cut.kind === 'slice' ? { ...cut, at, thickness: cut.thickness * times } : { ...cut, at };
};
const shifted = (cut: Cut, by: Vec3): Cut => (cut.kind === 'box' ? { ...cut, center: vec3Add(cut.center, by) } : { ...cut, at: vec3Add(cut.at, by) });

/** A cut in the units of a window, and back in the scene. */
export const inMeasure = (cut: Cut, { unit, origin }: SceneMeasure): Cut => shifted(scaled(cut, 1 / unit), origin);
export const inScene = (cut: Cut, { unit, origin }: SceneMeasure): Cut => scaled(shifted(cut, vec3Scale(origin, -1)), unit);

// ---- what a window remembers (D21) ----

const KEY = 'mercator.view3d.cuts';
/** The windows that were cut last. */
const MOST = 30;

type Remembered = readonly (readonly [window: string, cuts: readonly SceneCut[], off?: boolean])[];

/** The cuts of a window, and whether they were off. */
export interface WindowCuts {
  readonly cuts: readonly Cut[];
  readonly off: boolean;
}

export const NO_CUTS: WindowCuts = { cuts: [], off: false };

function remembered(): Remembered {
  const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  return Array.isArray(kept) ? (kept as Remembered) : [];
}

export function rememberedCuts(window: string): WindowCuts {
  try {
    const [, cuts, off] = remembered().find(([name]) => name === window) ?? [window, []];
    return validateCuts(cuts) === null ? { cuts: cuts.map(cutOf), off: off === true } : NO_CUTS;
  } catch {
    // Nothing kept, or something that can't be read: the scene is whole.
    return NO_CUTS;
  }
}

export function rememberCuts(window: string, { cuts, off }: WindowCuts): void {
  try {
    const others = remembered().filter(([name]) => name !== window);
    localStorage.setItem(KEY, JSON.stringify(cuts.length === 0 ? others : [[window, cuts.map(keptCut), off], ...others].slice(0, MOST)));
  } catch {
    // A browser that keeps nothing: the next visit shows the scene whole.
  }
}
