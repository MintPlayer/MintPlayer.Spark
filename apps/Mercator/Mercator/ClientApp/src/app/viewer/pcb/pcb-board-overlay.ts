import { computed, signal, type Signal, type WritableSignal } from '@angular/core';
import type { Vec2 } from '@mintplayer/mercator-core';
import { cssMapper } from '@mintplayer/mercator-render';
import type { PcbBoardView, PcbProbe, PcbProbeMarks } from '../annotate/annotation.protocol';
import type { SketchView } from '../sketch-view';

// What a design draws over its panes (docs/mercator_pcb_PRD.md §5.6 B3, B4, B6): on the board the pours' fills and the ratsnest, and
// on every pane the cross-probe's highlight. The paths are made once per answer, in drawing units; a pan or a zoom only moves them,
// as the planned lines do (points/planned-lines.ts).

/** A pane's paths: the fills by copper side, the ratsnest and the probe's marks. */
export interface PcbOverlayPaths {
  readonly fills: readonly { readonly side: 'top' | 'bottom' | 'inner'; readonly d: string }[];
  readonly ratsnest: string;
  readonly probe: string;
  /** §5.9 A10: the crosses over the parts the active variant leaves off. */
  readonly unfitted: string;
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

/** Loops (x, y pairs) as one closed path each; drawn with the even-odd rule, a fill's holes stay open. */
export function loopsPath(loops: readonly (readonly number[])[]): string {
  return loops
    .filter((loop) => loop.length >= 6)
    .map((loop) => {
      let d = `M${place(loop[0])} ${place(loop[1])}`;
      for (let i = 2; i + 1 < loop.length; i += 2) d += `L${place(loop[i])} ${place(loop[i + 1])}`;
      return `${d}Z`;
    })
    .join('');
}

/** The board's paths: fills grouped by side (the top, the bottom, the inner layers), the ratsnest. */
export function boardPaths(view: PcbBoardView, copperCount: number): Pick<PcbOverlayPaths, 'fills' | 'ratsnest' | 'links' | 'polygons'> {
  const sides = new Map<'top' | 'bottom' | 'inner', string>();
  for (const fill of view.fills) {
    const side = fill.copper === 0 ? 'top' : fill.copper === copperCount - 1 ? 'bottom' : 'inner';
    sides.set(side, (sides.get(side) ?? '') + loopsPath(fill.loops));
  }
  const ratsnest = marksPath({ segments: view.ratsnest, dots: [] });
  return { fills: [...sides].map(([side, d]) => ({ side, d })), ratsnest, links: view.ratsnest.length / 4, polygons: view.fills.length };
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
  private readonly places = new Map<SketchView, WritableSignal<string>>();

  private readonly board = computed(() => {
    const view = this.view();
    return view === null ? null : boardPaths(view, view.copperCount);
  });
  private readonly probes = computed(() => {
    const probe = this.probe();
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
    if (sketch.model) {
      const board = this.board();
      const probe = this.probes().board;
      if (board === null && probe.d === '' && unfitted === '') return null;
      return { fills: board?.fills ?? [], ratsnest: board?.ratsnest ?? '', links: board?.links ?? 0, polygons: board?.polygons ?? 0, probe: probe.d, marks: probe.marks, unfitted, crosses };
    }
    const probe = owner === undefined ? undefined : this.probes().byOwner.get(owner);
    if (probe === undefined && unfitted === '') return null;
    return { fills: [], ratsnest: '', links: 0, polygons: 0, probe: probe?.d ?? '', marks: probe?.marks ?? 0, unfitted, crosses };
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
  }
}
