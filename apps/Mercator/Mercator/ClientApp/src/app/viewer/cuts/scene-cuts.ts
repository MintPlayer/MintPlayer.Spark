import { computed, signal } from '@angular/core';
import { MAX_CUT_PLANES, vec3Add, vec3Scale, type Cut, type Vec3 } from '@mintplayer/mercator-view3d';
import { CUT_PLANES, validateCuts, type SceneCut, type ScenePoint, type SceneSection } from '../images/image-setup';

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
      return { kind: 'box', at: pointOf(cut.center), size: pointOf(cut.size), turn: cut.turn, ...(cut.level === undefined ? {} : { level: cut.level }) };
  }
}

export function cutOf({ kind, at, normal, thickness, size, turn, level }: SceneCut): Cut {
  if (kind === 'box') return { kind, center: vectorOf(at), size: vectorOf(size!), turn: turn ?? 0, ...(level == null ? {} : { level }) };
  const plane = { at: vectorOf(at), normal: vectorOf(normal!) };
  return kind === 'slice' ? { kind, ...plane, thickness: thickness! } : { kind, ...plane };
}

/** A cut of a window, and the id of the section that it is (D36); null for a loose one. */
export interface WindowCut {
  readonly cut: Cut;
  readonly section: string | null;
}

/** A strip that is being drawn: where its line begins, once that was clicked. */
export interface StripDrawn {
  readonly from: Vec3 | null;
}

export class SceneCuts {
  private readonly items = signal<readonly WindowCut[]>([]);
  private readonly picked = signal(-1);
  private readonly cuts = computed<readonly Cut[]>(() => this.items().map(({ cut }) => cut));
  readonly all = this.cuts;
  /** The section that each of them is, in the same order. */
  readonly sections = computed<readonly (string | null)[]>(() => this.items().map(({ section }) => section));
  /** Which one has its handles in the picture and its numbers under it; -1 for none. */
  readonly chosen = computed(() => (this.picked() < this.cuts().length ? this.picked() : -1));
  readonly cut = computed<Cut | null>(() => this.cuts()[this.chosen()] ?? null);
  /** The section that the chosen one is. */
  readonly section = computed<string | null>(() => this.items()[this.chosen()]?.section ?? null);
  /** The scene is shown whole for a moment. The cuts are kept. */
  readonly off = signal(false);
  /** The next click on a face puts a plane on it. */
  readonly waiting = signal(false);
  /** The next two clicks draw the line of a strip, from above (D43); null when none is drawn. */
  readonly strip = signal<StripDrawn | null>(null);
  readonly active = computed<readonly Cut[]>(() => (this.off() ? [] : this.cuts()));

  /** Whether a picture takes one more of this kind. */
  room(kind: Cut['kind']): boolean {
    return this.cuts().reduce((planes, one) => planes + CUT_PLANES[one.kind], CUT_PLANES[kind]) <= MAX_CUT_PLANES;
  }

  add(cut: Cut, section: string | null = null): void {
    this.cancel();
    if (!this.room(cut.kind)) return;
    this.off.set(false);
    this.items.update((now) => [...now, { cut, section }]);
    this.picked.set(this.cuts().length - 1);
  }

  /** The chosen one gets another place, direction or size. */
  change(cut: Cut): void {
    const at = this.chosen();
    this.items.update((now) => now.map((one, i) => (i === at ? { ...one, cut } : one)));
  }

  /** The chosen one was kept as this section, or is a loose one from now on. */
  link(section: string | null): void {
    const at = this.chosen();
    this.items.update((now) => now.map((one, i) => (i === at ? { ...one, section } : one)));
  }

  /** The window is no longer cut by this section. */
  leave(section: string): void {
    const chosen = this.items()[this.chosen()];
    this.items.update((now) => now.filter((one) => one.section !== section));
    this.picked.set(chosen === undefined ? -1 : this.items().indexOf(chosen));
  }

  /** The sections as they are now: a cut goes where its section went, and is a loose one when that is gone. */
  settle(sections: readonly SceneSection[]): void {
    const now = this.items();
    const next = now.map((one) => {
      if (one.section === null) return one;
      const section = sections.find(({ id }) => id === one.section);
      if (section === undefined) return { ...one, section: null };
      const cut = cutOf(section.cut);
      return JSON.stringify(cut) === JSON.stringify(one.cut) ? one : { ...one, cut };
    });
    if (next.some((one, i) => one !== now[i])) this.items.set(next);
  }

  remove(): void {
    const at = this.chosen();
    this.items.update((now) => now.filter((_, i) => i !== at));
    this.picked.set(this.cuts().length - 1);
  }

  /** The handles of one, or of none when it had them. */
  choose(at: number): void {
    this.off.set(false);
    this.picked.set(this.chosen() === at ? -1 : at);
  }

  /** Those of a camera, or of the window as it was. */
  show(cuts: readonly Cut[], off = false, sections: readonly (string | null)[] = []): void {
    this.items.set(cuts.map((cut, i) => ({ cut, section: sections[i] ?? null })));
    this.picked.set(-1);
    this.off.set(off);
    this.cancel();
  }

  /** Nothing is waited for any more. */
  cancel(): void {
    this.waiting.set(false);
    this.strip.set(null);
  }

  /** What is shown already was changed elsewhere, by an undo or in a form: the one in hand stays in hand, and what is off stays off. */
  follow(cuts: readonly Cut[]): void {
    if (JSON.stringify(cuts) !== JSON.stringify(this.cuts())) this.items.set(cuts.map((cut) => ({ cut, section: null })));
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

type Remembered = readonly (readonly [window: string, cuts: readonly SceneCut[], off?: boolean, sections?: readonly (string | null)[]])[];

/** The cuts of a window, and whether they were off. */
export interface WindowCuts {
  readonly cuts: readonly Cut[];
  readonly off: boolean;
  /** The sections that they are, when one of them is. */
  readonly sections?: readonly (string | null)[];
}

export const NO_CUTS: WindowCuts = { cuts: [], off: false };

function remembered(): Remembered {
  const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  return Array.isArray(kept) ? (kept as Remembered) : [];
}

export function rememberedCuts(window: string): WindowCuts {
  try {
    const [, cuts, off, sections] = remembered().find(([name]) => name === window) ?? [window, []];
    if (validateCuts(cuts) !== null) return NO_CUTS;
    return { cuts: cuts.map(cutOf), off: off === true, ...(Array.isArray(sections) ? { sections: sections.map((id: unknown) => (typeof id === 'string' ? id : null)) } : {}) };
  } catch {
    // Nothing kept, or something that can't be read: the scene is whole.
    return NO_CUTS;
  }
}

export function rememberCuts(window: string, { cuts, off, sections = [] }: WindowCuts): void {
  try {
    const others = remembered().filter(([name]) => name !== window);
    const own = [window, cuts.map(keptCut), off, ...(sections.some((id) => id !== null) ? [sections] : [])];
    localStorage.setItem(KEY, JSON.stringify(cuts.length === 0 ? others : [own, ...others].slice(0, MOST)));
  } catch {
    // A browser that keeps nothing: the next visit shows the scene whole.
  }
}
