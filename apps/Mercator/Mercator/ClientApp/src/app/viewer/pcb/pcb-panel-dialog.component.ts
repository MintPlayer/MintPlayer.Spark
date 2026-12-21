import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { boardSize, movedPoints, panelMotion, placeBox, snapPlace, TAB_GAP, type Panel, type PanelParting, type PanelPlace } from '@mintplayer/mercator-pcb';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { PcbPanelFacts } from '../annotate/annotation.protocol';
import { panelNotes } from './panel-notes';
import type { BoardRow, PanelQuestion } from './pcb-boards-page';

/** The sizes a panel can have; `own` is typed. */
type PanelSize = 'fit' | 'euro' | 'square' | 'own';
const SIZES: readonly { readonly key: PanelSize; readonly text: string; readonly size: readonly [number, number] }[] = [
  { key: 'fit', text: 'app.pcbPanelFit', size: [0, 0] },
  { key: 'euro', text: 'app.pcbPanelEuro', size: [160, 100] },
  { key: 'square', text: 'app.pcbPanelSquare', size: [100, 100] },
  { key: 'own', text: 'app.pcbPanelOwn', size: [0, 0] },
];
const PARTINGS: readonly { readonly key: PanelParting; readonly text: string; readonly note: string }[] = [
  { key: 'lines', text: 'app.pcbPanelLines', note: 'app.pcbPanelLinesNote' },
  { key: 'vcuts', text: 'app.pcbPanelVCuts', note: 'app.pcbPanelVCutsNote' },
  { key: 'tabs', text: 'app.pcbPanelTabs', note: 'app.pcbPanelTabsNote' },
];
/** The room between boards a new panel starts with: a saw's, and a milling cutter's. */
const GAP = 2;
/** The white round the panel in the picture, in mm, and how far an arrow key moves a board. */
const AROUND = 3;
const NUDGE = 1;
/** A dragged board goes where it fits from this many pixels away. */
const SNAP_PX = 10;
/** JLCPCB takes no more designs than this on one board. */
const MOST_DESIGNS = 10;
const MOST_COPIES = 50;

