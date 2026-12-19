import { computed, signal, type Signal, type WritableSignal } from '@angular/core';
import type { Vec2 } from '@mintplayer/mercator-core';
import { cssMapper } from '@mintplayer/mercator-render';
import type { PcbBoardView, PcbProbe, PcbProbeMarks } from '../annotate/annotation.protocol';
import type { SketchView } from '../sketch-view';
import type { PartMarks } from './pcb-boards-page';

// What a design draws over its panes (docs/mercator_pcb_PRD.md §5.6 B3, B4, B6): on the board the ratsnest, and on every pane the
// cross-probe's highlight. The paths are made once per answer, in drawing units; a pan or a zoom only moves them, as the planned lines
// do (points/planned-lines.ts). The pours' fills are not drawn here but by the renderer, under the tracks (followups PRD D20, #894).

/** The renderer's tile sets of a board's pour fills, laid under its vectors: the other sides', then the active side's (D20). */
export const pcbFillSets = (owner: string): readonly [below: string, active: string] => [`pcbFillsBelow/${owner}`, `pcbFillsActive/${owner}`];

/** A pane's paths: the ratsnest and the probe's marks. */
export interface PcbOverlayPaths {
  readonly ratsnest: string;
  readonly probe: string;
  /** §5.9 A10: the crosses over the parts the active variant leaves off. */
  readonly unfitted: string;
  /** The frames round the parts of each board on a sheet (multi-board PRD D7), in the board's colour. */
  readonly parts: readonly { readonly color: string; readonly d: string; readonly count: number }[];
  /** Where the board's outline is open (command UI PRD D37). */
  readonly open: string;
  /** The check shown from the Checks window, marked where it is (followups PRD D19, #881); empty when none is on this pane. */
  readonly shown: string;
  /** For the end-to-end tests: the ratsnest's links, the fills' polygons, the probe's marks and the crosses. */
  readonly links: number;
  readonly polygons: number;
  readonly marks: number;
  readonly crosses: number;
}

const place = (value: number): string => String(Math.round(value * 1e4) / 1e4);

/** Runs (x0, y0, x1, y1) and dots (x, y, r) as one path. */
export function marksPath({ segments, dots }: PcbProbeMarks): string {
  let d = '';
  for (let i = 0; i + 3 < segments.length; i += 4) d += `M${place(segments[i])} ${place(segments[i + 1])}L${place(segments[i + 2])} ${place(segments[i + 3])}`;
  for (let i = 0; i + 2 < dots.length; i += 3) {
    const [x, y, r] = [dots[i], dots[i + 1], Math.max(dots[i + 2], 0.05)];
    d += `M${place(x - r)} ${place(y)}A${place(r)} ${place(r)} 0 1 0 ${place(x + r)} ${place(y)}A${place(r)} ${place(r)} 0 1 0 ${place(x - r)} ${place(y)}Z`;
  }
  return d;
}

/** How far the mark of a shown check reaches from its place, in drawing units (millimetres on a board and a sheet). */
export const SHOWN_MARK_RADIUS = 1.5;

/** The mark of a shown check (D19): a ring around its place, and a cross through it that runs past the ring. */
export function shownMarkPath(x: number, y: number, r = SHOWN_MARK_RADIUS): string {
  const reach = r * 1.6;
  return marksPath({ segments: [x - reach, y, x + reach, y, x, y - reach, x, y + reach], dots: [x, y, r] });
}

/**
 * The board's paths: the ratsnest, the rings round the outline's loose ends, and how many links and fill polygons there are. The lines of
 * the nets in `without` are left out: the parts they run to are being moved, and the move's preview draws them.
 */
export function boardPaths(view: PcbBoardView, without: ReadonlySet<number> = new Set()): Pick<PcbOverlayPaths, 'ratsnest' | 'open' | 'links' | 'polygons'> {
  const segments = without.size === 0 ? view.ratsnest : view.ratsnest.filter((_, i) => !without.has(view.ratsnestNets[Math.floor(i / 4)]));
  const ratsnest = marksPath({ segments, dots: [] });
  const open = marksPath({ segments: [], dots: view.openEnds.flatMap(([x, y]) => [x, y, SHOWN_MARK_RADIUS]) });
  return { ratsnest, open, links: segments.length / 4, polygons: view.fills.length };
}

/** The transform that puts drawing units where `at` says they are on the screen. */
export function overlayTransform(at: (point: Vec2) => readonly [number, number]): string {
  const [from, right, up] = [at([0, 0]), at([1, 0]), at([0, 1])];
  return `matrix(${right[0] - from[0]} ${right[1] - from[1]} ${up[0] - from[0]} ${up[1] - from[1]} ${from[0]} ${from[1]})`;
}

