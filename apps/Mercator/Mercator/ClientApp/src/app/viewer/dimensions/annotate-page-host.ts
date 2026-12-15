import type { AnnotContext, CoordinateRow, LegendItem, ShapeLookup } from '@mintplayer/mercator-annotate';
import type { AnnotationHost, DimStyleInfo, LeaderStyleInfo, SelectedEntity, SheetViewFacts } from '@mintplayer/mercator-snap';
import type { AnnotateAnswer, AnnotateDescription, AnnotateQuery, AnnotateSnapshot } from '../worker/annotations/annotate.protocol';

/**
 * The page's side of the annotation commands: the `AnnotationHost` the commands ask (synchronously) from what the worker told.
 * The snapshot comes without being asked; what a selection is (`describe`) is asked when the selection is made, so the command that
 * starts from it finds it here. `ask` sends a query to the worker and gives its answer: the page's service wires it to the
 * `annotate` request, with the `seq` of the worker's protocol.
 */
export class AnnotatePageHost implements AnnotationHost {
  private snapshot: AnnotateSnapshot | null = null;
  private readonly described = new Map<string, AnnotateDescription['dimensions'][number]>();
  private readonly boundaries = new Map<string, AnnotateDescription['boundaries'][number]>();
  private readonly points_ = new Map<string, CoordinateRow>();
  private readonly leaders = new Set<string>();
  private legend: readonly LegendItem[] | null = null;
  private provider: (() => AnnotContext | null) | null = null;
  private builder: AnnotContext | null = null;
  private viewLookup: (() => readonly SheetViewFacts[]) | null = null;

  /** `ask` sends the query to the worker. `shapes` is the lookup of the shapes a reference can name (the page's selection layer). */
  constructor(
    private readonly ask: (query: AnnotateQuery) => Promise<AnnotateAnswer>,
    readonly shapes: ShapeLookup,
  ) {}

  /** The worker posted a new snapshot. What a selection is stays until it is asked again (`prefetch` overwrites it). */
  take(snapshot: AnnotateSnapshot): void {
    this.snapshot = snapshot;
  }

  /** A new drawing opens: the snapshot and what was read of its shapes go. */
  reset(): void {
    this.snapshot = null;
    this.legend = null;
    this.described.clear();
    this.boundaries.clear();
    this.points_.clear();
    this.leaders.clear();
  }

  /** The text engine and styles of the builder, from the page's fonts; null while they are not loaded (a preview then shows lines only). */
  setContext(context: AnnotContext | null): void {
    this.builder = context;
  }

  /** The builder's context, made when it is asked for (the text styles and the blocks change as the drawing does). */
  setContextProvider(provider: (() => AnnotContext | null) | null): void {
    this.provider = provider;
  }

  /** The views of the active sheet (scale, turn of north, frame, by handle); none in model space. */
  setViews(views: () => readonly SheetViewFacts[]): void {
    this.viewLookup = views;
  }

  /** What the drawing uses, as the worker read it when the legend command started. */
  setLegend(items: readonly LegendItem[]): void {
    this.legend = items;
  }

  /**
   * Asks the worker what these shapes are: the dimensions, boundaries and survey points among them, kept for the commands. A
   * question for the same shapes while one is out joins it: the selection asks when it changes, and a command's select waits
   * for the answer (`CommandHost.describe`).
   */
  prefetch(handles: readonly string[]): Promise<void> {
    if (handles.length === 0) return Promise.resolve();
    const key = [...handles].sort().join(',');
    if (this.asking !== null && this.asking.key === key) return this.asking.done;
    const done: Promise<void> = this.describeNow(handles).finally(() => {
      if (this.asking?.done === done) this.asking = null;
    });
    this.asking = { key, done };
    return done;
  }

  /** The question that is out, by its shapes. */
  private asking: { readonly key: string; readonly done: Promise<void> } | null = null;

  private async describeNow(handles: readonly string[]): Promise<void> {
    const answer = await this.ask({ kind: 'describe', handles });
    if (answer.kind !== 'describe') return;
    for (const dimension of answer.description.dimensions) this.described.set(dimension.handle, dimension);
    for (const boundary of answer.description.boundaries) this.boundaries.set(boundary.handle, boundary);
    for (const point of answer.description.points) this.points_.set(point.handle, point.row);
    for (const handle of answer.description.leaders) this.leaders.add(handle);
  }

  context(): AnnotContext | null {
    return this.provider?.() ?? this.builder;
  }

  // ---- AnnotationHost ----

  dimStyles(): readonly DimStyleInfo[] {
    return (this.snapshot?.dimStyles ?? []).map(({ name, style, uses }) => ({ name, style, uses: uses ?? null }));
  }

  currentDimStyle(): string | null {
    return this.snapshot?.currentDimStyle ?? null;
  }

  leaderStyles(): readonly LeaderStyleInfo[] {
    return (this.snapshot?.leaderStyles ?? []).map(({ name, style }) => ({ name, style, uses: null }));
  }

  currentLeaderStyle(): string | null {
    return this.snapshot?.currentLeaderStyle ?? null;
  }

  unitsPerMetre(): number {
    return this.snapshot?.unitsPerMetre ?? 1;
  }

  /** What a prefetched shape is, for the shape menu: a dimension, a leader, or neither (or not asked yet). */
  annotationKind(handle: string): 'dimension' | 'leader' | null {
    return this.described.has(handle) ? 'dimension' : this.leaders.has(handle) ? 'leader' : null;
  }

  /** Whether the dimension shows a number somebody typed (D23): its text is neither the measured one ('' or only `<>`) nor none (' '). */
  hasTypedNumber(handle: string): boolean {
    const text = this.described.get(handle)?.draft.text;
    return text !== undefined && text !== '' && text !== ' ' && text !== '<>';
  }

  dimension(entity: SelectedEntity) {
    return this.described.get(entity.handle)?.draft ?? null;
  }

  dimensionStyleOf(entity: SelectedEntity) {
    const found = this.described.get(entity.handle);
    return found === undefined ? null : { name: found.styleName, style: found.style, overrides: found.overrides };
  }

  lastDimension() {
    const last = this.snapshot?.lastDimension ?? null;
    return last === null ? null : { entity: { handle: last.handle, cell: null }, draft: last.draft };
  }

  boundary(entity: SelectedEntity) {
    return this.boundaries.get(entity.handle)?.line ?? null;
  }

  labelOptions(entity: SelectedEntity) {
    return this.boundaries.get(entity.handle)?.labelOptions ?? null;
  }

  /** The survey points among the entities, by their rows. They are asked with `prefetch`, when the selection is made. */
  points(entities: readonly SelectedEntity[]): readonly CoordinateRow[] {
    return this.pointRows(entities.map((entity) => entity.handle));
  }

  pointRows(handles: readonly string[]): readonly CoordinateRow[] {
    return handles.flatMap((handle) => this.points_.get(handle) ?? []);
  }

  legendItems(): readonly LegendItem[] {
    return this.legend ?? this.snapshot?.legendItems ?? [];
  }

  views(): readonly SheetViewFacts[] {
    return this.viewLookup?.() ?? [];
  }
}