/** A board in the picture. */
interface Drawn {
  readonly at: number;
  readonly board: number;
  readonly name: string;
  readonly color: string;
  readonly path: string;
  /** Where its name stands. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/** x, y pairs as an SVG path. */
const pathOf = (points: readonly number[], closed: boolean): string => {
  const pairs: string[] = [];
  for (let at = 0; at + 1 < points.length; at += 2) pairs.push(`${points[at].toFixed(3)} ${points[at + 1].toFixed(3)}`);
  return pairs.length === 0 ? '' : `M${pairs.join('L')}${closed ? 'Z' : ''}`;
};

/**
 * PCBPANEL's form (docs/mercator_multi_board_PRD.md D34): which boards of the implementation are ordered as one, how often, how large the panel is, and how they come apart. Mercator lays
 * them; a board can be dragged, or moved and turned with the keyboard. The picture has what the fab mills, scores and prints.
 */
@Component({
  selector: 'app-pcb-panel-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-panel-dialog.component.html',
  styleUrl: './pcb-panel-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbPanelDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** The panel as the worker laid it; null until there is one. */
  readonly facts = input<PcbPanelFacts | null>(null);
  readonly busy = input(false);
  /** The boards of the implementation in view, and the panel it has. */
  readonly rows = input.required<readonly BoardRow[]>();
  readonly stored = input<Panel | null>(null);
  readonly asked = output<PanelQuestion>();
  readonly submitted = output<Panel>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly sizes = SIZES;
  protected readonly partings = PARTINGS;
  protected readonly around = AROUND;
  protected readonly tabGap = TAB_GAP;
  protected readonly mostCopies = MOST_COPIES;

  protected readonly counts = signal<ReadonlyMap<number, number>>(new Map());
  protected readonly size = signal<PanelSize>('fit');
  protected readonly width = signal(0);
  protected readonly height = signal(0);
  protected readonly parting = signal<PanelParting>('lines');
  protected readonly gap = signal(GAP);
  protected readonly rail = signal(0);
  private readonly places = signal<readonly PanelPlace[]>([]);
  /** The board the user took hold of last, by its place in the list, and where it is while it is dragged. */
  protected readonly chosen = signal<number | null>(null);
  private readonly drag = signal<{ readonly at: number; readonly x: number; readonly y: number } | null>(null);
  private held: { readonly at: number; readonly clientX: number; readonly clientY: number; readonly x: number; readonly y: number; readonly scale: number } | null = null;

  private readonly reset = effect(() => {
    if (!this.open()) return;
    untracked(() => {
      const stored = this.stored();
      const counted = (board: number): number => stored?.places.filter((place) => place.board === board).length ?? 0;
      this.counts.set(new Map(this.rows().map(({ id, count }) => [id, stored === null ? count : counted(id)])));
      this.parting.set(stored?.parting ?? 'lines');
      this.gap.set(stored?.gap ?? GAP);
      this.rail.set(stored?.rail ?? 0);
      const [width, height] = [stored?.width ?? 0, stored?.height ?? 0];
      this.size.set(SIZES.find(({ key, size }) => key !== 'own' && size[0] === width && size[1] === height)?.key ?? 'own');
      this.width.set(width);
      this.height.set(height);
      this.chosen.set(null);
      this.drag.set(null);
      this.ask(stored?.places ?? null);
    });
  });

  /** An answer says where the boards lie now: laid by Mercator, or as they were dragged. */
  private readonly laid = effect(() => {
    const facts = this.facts();
    if (facts === null || this.busy()) return;
    untracked(() => {
      this.places.set(facts.places);
      const chosen = this.chosen();
      if (chosen !== null && chosen >= facts.places.length) this.chosen.set(null);
    });
  });

  /** The panel as it is asked for, whatever it is while it is typed. */
  private readonly asks = computed(() => ({ width: this.width(), height: this.height(), parting: this.parting(), gap: this.gap(), rail: this.rail() }));

  /** Asks for the panel: with the boards where they lie, or with null laid anew. */
  private ask(places: readonly PanelPlace[] | null): void {
    if (this.size() === 'own' && (this.width() <= 0 || this.height() <= 0)) return;
    this.asked.emit({ ...this.asks(), boards: [...this.counts()].map(([board, count]) => ({ board, count })), places });
  }

  protected readonly valid = computed(() => !this.busy() && this.places().length > 0 && this.drag() === null);
  protected readonly note = computed(() => PARTINGS.find(({ key }) => key === this.parting())!.note);
  protected readonly notes = computed(() => {
    const facts = this.facts();
    return facts === null ? [] : panelNotes(facts, (board) => this.nameOf(board), (key) => this.lang.t(key));
  });
  protected readonly tooMany = computed(() => (this.facts()?.designs ?? 0) > MOST_DESIGNS);

  /** "96 × 120 mm". */
  protected readonly measures = computed(() => {
    const facts = this.facts();
    const said = (value: number): string => value.toLocaleString(this.lang.language(), { maximumFractionDigits: 1 });
    return facts === null || facts.places.length === 0 ? '' : `${said(facts.width)} × ${said(facts.height)} mm`;
  });

  private nameOf(board: number): string {
    return this.rows().find(({ id }) => id === board)?.name ?? '';
  }

  // ---- What the user changes

  /** The field says what was made of what is typed, also when that is what it was before. */
  protected count(board: number, field: HTMLInputElement): void {
    const value = Math.min(MOST_COPIES, Math.max(0, Math.round(Number(field.value) || 0)));
    field.value = String(value);
    this.counts.update((counts) => new Map(counts).set(board, value));
    this.ask(this.places());
  }

  protected choose(size: PanelSize): void {
    this.size.set(size);
    const facts = this.facts();
    const [width, height] = size === 'own' ? [Math.ceil(facts?.width ?? 0), Math.ceil(facts?.height ?? 0)] : SIZES.find(({ key }) => key === size)!.size;
    this.width.set(width);
    this.height.set(height);
    this.ask(null);
  }

  protected resize(side: 'width' | 'height', typed: string): void {
    const value = Number(typed);
    (side === 'width' ? this.width : this.height).set(Number.isFinite(value) && value > 0 ? value : 0);
    this.ask(null);
  }

  protected part(parting: PanelParting): void {
    this.parting.set(parting);
    if (parting === 'tabs') this.gap.update((gap) => Math.max(gap, TAB_GAP));
    this.ask(null);
  }

  protected room(which: 'gap' | 'rail', field: HTMLInputElement): void {
    const least = which === 'gap' && this.parting() === 'tabs' ? TAB_GAP : 0;
    const value = Math.min(50, Math.max(least, Number(field.value) || 0));
    field.value = String(value);
    (which === 'gap' ? this.gap : this.rail).set(value);
    this.ask(null);
  }

  protected again(): void {
    this.chosen.set(null);
    this.ask(null);
  }

  // ---- The picture

  /** The places with the one that is dragged where it is now. */
  private readonly now = computed<readonly PanelPlace[]>(() => {
    const drag = this.drag();
    const places = this.places();
    return drag === null ? places : places.map((place, at) => (at === drag.at ? { ...place, x: drag.x, y: drag.y } : place));
  });

  private readonly shapes = computed(() => new Map(this.facts()?.shapes.map(({ board, outlines }) => [board, outlines])));

  protected readonly drawn = computed<readonly Drawn[]>(() => {
    const [shapes, rows, height] = [this.shapes(), new Map(this.rows().map((row) => [row.id, row])), this.facts()?.height ?? 0];
    return this.now().flatMap((place, at): Drawn[] => {
      const outlines = shapes.get(place.board);
      const size = outlines === undefined ? null : boardSize({ outlines });
      if (outlines === undefined || size === null) return [];
      const motion = panelMotion(outlines[0], place);
      const { w, h } = placeBox(size, place);
      const name = rows.get(place.board)?.name ?? '';
      return [
        {
          at,
          board: place.board,
          name,
          color: rows.get(place.board)?.color ?? '',
          path: outlines.map((outline) => pathOf(movedPoints(motion, outline), true)).join(''),
          x: place.x + w / 2,
          y: height - place.y - h / 2,
          size: Math.max(1, Math.min(6, h / 3, (1.6 * w) / Math.max(1, name.length))),
        },
      ];
    });
  });

  /** What the fab makes of it, while nothing is being dragged. */
  protected readonly cuts = computed(() => {
    const facts = this.facts();
    if (facts === null) return null;
    const dragged = this.drag() !== null;
    const { cuts, width, height } = facts;
    const whole = pathOf([0, 0, width, 0, width, height, 0, height], true);
    return {
      width,
      height,
      plate: dragged ? whole : cuts.outlines.map((outline) => pathOf(outline, true)).join(''),
      scored: dragged ? '' : cuts.vcuts.map((cut) => pathOf(cut, false)).join(''),
      sawn: dragged ? '' : cuts.lines.map((line) => pathOf(line, false)).join(''),
      holes: dragged ? [] : cuts.holes,
    };
  });

  protected grab(at: number, event: PointerEvent): void {
    if (event.button !== 0) return;
    this.chosen.set(at);
    const facts = this.facts();
    const target = event.currentTarget as SVGGraphicsElement;
    const box = target.ownerSVGElement?.getBoundingClientRect();
    if (facts === null || this.busy() || box === undefined || box.width === 0) return;
    const { x, y } = this.places()[at];
    const scale = Math.max((facts.width + 2 * AROUND) / box.width, (facts.height + 2 * AROUND) / Math.max(1, box.height));
    this.held = { at, clientX: event.clientX, clientY: event.clientY, x, y, scale };
    target.setPointerCapture(event.pointerId);
  }

  protected pull(event: PointerEvent): void {
    const { held } = this;
    if (held === null) return;
    const [x, y] = [held.x + (event.clientX - held.clientX) * held.scale, held.y - (event.clientY - held.clientY) * held.scale];
    const [sx, sy] = this.snapped(held.at, x, y, SNAP_PX * held.scale);
    if (this.drag() !== null || Math.hypot(sx - held.x, sy - held.y) > 0.5) this.drag.set({ at: held.at, x: sx, y: sy });
  }

  protected drop(): void {
    const places = this.now();
    const dragged = this.drag() !== null;
    this.held = null;
    this.drag.set(null);
    if (dragged) this.put(places);
  }

  /** The browser took the pointer away: the board goes back. */
  protected letGo(): void {
    this.held = null;
    this.drag.set(null);
  }

  private put(places: readonly PanelPlace[]): void {
    this.places.set(places);
    this.ask(places);
  }

  private snapped(at: number, x: number, y: number, within: number): [number, number] {
    const [facts, places] = [this.facts()!, this.places()];
    const boxOf = (place: PanelPlace) => placeBox(boardSize({ outlines: this.shapes().get(place.board)! })!, place);
    const others = places.filter((_, other) => other !== at).map(boxOf);
    return snapPlace({ ...boxOf(places[at]), x, y }, others, { ...this.asks(), width: facts.width, height: facts.height }, within);
  }

  protected key(at: number, event: KeyboardEvent): void {
    const steps: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, NUDGE], ArrowDown: [0, -NUDGE] };
    const step = steps[event.key];
    if (step !== undefined) {
      event.preventDefault();
      this.chosen.set(at);
      this.put(this.places().map((place, one) => (one === at ? { ...place, x: place.x + step[0], y: place.y + step[1] } : place)));
    } else if (event.key.toLowerCase() === 'r') {
      event.preventDefault();
      this.chosen.set(at);
      this.turn();
    }
  }

