import { computed, effect, signal, untracked } from '@angular/core';
import type { KeptSurveyJob } from '@mintplayer/mercator-cad';
import type { CloudColors, CloudLook, CloudTiles, KeptCloud } from '@mintplayer/mercator-cloud';
import { boundsCenter, mat4Multiply, mat4RotateZ, mat4Translate, NodeSource, SceneNode, TiledCloud, type HeightRange, type Mat4, type SceneSource } from '@mintplayer/mercator-view3d';
import { OpenCloud } from '../clouds/point-clouds.service';
import type { StudioCloud } from '../viewer/cameras/camera-studio';
import type { CameraScene, SceneRef } from '../viewer/images/image-setup';
import { liesIn } from './project-coordinates';
import type { MemberCloud, ProjectMember } from './project-page';
import type { Lying, Placed } from './project-standing';

// The point clouds of a project in its 3D (docs/mercator_point_clouds_PRD.md D1, D2, D8, D10). One whose points are in this browser is drawn from its tiles,
// and of another one the box is.

export interface ProjectCloudsHost {
  members(): readonly ProjectMember[];
  /** There are no boards or enclosures to show. */
  alone(): boolean;
  /** Null when its points aren't in this browser, and aren't on the server (`stored`) to fetch (field notes PRD D55). `key` is the cloud's. */
  open(fingerprint: string, key: string, stored: boolean): Promise<OpenCloud | null>;
}

/** A cloud in the list beside the picture. */
export interface ListedCloud {
  readonly key: string;
  readonly name: string;
  readonly fingerprint: string;
  readonly points: number;
  readonly shown: boolean;
  /** Whether its points are here. One that isn't shown isn't asked for. */
  readonly state: 'reading' | 'here' | 'away' | 'failed';
  /** The files that it was made of, or the scans in them, by name. None while they aren't known, and for a cloud of one part. */
  readonly parts: readonly { readonly number: number; readonly name: string; readonly points: number; readonly shown: boolean }[];
}

/** A cloud as a project lists it: one that is gone has nothing to show. */
type Cloud = ProjectMember & { readonly cloud: MemberCloud };

const samePlace = (a: Placed, b: Placed): boolean => a.bend === b.bend && a.place.every((value, i) => value === b.place[i]);
const NOTHING: ReadonlySet<number> = new Set();
const NO_MOVES: ReadonlyMap<number, Mat4> = new Map();

/**
 * How the corrections a drawing keeps of a job move the scans of the job's cloud (docs/mercator_field_scans_PRD.md D23, D34), part by part, in
 * the cloud's own numbers (`unit` metres each): turned clockwise about its station's nail, then shifted with it. A part whose station the
 * corrections don't move, and a cloud that is no job's, have none.
 */
export function scanMoves(kept: Pick<KeptCloud, 'scans'>, jobs: readonly KeptSurveyJob[], unit = 1): ReadonlyMap<number, Mat4> {
  const scans = kept.scans;
  const job = scans === undefined ? undefined : jobs.find((one) => one.source === scans.source);
  if (scans === undefined || job === undefined) return NO_MOVES;
  const shifts = new Map(job.stations.map((shift) => [shift.record, shift]));
  const moves = new Map<number, Mat4>();
  scans.stations.forEach((record, part) => {
    const shift = record === null ? undefined : shifts.get(record);
    if (shift === undefined) return;
    const { x, y, dx, dy, dz, turn } = shift;
    moves.set(part, mat4Multiply(mat4Translate((x + dx) / unit, (y + dy) / unit, dz / unit), mat4Multiply(mat4RotateZ(-turn), mat4Translate(-x / unit, -y / unit, 0))));
  });
  return moves;
}

const sameMoves = (a: ReadonlyMap<number, Mat4>, b: ReadonlyMap<number, Mat4>): boolean =>
  a.size === b.size && [...a].every(([part, move]) => b.get(part)?.every((value, i) => value === move[i]) === true);

/** A cloud that has a look and a place of its own: that of a window, or of the pictures of cameras. */
class ShownCloud {
  readonly source: TiledCloud;
  private readonly tiles: CloudTiles;
  private look = '';
  private placed: Placed | null = null;
  private moves: ReadonlyMap<number, Mat4> = NO_MOVES;

  constructor(readonly of: OpenCloud) {
    this.tiles = of.tiles();
    this.source = new TiledCloud(this.tiles, 8_000_000);
  }

