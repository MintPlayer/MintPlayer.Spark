import { computed, effect, signal, untracked } from '@angular/core';
import type { Box2 } from '@mintplayer/mercator-enclosure';
import { mat4Multiply, type HeightRange, type Mat4, type SceneSource } from '@mintplayer/mercator-view3d';
import type { AssemblyDrawings } from '../viewer/assembly/assembly3d.component';
import type { StudioDrawing } from '../viewer/cameras/camera-studio';
import { MILLIMETRES, type SceneMeasure } from '../viewer/cuts/scene-cuts';
import type { CameraScene } from '../viewer/images/image-setup';
import { heightsOf, hiddenInPlan, inMillimetres } from '../viewer/space/drawing-in-space';
import { FollowedInSpace } from '../viewer/space/followed-in-space';
import { StoredDrawings, type StoredDrawing } from '../viewer/space/stored-drawings';
import { besideRow, placeOf, type Stand } from './project-3d';
import { boxOf, hasCoordinates, leftOf, originFrom, placeByCoordinates, type ProjectOrigin } from './project-coordinates';
import type { ProjectMember, ProjectPlace } from './project-page';

// The ordinary drawings of a project in its 3D (docs/mercator_3d_views_PRD.md D27). One with coordinates in the project's system stands at them; another
// one stands beside the rest, or where it was put by hand.

export interface ProjectDrawingsHost {
  /** The project's ordinary drawings; an enclosure's isn't one of them, since it shows as its case. */
  drawings(): readonly ProjectMember[];
  /** There are no boards or enclosures to show: the drawings are what there is. */
  alone(): boolean;
  /** Whether it is known where everything else stands. */
  placed(): boolean;
  places(): readonly ProjectPlace[];
  origin(): ProjectOrigin | null;
  /** The project had no point at 0, and this is what it gets. Never rejects, and `origin` has one after it. */
  keepOrigin(origin: ProjectOrigin): Promise<void>;
  keepPlaces(places: readonly ProjectPlace[]): void;
}

/** An open drawing in the project's 3D. */
export interface StandingDrawing {
  readonly key: string;
  readonly name: string;
  readonly drawing: StoredDrawing;
  readonly box: Box2;
  /** Null for one with coordinates while the project's point at 0 isn't known. */
  readonly place: Mat4 | null;
  /** Where it stands beside the rest; null for one at its own coordinates. */
  readonly stand: Stand | null;
  /** It has coordinates, and not in the project's system. */
  readonly elsewhere: boolean;
}

/** How many are shown at first in a project of drawings alone: each is a worker with the whole drawing in it. */
const AT_FIRST = 4;

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((key) => b.has(key));
const wantedOf = (members: readonly ProjectMember[]) => members.map(({ key, modified }) => ({ key, version: modified ?? '' }));

/** To be made where effects can be: while its component is made. */
export class ProjectDrawings implements AssemblyDrawings {
  /** How many times larger the heights are shown than they are. */
  readonly stretch = signal(1);
  readonly byHeight = signal(false);
  /** Null until the user, or a camera, chose. */
  private readonly chosen = signal<ReadonlySet<string> | null>(null);
  /** The keys of those that are shown. */
  readonly shown = computed<ReadonlySet<string>>(
    () => {
      const keys = this.host.drawings().map(({ key }) => key);
      const chosen = this.chosen();
      if (chosen === null) return new Set(this.host.alone() ? keys.slice(0, AT_FIRST) : []);
      return new Set(keys.filter((key) => chosen.has(key)));
    },
    { equal: same },
  );
  /** The stretch of everything's height above 0: without a drawing there is none. */
  readonly stretched = computed(() => (this.shown().size === 0 ? 1 : this.stretch()));

  /** In metres and as the coordinates of the drawings are, as the heights; without drawings in a board's millimetres. */
  readonly measure = computed<SceneMeasure>(() => {
    const { x, y, z } = this.host.origin() ?? { x: 0, y: 0, z: 0 };
    return this.shown().size === 0 ? MILLIMETRES : { unit: 1000, origin: [x, y, z] };
  });

  private readonly seen = new Map<string, FollowedInSpace>();
  readonly sources = signal<readonly SceneSource[]>([]);
  /** Counts what came since: the sources are no signals. */
  private readonly arrivals = signal(0);
  /** A part of a drawing couldn't be read. */
  private readonly gaps = signal(false);
  private finding: Promise<void> | null = null;

