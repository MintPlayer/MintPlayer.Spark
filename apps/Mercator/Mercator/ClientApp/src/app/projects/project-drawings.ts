import { computed, effect, signal, untracked } from '@angular/core';
import { bd72GridLoaded } from '@mintplayer/mercator-core';
import type { HeightRange, SceneSource } from '@mintplayer/mercator-view3d';
import type { AssemblyDrawings } from '../viewer/assembly/assembly3d.component';
import type { StudioCloud, StudioDrawing } from '../viewer/cameras/camera-studio';
import { MILLIMETRES, type SceneMeasure } from '../viewer/cuts/scene-cuts';
import { loadLambertGrid } from '../viewer/crs/lambert-grid';
import type { CameraScene } from '../viewer/images/image-setup';
import { heightsOf, hiddenInPlan, together } from '../viewer/space/drawing-in-space';
import { FollowedInSpace } from '../viewer/space/followed-in-space';
import { StoredDrawings, type StoredDrawing } from '../viewer/space/stored-drawings';
import type { ProjectClouds } from './project-clouds';
import { boxOf, conversionOf, hasCoordinates, leftOf, originFrom, type Conversion, type ProjectOrigin } from './project-coordinates';
import type { ProjectMember, ProjectPlace } from './project-page';
import { standing, type Lying, type Placed, type Standing } from './project-standing';

// The ordinary drawings of a project in its 3D (docs/mercator_3d_views_PRD.md D27), and where its point clouds stand among them. One with coordinates
// stands at them, converted when they are in another system than the project's (docs/mercator_field_scans_PRD.md D41); one without stands beside the
// rest, or where it was put by hand.

export interface ProjectDrawingsHost {
  /** The project's ordinary drawings; an enclosure's isn't one of them, since it shows as its case. */
  drawings(): readonly ProjectMember[];
  readonly clouds: ProjectClouds;
  /** There are no boards or enclosures to show: the drawings are what there is. */
  alone(): boolean;
  /** Whether it is known where everything else stands. */
  placed(): boolean;
  places(): readonly ProjectPlace[];
  origin(): ProjectOrigin | null;
  /** The project had no point at 0, and this is what it gets. Never rejects, and `origin` has one after it. */
  keepOrigin(origin: ProjectOrigin): Promise<void>;
  keepPlaces(places: readonly ProjectPlace[]): void;
  /** The keys of those that aren't shown until the user, or a camera, wants them. */
  aside?(): ReadonlySet<string>;
}

/** How many are shown at first in a project of drawings alone: each is a worker with the whole drawing in it. */
const AT_FIRST = 4;

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((key) => b.has(key));
const wantedOf = (members: readonly ProjectMember[]) => members.map(({ key, modified }) => ({ key, version: modified ?? '' }));