  put(placed: Placed): void {
    if (this.placed !== null && samePlace(this.placed, placed)) return;
    this.placed = placed;
    this.source.put(placed.place, placed.bend);
  }

  /** Its scans as the drawing's corrections put them (`scanMoves`). */
  move(moves: ReadonlyMap<number, Mat4>): void {
    if (sameMoves(this.moves, moves)) return;
    this.moves = moves;
    this.source.move(moves);
  }

  show(look: CloudLook): void {
    const said = `${look.colors} ${[...look.hidden].sort((a, b) => a - b).join()}`;
    if (said === this.look) return;
    this.look = said;
    this.tiles.show(look);
    this.source.renew();
  }
}

/** The edges of the box round a cloud, its corners converted where it is in another system than the project's (docs/mercator_field_scans_PRD.md D41). */
function boxSource({ box }: MemberCloud, { place, bend }: Placed): SceneSource {
  const at = (n: number): readonly number[] => {
    const [x, y, z] = [n & 1 ? box.maxX : box.minX, n & 2 ? box.maxY : box.minY, n & 4 ? box.maxZ : box.minZ];
    return bend === null ? [x, y, z] : [...bend.point(x, y), z];
  };
  // Counted from a corner: 32-bit numbers hold it wherever it is.
  const first = at(0);
  const corner = (n: number): number[] => at(n).map((value, axis) => value - first[axis]);
  const edges = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [1, 2, 4].flatMap((bit) => ((n & bit) === 0 ? [...corner(n), ...corner(n | bit)] : [])));
  return new NodeSource(Object.assign(new SceneNode(), { name: 'cloud', matrix: mat4Multiply(place, mat4Translate(first[0], first[1], first[2])), lines: Float32Array.from(edges), color: [0.6, 0.65, 0.75, 1] }));
}

/** Heights of its own, as they are in the scene. A cloud is turned about the way up alone. */
const inScene = ({ low, high }: HeightRange, place: Mat4): HeightRange => ({ low: low * place[10] + place[14], high: high * place[10] + place[14] });