  readonly standing = computed(() => {
    const [shown, open] = [this.shown(), this.stored.open()];
    return this.stand(new Map([...open].filter(([key]) => shown.has(key))), this.stretched());
  });
  readonly elsewhere = computed(() => this.standing().filter(({ elsewhere }) => elsewhere));
  /** The names of those that couldn't be opened. */
  readonly failed = computed(() => {
    const [failed, shown] = [this.stored.failed(), this.shown()];
    return this.host.drawings().flatMap(({ key, name }) => (failed.has(key) && shown.has(key) ? [name ?? ''] : []));
  });
  readonly incomplete = this.gaps.asReadonly();

  readonly facts = computed(() => {
    this.arrivals();
    const sources = [...this.seen.values()].map(({ source }) => source);
    const [open, failed] = [this.stored.open(), this.stored.failed()];
    let [read, all, solids, full, done] = [0, 0, 0, false, [...this.shown()].every((key) => open.has(key) || failed.has(key))];
    for (const { progress, solids: marked } of sources) {
      [read, all, solids] = [read + progress.read, all + progress.all, solids + marked];
      full ||= progress.full;
      done &&= progress.read === progress.all || progress.full;
    }
    return { read, all, solids, full, reading: !done, some: sources.some((source) => source.bounds() !== null), heights: heightsOf(sources) };
  });
  readonly heights = computed<HeightRange | null>(() => (this.byHeight() ? this.facts().heights : null));
  /** The ends of the colours, in metres. */
  readonly ends = computed<HeightRange | null>(() => {
    const heights = this.heights();
    if (heights === null) return null;
    const metres = (mm: number): number => mm / 1000 / this.stretched() + (this.host.origin()?.z ?? 0);
    return { low: metres(heights.low), high: metres(heights.high) };
  });

  constructor(
    private readonly host: ProjectDrawingsHost,
    private readonly stored = new StoredDrawings(),
  ) {
    effect(() => {
      const [drawings, shown] = [this.host.drawings(), this.shown()];
      untracked(() => this.stored.want('window', wantedOf(drawings.filter(({ key }) => shown.has(key)))));
    });
    effect(() => {
      const standing = this.standing();
      untracked(() => {
        this.show3d(standing);
        void this.findOrigin(standing);
      });
    });
    // Where one is put the first time is kept, so that it doesn't move when another one is hidden or taken out. Not before it is known where those with coordinates
    // stand: the others keep clear of them.
    effect(() => {
      if (!this.host.placed() || this.standing().some(({ place }) => place === null)) return;
      const known = new Set(this.host.places().map(({ unit }) => unit));
      const first = this.standing().flatMap(({ key, stand }) => (stand === null || known.has(key) ? [] : [{ unit: key, ...stand }]));
      if (first.length > 0) untracked(() => this.host.keepPlaces(first));
    });
  }

  switch(key: string, on: boolean): void {
    const next = new Set(this.shown());
    if (on) next.add(key);
    else next.delete(key);
    this.chosen.set(next);
  }

  /** What couldn't be read is asked for again. */
  retry(): void {
    this.gaps.set(false);
    this.stored.retry();
    for (const { source } of this.seen.values()) source.changed([]);
  }

  stop(): void {
    for (const one of this.seen.values()) one.stop();
    this.seen.clear();
    this.stored.stop();
  }

  // ---- the cameras ----

  scene(): Pick<CameraScene, 'hidden' | 'drawing'> {
    const shown = this.shown();
    const hidden = this.host.drawings().flatMap(({ id, key }) => (shown.has(key) ? [] : [id]));
    return { hidden: hidden.sort().map((id) => ({ kind: 'drawing', id })), drawing: { stretch: this.stretched(), byHeight: this.byHeight() } };
  }

  show(scene: CameraScene): void {
    this.chosen.set(new Set(this.of(scene).map(({ key }) => key)));
    this.stretch.set(scene.drawing?.stretch ?? 1);
    this.byHeight.set(scene.drawing?.byHeight ?? false);
  }