export class PcbBoardOverlay {
  /** Each board's overlay as the worker last answered, by the board's owner (multi-board PRD D2). */
  private readonly views = signal<ReadonlyMap<string, PcbBoardView>>(new Map());
  /** The last cross-probe; null when nothing is probed. */
  readonly probe = signal<PcbProbe | null>(null);
  /** The net of the pad the pointer is on (command UI PRD D39), drawn in the probe's place while it is there. */
  readonly hover = signal<PcbProbe | null>(null);
  /** The check the Checks window showed, by its pane's owner and place, until the next click (D19); null when none. */
  readonly shown = signal<{ readonly owner: string; readonly x: number; readonly y: number } | null>(null);
  /** The nets whose unrouted lines a command's preview draws meanwhile (D43). */
  readonly moving = signal<ReadonlySet<number>>(new Set());
  private readonly places = new Map<SketchView, WritableSignal<string>>();

  /** `marks`: which board each part on the sheets is on. */
  constructor(private readonly marks: () => readonly PartMarks[] = () => []) {}

  private readonly framed = computed(() => {
    const byOwner = new Map<string, PcbOverlayPaths['parts'][number][]>();
    for (const { owner, color, boxes } of this.marks()) {
      const d = boxes.map(([x0, y0, x1, y1]) => `M${place(x0)} ${place(y0)}H${place(x1)}V${place(y1)}H${place(x0)}Z`).join('');
      byOwner.set(owner, [...(byOwner.get(owner) ?? []), { color, d, count: boxes.length }]);
    }
    return byOwner;
  });
  private readonly boards = computed(() => new Map([...this.views()].map(([owner, view]) => [owner, boardPaths(view, this.moving())])));
  private readonly probes = computed(() => {
    const probe = this.hover() ?? this.probe();
    const byOwner = new Map<string, { d: string; marks: number }>();
    for (const marks of probe === null ? [] : [...probe.sheets, ...probe.boards]) byOwner.set(marks.owner, { d: marksPath(marks), marks: marks.segments.length / 4 + marks.dots.length / 3 });
    return byOwner;
  });
  /** The crosses by owner: two runs a part. */
  private readonly crosses = computed(() => {
    const byOwner = new Map<string, { d: string; crosses: number }>();
    for (const { owner, segments } of [...this.views().values()].flatMap((view) => view.unfitted)) byOwner.set(owner, { d: marksPath({ segments, dots: [] }), crosses: segments.length / 8 });
    return byOwner;
  });

  /** A board's overlay, by its owner; null until the worker answered, and for a space that is no board. */
  viewOf(owner: string | null | undefined): PcbBoardView | null {
    return owner === null || owner === undefined ? null : (this.views().get(owner) ?? null);
  }

  /** The worker's answer for a board, or none for a drawing that is no design. */
  viewArrived(view: PcbBoardView | null): void {
    if (view !== null && view.owner !== '') this.views.update((views) => new Map(views).set(view.owner, view));
  }

  /** Forgets the boards that are gone. */
  keepOnly(owners: ReadonlySet<string>): void {
    if ([...this.views().keys()].some((owner) => !owners.has(owner))) this.views.update((views) => new Map([...views].filter(([owner]) => owners.has(owner))));
  }

  /** A pane's paths, or null when it has nothing to draw. */
  paths(sketch: SketchView): PcbOverlayPaths | null {
    const owner = sketch.layout?.owner;
    const crossed = owner === undefined ? undefined : this.crosses().get(owner);
    const [unfitted, crosses] = [crossed?.d ?? '', crossed?.crosses ?? 0];
    const mark = this.shown();
    const shown = mark !== null && mark.owner === owner ? shownMarkPath(mark.x, mark.y) : '';
    const board = owner === undefined ? undefined : this.boards().get(owner);
    const probe = owner === undefined ? undefined : this.probes().get(owner);
    const parts = owner === undefined ? [] : (this.framed().get(owner) ?? []);
    if (board === undefined && probe === undefined && unfitted === '' && shown === '' && parts.length === 0) return null;
    return { parts, ratsnest: board?.ratsnest ?? '', open: board?.open ?? '', links: board?.links ?? 0, polygons: board?.polygons ?? 0, probe: probe?.d ?? '', marks: probe?.marks ?? 0, unfitted, crosses, shown };
  }

  /** Where a pane's paths are drawn, as an SVG transform. */
  placeOf(sketch: SketchView): Signal<string> {
    let found = this.places.get(sketch);
    if (found === undefined) this.places.set(sketch, (found = signal('')));
    return found;
  }

  /** Follows a pane's view: called with its frame, as the grid is. */
  updateOverlay(sketch: SketchView): void {
    if (!sketch.isShown() || this.paths(sketch) === null) return;
    (this.placeOf(sketch) as WritableSignal<string>).set(overlayTransform(cssMapper(sketch.getView(), sketch.elements.canvas)));
  }

  clear(): void {
    this.views.set(new Map());
    this.probe.set(null);
    this.hover.set(null);
    this.shown.set(null);
  }
}