  /** The chosen board a quarter turn further, about its middle. */
  protected turn(): void {
    const chosen = this.chosen();
    if (chosen === null) return;
    this.put(
      this.places().map((place, at) => {
        const outlines = at === chosen ? this.shapes().get(place.board) : undefined;
        if (outlines === undefined) return place;
        const { w, h } = placeBox(boardSize({ outlines })!, place);
        return { ...place, x: place.x + (w - h) / 2, y: place.y + (h - w) / 2, turns: (place.turns + 1) % 4 };
      }),
    );
  }

  /** The chosen board off the panel. */
  protected off(): void {
    const chosen = this.chosen();
    const place = chosen === null ? undefined : this.places()[chosen];
    if (place === undefined) return;
    this.chosen.set(null);
    this.counts.update((counts) => new Map(counts).set(place.board, Math.max(0, (counts.get(place.board) ?? 1) - 1)));
    this.put(this.places().filter((one) => one !== place));
  }

  protected filled(key: string, ...values: (string | number)[]): string {
    return values.reduce<string>((text, value, at) => text.replace(`{${at}}`, String(value)), this.lang.t(key));
  }

  protected apply(): void {
    if (!this.valid()) return;
    this.submitted.emit({ ...this.asks(), places: this.places() });
  }

  /** The implementation has no panel any more: each board is ordered by itself. */
  protected clear(): void {
    this.submitted.emit({ ...this.asks(), places: [] });
  }
}
