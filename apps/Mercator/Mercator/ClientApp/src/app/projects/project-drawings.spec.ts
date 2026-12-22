import { computed, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { transformPoint } from '@mintplayer/mercator-view3d';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioDrawing } from '../viewer/cameras/camera-studio';
import type { CameraScene } from '../viewer/images/image-setup';
import { FakeDrawings, layer } from '../viewer/space/space-test-kit';
import { StoredDrawings } from '../viewer/space/stored-drawings';
import type { OpenCloud } from '../clouds/point-clouds.service';
import { ProjectClouds } from './project-clouds';
import type { ProjectOrigin } from './project-coordinates';
import { ProjectDrawings } from './project-drawings';
import type { ProjectMember, ProjectPlace } from './project-page';

// The ordinary drawings of a project in its 3D (docs/mercator_3d_views_PRD.md D27), and its point clouds among them.

const member = (key: string): ProjectMember => ({ type: 'drawing', kind: 'drawing', id: `drawings/${key}`, key, name: key.toUpperCase(), modified: '1', available: true });
const SCENE: CameraScene = { board: null, cases: 'clear', lids: true, apart: 0, hidden: [], implementations: [] };

describe('ProjectDrawings', () => {
  let workers: FakeDrawings;
  let members: WritableSignal<readonly ProjectMember[]>;
  let alone: WritableSignal<boolean>;
  let places: WritableSignal<readonly ProjectPlace[]>;
  let origin: WritableSignal<ProjectOrigin | null>;
  let kept: ProjectPlace[];
  let clouds: ProjectClouds;
  let cloudMembers: WritableSignal<readonly ProjectMember[]>;
  /** How many times NGI's grid was asked for: jsdom can't fetch it. */
  let gridAsked: number;

  const made = (): ProjectDrawings =>
    TestBed.runInInjectionContext(
      () =>
        new ProjectDrawings(
          {
            drawings: members,
            clouds,
            alone,
            placed: () => true,
            places,
            origin,
            keepOrigin: async (found) => origin.set(found),
            keepPlaces: (all) => {
              kept.push(...all);
              places.update((now) => [...now, ...all]);
            },
          },
          new StoredDrawings(workers.start),
          async () => {
            gridAsked++;
            return false;
          },
        ),
    );
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve));
    }
  };

  beforeEach(() => {
    workers = new FakeDrawings();
    workers.drawings.set('street', { at: [152_000, 168_000] });
    workers.drawings.set('pipes', { at: [152_010, 168_000], heights: [30, 30, 30] });
    workers.drawings.set('new', { at: [654_000, 670_000], crs: 'EPSG:3812' });
    workers.drawings.set('plan', { at: [500, 300], insUnits: 4, heights: [null, null, null] });
    members = signal(['street', 'pipes', 'plan', 'new', 'five'].map(member));
    alone = signal(true);
    places = signal([]);
    origin = signal(null);
    kept = [];
    gridAsked = 0;
    cloudMembers = signal([]);
    clouds = TestBed.runInInjectionContext(() => new ProjectClouds({ members: cloudMembers, alone, open: async (): Promise<OpenCloud | null> => null }));
  });

  it('shows the first four in a project of drawings alone, and none beside boards until one is switched on', async () => {
    const drawings = made();
    expect([...drawings.shown()]).toEqual(['street', 'pipes', 'plan', 'new']);
    alone.set(false);
    await settle();
    expect([drawings.shown().size, workers.opened, drawings.facts()]).toEqual([0, [], { read: 0, all: 0, solids: 0, full: false, reading: false, some: false, heights: null }]);
    drawings.switch('street', true);
    await settle();
    expect([workers.opened, drawings.sources().length, drawings.facts().some]).toEqual([['street'], 1, true]);
    drawings.switch('street', false);
    await settle();
    expect([workers.stopped, drawings.sources()]).toEqual([['street'], []]);
  });

  it('puts those with the project\'s system at their coordinates, about a point that the first one gives', async () => {
    const drawings = made();
    await settle();
    // The ground in the middle of the street, of the cells nearest to it.
    expect(origin()).toEqual({ crs: 'EPSG:31370', x: 152_000, y: 168_000, z: 41 });
    const place = (key: string) => drawings.standing().find((one) => one.key === key)!.place!;
    expect(transformPoint(place('street'), [152_000, 168_001, 42])).toEqual([0, 1000, 1000]);
    expect(transformPoint(place('pipes'), [152_010, 168_000, 30])).toEqual([10_000, 0, -11_000]);
    drawings.stretch.set(5);
    expect(transformPoint(place('pipes'), [152_010, 168_000, 30])).toEqual([10_000, 0, -55_000]);
  });

  it('converts one with coordinates in another system into the project\'s, puts those without beside the rest, and keeps where they stand', async () => {
    // docs/mercator_field_scans_PRD.md D41.
    const drawings = made();
    await settle();
    expect(kept.map(({ unit, y, z, turn }) => [unit, y, z, turn])).toEqual([['plan', -5, 0, 0]]);
    const [street, other] = ['street', 'new'].map((key) => drawings.standing().find((one) => one.key === key)!);
    expect([street.conversion, other.stand, other.conversion?.from, drawings.converted().map(({ key }) => key)]).toEqual([null, null, 'EPSG:3812', ['new']]);
    // Lambert 2008's numbers are some 500 km larger: converted, it stands at its place, 2 or 3 km from the street, as high above the sea.
    const [x, y] = other.conversion!.point(654_000, 670_000);
    const there = transformPoint(other.place!, [x, y, 41]);
    expect([Math.hypot(there[0], there[1]) > 1_500_000, Math.hypot(there[0], there[1]) < 3_500_000, there[2]]).toEqual([true, true, 0]);
    // Without NGI's grid, which was asked for once, it is converted approximately.
    expect([other.conversion!.approximate, gridAsked]).toEqual([true, 1]);
    // The plan is 210 mm wide, and to the left of the street.
    expect(kept[0].x).toBe(street.box[0] - 152_000_000 - 240);

    // The plan is hidden: where it stands stays. The project in Lambert 2008: the street and the pipes are converted, the other one isn't.
    drawings.switch('plan', false);
    await settle();
    expect(kept.length).toBe(1);
    origin.set({ crs: 'EPSG:3812', x: 654_000, y: 670_000, z: 40 });
    await settle();
    expect(drawings.converted().map(({ key }) => key)).toEqual(['street', 'pipes']);
    expect(drawings.standing().find(({ key }) => key === 'new')!.conversion).toBeNull();
  });

  it('gives the heights of all of them together, in metres at the ends of the colours', async () => {
    members.set([member('street'), member('pipes')]);
    const drawings = made();
    await settle();
    // jsdom has no WebGL, so nothing asks for the cells by drawing.
    await Promise.all(drawings.sources().map((source) => (source as unknown as { whole(): Promise<void> }).whole()));
    expect([drawings.heights(), drawings.facts().reading]).toEqual([null, false]);
    drawings.byHeight.set(true);
    drawings.stretch.set(2);
    await settle();
    expect(drawings.heights()).toEqual({ low: -22_000, high: 2000 });
    expect(drawings.ends()).toEqual({ low: 30, high: 42 });
  });

  it('names for a camera what it leaves out, and shows what a camera kept', async () => {
    const drawings = made();
    expect(drawings.scene()).toEqual({ hidden: [{ kind: 'drawing', id: 'drawings/five' }], drawing: { stretch: 1, byHeight: false, cloudColors: 'own' } });
    const scene: CameraScene = { ...SCENE, hidden: ['street', 'new', 'five'].map((key) => ({ kind: 'drawing', id: `drawings/${key}` })), drawing: { stretch: 5, byHeight: true } };
    drawings.show(scene);
    expect([[...drawings.shown()], drawings.stretch(), drawings.byHeight()]).toEqual([['pipes', 'plan'], 5, true]);
    // What was added to the project since is in the camera's picture.
    members.update((now) => [...now, member('later')]);
    drawings.show(scene);
    expect([...drawings.shown()]).toEqual(['pipes', 'plan', 'later']);
    // One that was placed before drawings were shown here has none.
    drawings.show(SCENE);
    expect([drawings.shown().size, drawings.stretched()]).toEqual([0, 1]);
  });

  it('opens a camera\'s drawings for its picture, also when the window shows none, and closes them after', async () => {
    alone.set(false);
    workers.drawings.set('street', { at: [152_000, 168_000], layers: [layer('0'), layer('Trees', 'hidden')] });
    const drawings = made();
    await settle();
    const hidden = ['pipes', 'plan', 'new', 'five'].map((key) => ({ kind: 'drawing', id: `drawings/${key}` }) as const);
    const seen = await drawings.forCamera({ ...SCENE, hidden, drawing: { stretch: 2, byHeight: false } });
    expect(seen.length).toBe(1);
    const { look } = seen[0] as StudioDrawing;
    expect(transformPoint(look.place, [152_000, 168_000, 42])).toEqual([0, 0, 2000]);
    expect([...look.hidden]).toEqual(['Trees']);
    expect([drawings.sources(), workers.stopped]).toEqual([[], []]);
    drawings.camerasClosed();
    expect(workers.stopped).toEqual(['street']);
    expect(await drawings.forCamera(SCENE)).toEqual([]);
  });

  it('stands point clouds among them: at their coordinates, or in the same row', async () => {
    const cloud = (key: string, x: number, y: number): ProjectMember => ({
      ...member(key),
      type: 'pointCloud',
      kind: 'pointCloud',
      id: `pointclouds/${key}`,
      cloud: { points: 9, crs: 'EPSG:31370', unit: 1, box: { minX: x, minY: y, minZ: 35.5, maxX: x + 20, maxY: y + 10, maxZ: 50 }, files: [], fingerprint: key },
    });
    members.set([member('plan')]);
    cloudMembers.set([cloud('site', 152_100, 168_000), cloud('machine', 0, 0)]);
    const drawings = made();
    await settle();
    // The points aren't here, so the lowest of its box is the ground.
    expect(origin()).toEqual({ crs: 'EPSG:31370', x: 152_110, y: 168_005, z: 35 });
    const standing = new Map(drawings.standing().map((one) => [one.key, one]));
    expect(transformPoint(standing.get('site')!.place!, [152_110, 168_005, 36])).toEqual([0, 0, 1000]);
    // The site begins 10 m left of 0, then the plan of 210 mm, and then the machine of 20 m.
    expect(kept.map(({ unit, x }) => [unit, x])).toEqual([['plan', -10_240], ['machine', -10_240 - 21_000]]);
    expect([drawings.sources().length, drawings.facts().some, drawings.some()]).toEqual([3, true, true]);
    expect(drawings.scene().hidden).toEqual([]);

    members.set([]);
    clouds.switch('machine', false);
    await settle();
    expect([drawings.sources().length, drawings.measure()]).toEqual([1, { unit: 1000, origin: [152_110, 168_005, 35] }]);
    // A picture of what isn't here would be another picture.
    await expect(drawings.forCamera({ ...SCENE, drawing: { stretch: 1, byHeight: false } })).rejects.toThrow('The points of SITE are not in this browser.');
    clouds.switch('site', false);
    expect([drawings.some(), drawings.stretched(), drawings.measure().unit]).toEqual([false, 1, 1]);
  });

  it('says which one could not be opened, and tries it again', async () => {
    members.set([member('street'), member('plan')]);
    workers.drawings.set('plan', { error: 'gone' });
    const drawings = made();
    await settle();
    expect([drawings.failed(), drawings.sources().length, drawings.incomplete()]).toEqual([['PLAN'], 1, false]);
    workers.drawings.delete('plan');
    drawings.retry();
    await settle();
    expect([drawings.failed(), drawings.sources().length]).toEqual([[], 2]);
    drawings.stop();
    expect(workers.stopped.length).toBe(3);
  });
});