/** Of those that have a place. */
const placesOf = (standing: readonly Standing[]): ReadonlyMap<string, Placed> =>
  new Map(standing.flatMap(({ key, place, conversion }) => (place === null ? [] : [[key, { place, bend: conversion }] as const])));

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
      if (chosen === null) return new Set(this.host.alone() ? keys.filter((key) => this.host.aside?.().has(key) !== true).slice(0, AT_FIRST) : []);
      return new Set(keys.filter((key) => chosen.has(key)));
    },
    { equal: same },
  );
  /** There is a drawing or a point cloud among the boards. */
  readonly some = computed(() => this.shown().size > 0 || this.host.clouds.shown().size > 0);
  /** The stretch of everything's height above 0: among boards alone there is none. */
  readonly stretched = computed(() => (this.some() ? this.stretch() : 1));

  /** In metres and as the coordinates of the drawings are, as the heights; without drawings in a board's millimetres. */
  readonly measure = computed<SceneMeasure>(() => {
    const { x, y, z } = this.host.origin() ?? { x: 0, y: 0, z: 0 };
    return this.some() ? { unit: 1000, origin: [x, y, z] } : MILLIMETRES;
  });

  private readonly seen = new Map<string, FollowedInSpace>();
  private readonly drawn = signal<readonly SceneSource[]>([]);
  readonly sources = computed(() => [...this.drawn(), ...this.host.clouds.sources()]);
  /** Counts what came since: the sources are no signals. */
  private readonly arrivals = signal(0);
  /** A part of a drawing couldn't be read. */
  private readonly gaps = signal(false);
  private finding: Promise<void> | null = null;

  readonly standing = computed(() => {
    const [shown, open, clouds] = [this.shown(), this.stored.open(), this.host.clouds];
    return this.stand([...this.lying(new Map([...open].filter(([key]) => shown.has(key)))), ...clouds.lying(clouds.shown())], this.stretched());
  });
  /** Those whose coordinates are in another system than the project's. */
  readonly converted = computed(() => this.standing().filter(({ conversion }) => conversion !== null));
  /** Whether NGI's grid was read: a conversion across BD72 is made again with it. */
  private readonly gridRead = signal(bd72GridLoaded());
  private gridAsked = false;
  /** The conversions, kept, so that what is drawn is converted once: by its systems, its unit and whether the grid was read. */
  private readonly conversions = new Map<string, Conversion>();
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
    const { clouds } = this.host;
    const some = clouds.sources().length > 0 || sources.some((source) => source.bounds() !== null);
    return { read, all, solids, full, reading: !done || clouds.reading(), some, heights: together([heightsOf(sources), ...clouds.heights()]) };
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
    /** NGI's grid; false when it can't be had. */
    private readonly readGrid: () => Promise<boolean> = loadLambertGrid,
  ) {
    // A conversion across BD72 is decimetres off until NGI's grid is read, and is made again then.
    effect(() => {
      if (this.gridAsked || !this.converted().some(({ conversion }) => conversion!.approximate)) return;
      this.gridAsked = true;
      void this.readGrid().then((read) => this.gridRead.set(read));
    });
    effect(() => {
      const [drawings, shown] = [this.host.drawings(), this.shown()];
      untracked(() => this.stored.want('window', wantedOf(drawings.filter(({ key }) => shown.has(key)))));
    });
    // A cloud of a job's scans moves with the corrections a drawing keeps of the job (docs/mercator_field_scans_PRD.md D34), whether that drawing is
    // shown or not: which one keeps them is known only once it is open.
    effect(() => {
      const [drawings, scanned] = [this.host.drawings(), this.host.clouds.scanned()];
      untracked(() => this.stored.want('scans', scanned ? wantedOf(drawings) : []));
    });
    effect(() => {
      const jobs = [...this.stored.open().values()].flatMap((drawing) => drawing.jobs());
      untracked(() => this.host.clouds.correct(jobs));
    });
    effect(() => {
      const standing = this.standing();
      untracked(() => {
        this.show3d(standing);
        this.host.clouds.put(placesOf(standing));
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
    const { clouds } = this.host;
    return {
      hidden: [...hidden.sort().map((id) => ({ kind: 'drawing', id }) as const), ...clouds.scene()],
      drawing: { stretch: this.stretched(), byHeight: this.byHeight(), cloudColors: clouds.colors() },
    };
  }

  show(scene: CameraScene): void {
    this.chosen.set(new Set(this.of(scene).map(({ key }) => key)));
    this.stretch.set(scene.drawing?.stretch ?? 1);
    this.byHeight.set(scene.drawing?.byHeight ?? false);
    this.host.clouds.show(scene);
  }

  /** The drawings and the clouds in a camera's picture, opened for it, as it sees them. */
  async forCamera(scene: CameraScene): Promise<readonly (StudioDrawing | StudioCloud)[]> {
    const members = this.of(scene);
    const open = await this.stored.whole('pictures', wantedOf(members));
    const drawings = new Map(members.map(({ key }, i) => [key, open[i]]));
    const { clouds } = this.host;
    const lying = [...this.lying(drawings), ...clouds.lying(clouds.seenBy(scene))];
    const stand = (): readonly Standing[] => this.stand(lying, scene.drawing?.stretch ?? 1);
    await this.findOrigin(stand());
    return Promise.all(
      stand().map(async ({ key, name, place, conversion }) => {
        if (place === null) throw new Error(`It could not be found out where ${name} lies.`);
        const drawing = drawings.get(key);
        if (drawing === undefined) return clouds.pictured(key, { place, bend: conversion }, scene);
        const { space, layers } = drawing;
        return { space, look: { place, bend: conversion, layers, hidden: hiddenInPlan(layers) } };
      }),
    );
  }

  /** No more pictures are made. */
  camerasClosed(): void {
    this.stored.want('pictures', []);
    this.host.clouds.camerasClosed();
  }

  /** What a camera sees of them: it names what it leaves out. One from before drawings were shown here has none. */
  private of({ hidden, drawing }: CameraScene): readonly ProjectMember[] {
    if (drawing == null) return [];
    const off = new Set(hidden.flatMap(({ kind, id }) => (kind === 'drawing' ? [id] : [])));
    return this.host.drawings().filter(({ id }) => !off.has(id));
  }

  // ---- where they stand ----

  private stand(all: readonly Lying[], stretch: number): readonly Standing[] {
    // Read here, so that they stand anew once NGI's grid is read.
    this.gridRead();
    return standing(all, this.host.origin(), this.host.places(), stretch, (from, to, unit) => this.conversion(from, to, unit));
  }

  private conversion(from: string, to: string, unit: number): Conversion {
    const key = `${from} ${to} ${unit} ${bd72GridLoaded()}`;
    let made = this.conversions.get(key);
    if (made === undefined) this.conversions.set(key, (made = conversionOf(from, to, unit)));
    return made;
  }

  /** What the open drawings say about where they lie. */
  private lying(open: ReadonlyMap<string, StoredDrawing>): readonly Lying[] {
    return this.host.drawings().flatMap(({ key, name }) => {
      const drawing = open.get(key);
      const box = drawing === undefined ? null : boxOf(drawing);
      if (drawing === undefined || box === null) return [];
      return [
        {
          key,
          name: name ?? '',
          of: drawing,
          crs: drawing.crs,
          unit: drawing.unit,
          box,
          placed: hasCoordinates(drawing),
          leftOf: (origin) => leftOf(drawing, origin),
          origin: () => originFrom(drawing),
          page: ['/d', `drawings/${key}`],
        },
      ];
    });
  }

  /** The first one with coordinates gives the project its point at 0. */
  private findOrigin(standing: readonly Standing[]): Promise<void> {
    const first = standing.find(({ place }) => place === null);
    if (first === undefined) return Promise.resolve();
    return (this.finding ??= first
      .origin()
      .then((origin) => (this.host.origin() === null ? this.host.keepOrigin(origin) : undefined))
      // It can't be read, or it was closed meanwhile: the next one that is shown gives the point.
      .catch(() => {
        if (this.standing().some((one) => one.key === first.key && one.of === first.of)) this.gaps.set(true);
      })
      .finally(() => (this.finding = null)));
  }

  private show3d(standing: readonly Standing[]): void {
    const [places, open] = [placesOf(standing), this.stored.open()];
    for (const [key, one] of [...this.seen]) {
      if (places.has(key)) continue;
      one.stop();
      this.seen.delete(key);
    }
    for (const [key, { place, bend }] of places) {
      const drawing = open.get(key);
      if (drawing === undefined) continue;
      let one = this.seen.get(key);
      if (one === undefined) {
        one = new FollowedInSpace(
          drawing,
          () => this.arrived(),
          () => this.gaps.set(true),
        );
        this.seen.set(key, one);
      }
      one.put(drawing, place, bend);
    }
    if (this.seen.size === 0) this.gaps.set(false);
    this.arrived();
  }

  private arrived(): void {
    const sources = [...this.seen.values()].map(({ source }) => source);
    this.drawn.update((now) => (now.length === sources.length && now.every((source, i) => source === sources[i]) ? now : sources));
    this.arrivals.update((n) => n + 1);
  }
}
