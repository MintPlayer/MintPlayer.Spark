import { computed, signal, type Signal, type WritableSignal } from '@angular/core';
import type { Vec2 } from '@mintplayer/mercator-core';
import { cssMapper } from '@mintplayer/mercator-render';
import type { PcbBoardView, PcbProbe, PcbProbeMarks } from '../annotate/annotation.protocol';
import type { SketchView } from '../sketch-view';

// What a design draws over its panes (docs/mercator_pcb_PRD.md §5.6 B3, B4, B6): on the board the ratsnest, and on every pane the
// cross-probe's highlight. The paths are made once per answer, in drawing units; a pan or a zoom only moves them, as the planned lines
// do (points/planned-lines.ts). The pours' fills are not drawn here but by the renderer, under the tracks (followups PRD D20, #894).

/** The renderer's tile sets of the pours' fills, laid under the board's vectors: the other sides', then the active side's (D20). */
export const PCB_FILLS_BELOW = 'pcbFillsBelow';
export const PCB_FILLS_ACTIVE = 'pcbFillsActive';

/** A pane's paths: the ratsnest and the probe's marks. */
export interface PcbOverlayPaths {
  readonly ratsnest: string;
  readonly probe: string;
  /** §5.9 A10: the crosses over the parts the active variant leaves off. */
  readonly unfitted: string;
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
  /** The board's overlay as the worker last answered; null for a drawing that is no design. */
  readonly view = signal<PcbBoardView | null>(null);
  /** The last cross-probe; null when nothing is probed. */
  readonly probe = signal<PcbProbe | null>(null);
  /** The net of the pad the pointer is on (command UI PRD D39), drawn in the probe's place while it is there. */
  readonly hover = signal<PcbProbe | null>(null);
  /** The check the Checks window showed, by its pane's owner and place, until the next click (D19); null when none. */
  readonly shown = signal<{ readonly owner: string; readonly x: number; readonly y: number } | null>(null);
  /** The nets whose unrouted lines a command's preview draws meanwhile (D43). */
  readonly moving = signal<ReadonlySet<number>>(new Set());
  private readonly places = new Map<SketchView, WritableSignal<string>>();

  private readonly board = computed(() => {
    const view = this.view();
    return view === null ? null : boardPaths(view, this.moving());
  });
  private readonly probes = computed(() => {
    const probe = this.hover() ?? this.probe();
    const byOwner = new Map<string, { d: string; marks: number }>();
    if (probe === null) return { board: { d: '', marks: 0 }, byOwner };
    for (const sheet of probe.sheets) byOwner.set(sheet.owner, { d: marksPath(sheet), marks: sheet.segments.length / 4 + sheet.dots.length / 3 });
    return { board: { d: marksPath(probe.board), marks: probe.board.segments.length / 4 + probe.board.dots.length / 3 }, byOwner };
  });
  /** The crosses by owner: two runs a part. */
  private readonly crosses = computed(() => {
    const byOwner = new Map<string, { d: string; crosses: number }>();
    for (const { owner, segments } of this.view()?.unfitted ?? []) byOwner.set(owner, { d: marksPath({ segments, dots: [] }), crosses: segments.length / 8 });
    return byOwner;
  });

  /** A pane's paths, or null when it has nothing to draw. */
  paths(sketch: SketchView): PcbOverlayPaths | null {
    const owner = sketch.layout?.owner;
    const crossed = owner === undefined ? undefined : this.crosses().get(owner);
    const [unfitted, crosses] = [crossed?.d ?? '', crossed?.crosses ?? 0];
    const mark = this.shown();
    const shown = mark !== null && mark.owner === owner ? shownMarkPath(mark.x, mark.y) : '';
    if (sketch.model) {
      const board = this.board();
      const probe = this.probes().board;
      if (board === null && probe.d === '' && unfitted === '' && shown === '') return null;
      return { ratsnest: board?.ratsnest ?? '', open: board?.open ?? '', links: board?.links ?? 0, polygons: board?.polygons ?? 0, probe: probe.d, marks: probe.marks, unfitted, crosses, shown };
    }
    const probe = owner === undefined ? undefined : this.probes().byOwner.get(owner);
    if (probe === undefined && unfitted === '' && shown === '') return null;
    return { ratsnest: '', open: '', links: 0, polygons: 0, probe: probe?.d ?? '', marks: probe?.marks ?? 0, unfitted, crosses, shown };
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
    this.view.set(null);
    this.probe.set(null);
    this.hover.set(null);
    this.shown.set(null);
  }
}
