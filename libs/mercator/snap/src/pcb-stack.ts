// The board's layer stack (docs/mercator_pcb_PRD.md §5.6 B1, D9): the 1, 2, 4 and 6 copper layer presets, the copper weights and
// surface finishes BOARDSETUP offers, and the plan that turns the copper layers a design has into a preset's. A layer that still holds
// anything is kept where it is in the stack; the dialog says which.

/** The copper layer counts BOARDSETUP offers (D9); blind and buried vias, and so any other count, come with P6. */
export const COPPER_PRESETS: readonly number[] = [1, 2, 4, 6];

/** The copper weights a fab offers, in ounces per square foot, and 1 oz's thickness in mm. */
export const COPPER_WEIGHTS: readonly number[] = [0.5, 1, 2];
export const OUNCE_MM = 0.035;

/** A copper weight's thickness in mm, and back, to the nearest weight offered. */
export const ouncesToMm = (ounces: number): number => Math.round(ounces * OUNCE_MM * 1e6) / 1e6;
export const mmToOunces = (mm: number): number =>
  mm <= 0 ? 1 : COPPER_WEIGHTS.reduce((best, weight) => (Math.abs(weight * OUNCE_MM - mm) < Math.abs(best * OUNCE_MM - mm) ? weight : best), COPPER_WEIGHTS[0]);

/** The board thicknesses a fab offers most, in mm; another can be typed. */
export const BOARD_THICKNESSES: readonly number[] = [0.4, 0.6, 0.8, 1.0, 1.2, 1.6, 2.0];

/** The surface finishes, by key (the translation is `app.pcbFinish<Key>`). */
export const SURFACE_FINISHES: readonly string[] = ['haslLeadFree', 'hasl', 'enig', 'osp', 'immersionSilver', 'immersionTin', 'hardGold'];

/** The names of a preset's copper layers, top to bottom: F.Cu, In1.Cu … In(n−2).Cu, B.Cu; a 1-layer board has F.Cu or B.Cu alone. */
export function copperLayerNames(count: number, bottom = false): string[] {
  if (count <= 1) return [bottom ? 'B.Cu' : 'F.Cu'];
  return ['F.Cu', ...Array.from({ length: count - 2 }, (_, at) => `In${at + 1}.Cu`), 'B.Cu'];
}

/**
 * Whether the one copper layer of a board goes on the bottom (docs/mercator_pcb_quality_PRD.md Q-D21): where the leads of the parts on it are soldered,
 * which is opposite the part, else where its surface parts are. An empty board takes the bottom, as a board with leaded parts wants it.
 */
export function oneLayerOnBottom(parts: readonly { readonly bottom: boolean; readonly leads: boolean }[]): boolean {
  const leaded = parts.filter(({ leads }) => leads);
  return leaded.length > 0 ? leaded.some(({ bottom }) => !bottom) : parts.every(({ bottom }) => bottom);
}

/**
 * Whether a part goes on the bottom of itself (docs/mercator_pcb_quality_PRD.md Q-D23). That is only so on a board with one copper layer, where its
 * pads must reach the copper: a surface part is on the copper's side, and one with leads opposite it, as its leads are soldered where they come out.
 * One with both goes where the most of its pads have copper. `copperBottom` is the side of the one layer, null for a board with more.
 */
export function partGoesBelow(copperBottom: boolean | null, pads: readonly { readonly leads: boolean; readonly plated: boolean }[]): boolean {
  if (copperBottom === null) return false;
  const surface = pads.filter(({ leads }) => !leads).length;
  const leaded = pads.filter(({ leads, plated }) => leads && !plated).length;
  return copperBottom ? surface > 0 && surface >= leaded : leaded > surface;
}

/** A copper layer as the design has it: its handle, name, place from the top, and whether anything is on it. */
export interface CopperLayerFacts {
  readonly handle: string;
  readonly name: string;
  readonly copper: number;
  readonly used: boolean;
}

/** What BOARDSETUP asks the worker for, and shows: the stack as it is. */
export interface BoardStack {
  readonly layers: readonly (CopperLayerFacts & { readonly ounces: number })[];
  /** Where the copper of a one-layer board is, or where it would go on this board. */
  readonly copperBottom: boolean;
  readonly thickness: number;
  readonly finish: string;
}