  /** The drawings in a camera's picture, opened for it, as it sees them. */
  async forCamera(scene: CameraScene): Promise<readonly StudioDrawing[]> {
    const members = this.of(scene);
    const open = await this.stored.whole('pictures', wantedOf(members));
    const drawings = new Map(members.map(({ key }, i) => [key, open[i]]));
    const stand = (): readonly StandingDrawing[] => this.stand(drawings, scene.drawing?.stretch ?? 1);
    await this.findOrigin(stand());
    return stand().map(({ name, drawing: { space, layers }, place }) => {
      if (place === null) throw new Error(`It could not be found out where ${name} lies.`);
      return { space, look: { place, layers, hidden: hiddenInPlan(layers) } };
    });
  }

  /** No more pictures are made. */
  camerasClosed(): void {
    this.stored.want('pictures', []);
  }

  /** What a camera sees of them: it names what it leaves out. One from before drawings were shown here has none. */
  private of({ hidden, drawing }: CameraScene): readonly ProjectMember[] {
    if (drawing == null) return [];
    const off = new Set(hidden.flatMap(({ kind, id }) => (kind === 'drawing' ? [id] : [])));
    return this.host.drawings().filter(({ id }) => !off.has(id));
  }

  // ---- where they stand ----

  private stand(open: ReadonlyMap<string, StoredDrawing>, stretch: number): readonly StandingDrawing[] {
    const origin = this.host.origin();
    const all = this.host.drawings().flatMap(({ key, name }) => {
      const drawing = open.get(key);
      const box = drawing === undefined ? null : boxOf(drawing);
      return drawing === undefined || box === null ? [] : [{ key, name: name ?? '', drawing, box, placed: hasCoordinates(drawing) }];
    });
    const elsewhere = ({ drawing, placed }: (typeof all)[number]): boolean => placed && origin !== null && drawing.crs !== origin.crs;
    const from = origin === null ? 0 : Math.min(0, ...all.filter((one) => one.placed && !elsewhere(one)).map(({ drawing }) => leftOf(drawing, origin)));
    const beside = besideRow(
      // Heights are above the sea in every system, so one from another system stands as high as it is.
      all.filter((one) => !one.placed || elsewhere(one)).map((one) => ({ key: one.key, box: one.box, z: elsewhere(one) ? -origin!.z * 1000 : 0 })),
      this.host.places(),
      from,
    );
    return all.map((one): StandingDrawing => {
      const { key, name, drawing, box } = one;
      const { unit } = drawing;
      const stand = beside.get(key) ?? null;
      const own = origin === null ? null : placeByCoordinates(origin, unit, stretch);
      return { key, name, drawing, box, stand, elsewhere: elsewhere(one), place: stand === null ? own : mat4Multiply(placeOf(stand, box, stretch), inMillimetres(unit, stretch)) };
    });
  }

  /** The first drawing with coordinates gives the project its point at 0. */
  private findOrigin(standing: readonly StandingDrawing[]): Promise<void> {
    const first = standing.find(({ place }) => place === null);
    if (first === undefined) return Promise.resolve();
    return (this.finding ??= originFrom(first.drawing)
      .then((origin) => (this.host.origin() === null ? this.host.keepOrigin(origin) : undefined))
      // It can't be read, or it was closed meanwhile: the next one that is shown gives the point.
      .catch(() => {
        if (this.stored.open().get(first.key) === first.drawing) this.gaps.set(true);
      })
      .finally(() => (this.finding = null)));
  }

  private show3d(standing: readonly StandingDrawing[]): void {
    const here = new Map(standing.map((one) => [one.key, one]));
    for (const [key, one] of [...this.seen]) {
      if (here.get(key)?.place != null) continue;
      one.stop();
      this.seen.delete(key);
    }
    for (const { key, drawing, place } of standing) {
      if (place === null) continue;
      let one = this.seen.get(key);
      if (one === undefined) {
        one = new FollowedInSpace(
          drawing,
          () => this.arrived(),
          () => this.gaps.set(true),
        );
        this.seen.set(key, one);
      }
      one.put(drawing, place);
    }
    if (this.seen.size === 0) this.gaps.set(false);
    this.arrived();
  }

  private arrived(): void {
    const sources = [...this.seen.values()].map(({ source }) => source);
    this.sources.update((now) => (now.length === sources.length && now.every((source, i) => source === sources[i]) ? now : sources));
    this.arrivals.update((n) => n + 1);
  }
}