/** To be made where effects can be: while its component is made. */
export class ProjectClouds {
  readonly colors = signal<CloudColors>('own');
  /** Null until the user, or a camera, chose. */
  private readonly chosen = signal<ReadonlySet<string> | null>(null);
  /** The parts that are left out, by the cloud's key. */
  private readonly without = signal<ReadonlyMap<string, ReadonlySet<number>>>(new Map());
  private readonly opened = signal<ReadonlyMap<string, OpenCloud | 'away' | 'failed'>>(new Map());
  private readonly opening = new Map<string, Promise<OpenCloud | null>>();
  /** Where each stands that has a place. */
  private readonly places = signal<ReadonlyMap<string, Placed>>(new Map());
  /** The corrections the project's drawings keep of their jobs: the scans of a job's cloud move with them (D34). */
  private readonly jobs = signal<readonly KeptSurveyJob[]>([], { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  private readonly pictures = new Map<string, ShownCloud>();

  private readonly all = computed(() => this.host.members().filter((member): member is Cloud => member.cloud != null));
  /** The keys of those that are shown: in a project without boards all of them, until one is switched off. */
  readonly shown = computed<ReadonlySet<string>>(
    () => {
      const [keys, chosen] = [this.all().map(({ key }) => key), this.chosen()];
      if (chosen === null) return new Set(this.host.alone() ? keys : []);
      return new Set(keys.filter((key) => chosen.has(key)));
    },
    { equal: (a, b) => a.size === b.size && [...a].every((key) => b.has(key)) },
  );
  readonly reading = computed(() => [...this.shown()].some((key) => !this.opened().has(key)));
  /** Whether one that is here is a cloud of a job's scans: the drawings' corrections are then wanted (`correct`). */
  readonly scanned = computed(() => [...this.opened().values()].some((cloud) => cloud instanceof OpenCloud && cloud.kept.scans !== undefined));

  readonly list = computed<readonly ListedCloud[]>(() => {
    const [shown, opened, without] = [this.shown(), this.opened(), this.without()];
    return this.all().map(({ key, name, cloud: { points, fingerprint } }) => {
      const now = opened.get(key);
      const off = without.get(key) ?? NOTHING;
      const parts = now instanceof OpenCloud && now.kept.names.length > 1 ? now.kept.names.map((part, number) => ({ number, name: part, points: now.kept.index.parts[number].count, shown: !off.has(number) })) : [];
      return {
        key,
        name: name ?? '',
        fingerprint,
        points,
        shown: shown.has(key),
        state: now === undefined ? 'reading' : now instanceof OpenCloud ? 'here' : now,
        parts: parts.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
      };
    });
  });

  readonly sources = signal<readonly SceneSource[]>([]);
  private readonly windows = new Map<string, ShownCloud>();
  private readonly boxes = new Map<string, { readonly placed: Placed; readonly source: SceneSource }>();

  /** The heights in the scene that most points of the shown clouds are at. */
  readonly heights = computed<readonly HeightRange[]>(() => {
    const opened = this.opened();
    return [...this.places()].flatMap(([key, { place }]) => {
      const cloud = opened.get(key);
      return cloud instanceof OpenCloud ? [inScene(cloud.measure.heights, place)] : [];
    });
  });

  constructor(private readonly host: ProjectCloudsHost) {
    effect(() => {
      const opened = this.opened();
      for (const key of this.shown()) if (!opened.has(key)) untracked(() => void this.read(key).catch(() => undefined));
    });
    effect(() => {
      const gone = [...this.opened()].flatMap(([key, cloud]) => (cloud instanceof OpenCloud && cloud.gone() ? [key] : []));
      if (gone.length === 0) return;
      for (const key of gone) this.opening.set(key, Promise.resolve(null));
      this.opened.update((now) => new Map([...now, ...gone.map((key) => [key, 'away'] as const)]));
    });
    effect(() => {
      const [places, opened, colors, without, jobs] = [this.places(), this.opened(), this.colors(), this.without(), this.jobs()];
      untracked(() => this.build(places, opened, (key) => ({ colors, hidden: without.get(key) ?? NOTHING }), jobs));
    });
  }

  /** The corrections the project's drawings keep of their jobs. */
  correct(jobs: readonly KeptSurveyJob[]): void {
    this.jobs.set(jobs);
  }

  switch(key: string, on: boolean): void {
    const next = new Set(this.shown());
    if (on) next.add(key);
    else next.delete(key);
    this.chosen.set(next);
  }

  switchPart(key: string, number: number, on: boolean): void {
    this.without.update((now) => {
      const parts = new Set(now.get(key));
      if (on) parts.delete(number);
      else parts.add(number);
      return new Map([...now, [key, parts]]);
    });
  }

  /** Its points came into this browser, or it is to be tried once more. */
  again(key: string): void {
    this.opening.delete(key);
    this.opened.update((now) => new Map([...now].filter(([one]) => one !== key)));
  }

  /** What each of these says about where it lies; that is known without its points. */
  lying(keys: ReadonlySet<string>): readonly Lying[] {
    return this.all().flatMap(({ key, id, name, cloud }) => {
      if (!keys.has(key)) return [];
      const { box, crs } = cloud;
      const unit = cloud.unit * 1000;
      const middle = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2].map((value) => value * cloud.unit);
      const [x, y] = middle;
      return [
        {
          key,
          name: name ?? '',
          of: cloud,
          crs,
          unit,
          box: [box.minX * unit, box.minY * unit, box.maxX * unit, box.maxY * unit] as const,
          placed: crs !== null && liesIn(crs, x, y),
          leftOf: (origin) => box.minX * unit - origin.x * 1000,
          origin: async () => {
            // In the middle of most of its points, where those are lowest: a stray one can be far beside them, or below the ground.
            const measure = (await this.read(key).catch(() => null))?.measure;
            const [east, north] = measure === undefined ? middle : boundsCenter(measure.main).map((value) => value * cloud.unit);
            return { crs: crs!, x: Math.round(east), y: Math.round(north), z: Math.floor((measure?.heights.low ?? box.minZ) * cloud.unit) };
          },
          page: ['/po', 'pointcloud', id],
        },
      ];
    });
  }

  /** Where they stand, and how each is converted into the project's system first; of one that isn't among them nothing is drawn. */
  put(places: ReadonlyMap<string, Placed>): void {
    this.places.update((now) => (now.size === places.size && [...places].every(([key, place]) => now.has(key) && samePlace(now.get(key)!, place)) ? now : places));
  }

  // ---- the cameras ----

  scene(): readonly SceneRef[] {
    const [shown, without] = [this.shown(), this.without()];
    return this.all()
      .flatMap(({ id, key }): SceneRef[] => {
        if (!shown.has(key)) return [{ kind: 'cloud', id }];
        const off = [...(without.get(key) ?? NOTHING)].sort((a, b) => a - b);
        return off.length === 0 ? [] : [{ kind: 'cloud', id, layers: off.map(String) }];
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  show(scene: CameraScene): void {
    this.chosen.set(this.seenBy(scene));
    this.without.set(new Map(this.all().map(({ id, key }) => [key, partsOff(scene, id)])));
    this.colors.set(scene.drawing?.cloudColors ?? 'own');
  }

  /** The keys of those in a camera's picture: it names what it leaves out, and one from before heights were kept with it shows none. */
  seenBy({ hidden, drawing }: CameraScene): ReadonlySet<string> {
    if (drawing == null) return new Set();
    const off = new Set(hidden.flatMap(({ kind, id, layers = [] }) => (kind === 'cloud' && layers.length === 0 ? [id] : [])));
    return new Set(this.all().flatMap(({ id, key }) => (off.has(id) ? [] : [key])));
  }

  /** A cloud of a camera's picture, as it sees it. Fails when its points aren't here: a picture without them would be another picture. */
  async pictured(key: string, placed: Placed, scene: CameraScene): Promise<StudioCloud> {
    const { id, name } = this.all().find((one) => one.key === key)!;
    const cloud = await this.read(key);
    if (cloud === null) throw new Error(`The points of ${name} are not in this browser.`);
    let one = this.pictures.get(key);
    if (one?.of !== cloud) this.pictures.set(key, (one = new ShownCloud(cloud)));
    one.show({ colors: scene.drawing?.cloudColors ?? 'own', hidden: partsOff(scene, id) });
    one.put(placed);
    one.move(scanMoves(cloud.kept, this.jobs(), this.unitOf(key)));
    return { source: one.source, heights: inScene(cloud.measure.heights, placed.place) };
  }

  /** No more pictures are made: what was read for them is let go. */
  camerasClosed(): void {
    this.pictures.clear();
  }

  private read(key: string): Promise<OpenCloud | null> {
    let opening = this.opening.get(key);
    if (opening !== undefined) return opening;
    const { fingerprint, stored } = this.all().find((one) => one.key === key)!.cloud;
    opening = this.host.open(fingerprint, key, stored === true);
    this.opening.set(key, opening);
    const told = (state: OpenCloud | 'away' | 'failed'): void => {
      if (this.opening.get(key) === opening) this.opened.update((now) => new Map([...now, [key, state]]));
    };
    opening.then(
      (cloud) => told(cloud ?? 'away'),
      () => told('failed'),
    );
    return opening;
  }

  private unitOf(key: string): number {
    return this.all().find((one) => one.key === key)?.cloud.unit ?? 1;
  }

  private build(places: ReadonlyMap<string, Placed>, opened: ReadonlyMap<string, OpenCloud | 'away' | 'failed'>, lookOf: (key: string) => CloudLook, jobs: readonly KeptSurveyJob[]): void {
    for (const key of this.windows.keys()) if (this.windows.get(key)!.of !== opened.get(key) || !places.has(key)) this.windows.delete(key);
    const sources = [...places].flatMap(([key, placed]) => {
      const cloud = opened.get(key);
      if (cloud instanceof OpenCloud) {
        const one = this.windows.get(key) ?? new ShownCloud(cloud);
        this.windows.set(key, one);
        one.show(lookOf(key));
        one.put(placed);
        one.move(scanMoves(cloud.kept, jobs, this.unitOf(key)));
        return [one.source];
      }
      const member = this.all().find((one) => one.key === key);
      if (cloud === undefined || member === undefined) return [];
      let box = this.boxes.get(key);
      if (box === undefined || !samePlace(box.placed, placed)) this.boxes.set(key, (box = { placed, source: boxSource(member.cloud, placed) }));
      return [box.source];
    });
    this.sources.update((now) => (now.length === sources.length && now.every((source, i) => source === sources[i]) ? now : sources));
  }
}

const partsOff = ({ hidden }: CameraScene, id: string): ReadonlySet<number> => new Set(hidden.flatMap((one) => (one.kind === 'cloud' && one.id === id ? (one.layers ?? []).map(Number) : [])));