/** BOARDSETUP's answer: the preset, the thickness in mm, the finish's key, and each copper layer's weight by name. */
export interface BoardSetup {
  readonly copper: number;
  /** One layer only: its copper is on the bottom. */
  readonly copperBottom: boolean;
  readonly thickness: number;
  readonly finish: string;
  readonly weights: readonly { readonly name: string; readonly ounces: number }[];
}

/**
 * The copper a board gets that asks for `wanted` layers, or for one on its bottom: more, when it has something on a layer that would go. `kept` names
 * those. The inner layers go from the deepest up, and an outer one only when the board keeps one side. `onBottom` is where a one-layer board has its own.
 */
export function copperFor(
  layers: readonly CopperLayerFacts[],
  onBottom: boolean,
  wanted: { readonly copper: number; readonly copperBottom: boolean },
): { readonly count: number; readonly bottom: boolean; readonly kept: readonly string[] } {
  const single = layers.length === 1;
  const [top, bottom] = [single && onBottom ? undefined : layers[0], single && !onBottom ? undefined : layers[layers.length - 1]];
  const other = wanted.copper > 1 ? undefined : wanted.copperBottom ? top : bottom;
  const inner = layers.slice(1, -1).filter(({ copper, used }) => used && copper > wanted.copper - 2);
  const kept = layers.filter((layer) => inner.includes(layer) || (layer === other && layer.used));
  const count = inner.length > 0 ? inner[inner.length - 1].copper + 2 : kept.length > 0 ? 2 : wanted.copper;
  return { count, bottom: count === 1 && wanted.copperBottom, kept: kept.map(({ name }) => name) };
}

/** The change to the copper layers: those to add, those whose place changes, those that go, and those kept because they hold something. */
export interface StackPlan {
  readonly add: readonly { readonly name: string; readonly copper: number }[];
  readonly renumber: readonly { readonly handle: string; readonly copper: number }[];
  readonly remove: readonly string[];
  readonly kept: readonly string[];
  /** The stack as it will be, top to bottom. */
  readonly stack: readonly string[];
}

// An inner layer's place among the inner ones: In<n>.Cu by n, another name after them, by its old place.
const innerOrder = (name: string): number => {
  const match = /^In(\d+)\.Cu$/.exec(name);
  return match === null ? Number.MAX_SAFE_INTEGER : Number(match[1]);
};

/**
 * The plan that makes `existing` copper layers the preset of `count`. The preset's layers are added where missing; a layer the
 * preset does not have goes, unless it holds something, then it stays: an inner one among the inner layers, a bottom one at the
 * bottom. The places are numbered again from the top, so the bottom layer is always the last.
 */
export function stackPlan(existing: readonly CopperLayerFacts[], count: number): StackPlan {
  const wanted = copperLayerNames(count);
  const byName = new Map(existing.map((layer) => [layer.name, layer]));
  const keptLayers = existing.filter((layer) => !wanted.includes(layer.name) && layer.used);
  const keptBottom = keptLayers.filter((layer) => layer.name === 'B.Cu');
  const keptInner = keptLayers.filter((layer) => layer.name !== 'B.Cu');
  const top = wanted[0];
  const bottom = wanted.length > 1 ? [wanted[wanted.length - 1]] : keptBottom.map((layer) => layer.name);
  const inner = [...wanted.slice(1, wanted.length > 1 ? -1 : 1), ...keptInner.map((layer) => layer.name)].sort(
    (a, b) => innerOrder(a) - innerOrder(b) || (byName.get(a)?.copper ?? 0) - (byName.get(b)?.copper ?? 0) || a.localeCompare(b),
  );
  const stack = [top, ...inner, ...bottom];
  const add: { name: string; copper: number }[] = [];
  const renumber: { handle: string; copper: number }[] = [];
  for (const [copper, name] of stack.entries()) {
    const layer = byName.get(name);
    if (layer === undefined) add.push({ name, copper });
    else if (layer.copper !== copper) renumber.push({ handle: layer.handle, copper });
  }
  const remove = existing.filter((layer) => !stack.includes(layer.name)).map((layer) => layer.handle);
  return { add, renumber, remove, kept: keptLayers.map((layer) => layer.name), stack };
}
