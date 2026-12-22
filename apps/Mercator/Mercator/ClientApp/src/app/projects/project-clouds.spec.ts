import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { folderDisk } from '@mintplayer/mercator-cloud';
import { mat4Multiply, mat4Scale, mat4Translate, NodeSource, TiledCloud, transformPoint, type Bend, type Mat4 } from '@mintplayer/mercator-view3d';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keptOf, measureOf } from '../clouds/cloud-test-kit';
import { OpenCloud } from '../clouds/point-clouds.service';
import type { CameraScene } from '../viewer/images/image-setup';
import { ProjectClouds, scanMoves } from './project-clouds';
import type { ProjectMember } from './project-page';
import type { Placed } from './project-standing';

// The point clouds of a project in its 3D (docs/mercator_point_clouds_PRD.md D2, D8, D10).

describe('scanMoves (docs/mercator_field_scans_PRD.md D23, D34)', () => {
  const scans = { source: 'a'.repeat(32), stations: [34, 35, null, 34] };
  const shift = { record: 34, x: 150000, y: 170000, dx: 0.01, dy: -0.02, dz: 0.005, turn: Math.PI / 2 };
  const jobs = [{ source: 'a'.repeat(32), corrections: [], stations: [shift] }];

  it('turns each scan of a moved station clockwise about its nail, then shifts it with the nail; the others stay', () => {
    const moves = scanMoves({ scans }, jobs);
    expect([...moves.keys()]).toEqual([0, 3]);
    // 10 m north of the nail, turned a quarter clockwise, is 10 m east of it.
    const [x, y, z] = transformPoint(moves.get(0)!, [150000, 170010, 20]);
    expect(x).toBeCloseTo(150010.01, 9);
    expect(y).toBeCloseTo(169999.98, 9);
    expect(z).toBeCloseTo(20.005, 9);
  });

  it('moves nothing of a cloud that is no job’s, nor of one whose job the drawings keep no corrections of', () => {
    expect(scanMoves({}, jobs).size).toBe(0);
    expect(scanMoves({ scans: { ...scans, source: 'b'.repeat(32) } }, jobs).size).toBe(0);
  });

  it('counts in the cloud’s own unit', () => {
    const [x, y] = transformPoint(scanMoves({ scans }, [{ ...jobs[0], stations: [{ ...shift, turn: 0 }] }], 0.001).get(0)!, [150000000, 170000000, 0]);
    expect(x).toBeCloseTo(150000010, 6);
    expect(y).toBeCloseTo(169999980, 6);
  });
});

const cloud = (key: string, at: readonly [number, number] = [152_000, 168_000]): ProjectMember => ({
  type: 'pointCloud',
  kind: 'pointCloud',
  id: `pointclouds/${key}`,
  key,
  name: key.toUpperCase(),
  modified: '1',
  available: true,
  cloud: { points: 100, crs: 'EPSG:31370', unit: 1, box: { minX: at[0], minY: at[1], minZ: 5, maxX: at[0] + 10, maxY: at[1] + 6, maxZ: 25 }, files: [{ name: 'Scan 1.las', points: 100 }], fingerprint: `print of ${key}` },
});
const SCENE: CameraScene = { board: null, cases: 'clear', lids: true, apart: 0, hidden: [], implementations: [], drawing: { stretch: 1, byHeight: false } };
/** Metres, with heights twice as large. */
const PLACE = mat4Multiply(mat4Translate(-152_000_000, -168_000_000, -20_000), mat4Scale(1000, 1000, 2000));
/** At a place, in the project's system. */
const at = (place: Mat4, bend: Bend | null = null): Placed => ({ place, bend });

describe('ProjectClouds', () => {
  let members: WritableSignal<readonly ProjectMember[]>;
  let alone: WritableSignal<boolean>;
  let here: Map<string, OpenCloud | Error>;
  let asked: string[];

  const opened = (counts: readonly number[]): OpenCloud => new OpenCloud(keptOf(counts), measureOf({ low: 10, high: 15 }, [152_000, 168_000, 5], [152_008, 168_004, 25]), folderDisk({} as FileSystemDirectoryHandle));
  const made = (): ProjectClouds =>
    TestBed.runInInjectionContext(
      () =>
        new ProjectClouds({
          members,
          alone,
          open: async (fingerprint) => {
            asked.push(fingerprint);
            const found = here.get(fingerprint) ?? null;
            if (found instanceof Error) throw found;
            return found;
          },
        }),
    );
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve));
    }
  };

  beforeEach(() => {
    here = new Map<string, OpenCloud | Error>([['print of site', opened([60, 40])], ['print of torn', new Error('unreadable')]]);
    asked = [];
    members = signal([cloud('site'), cloud('other'), { ...cloud('gone'), cloud: null, name: null, available: false }]);
    alone = signal(true);
  });

  it('shows all of them in a project without boards, and none beside boards until one is switched on', async () => {
    const clouds = made();
    expect([[...clouds.shown()], clouds.reading()]).toEqual([['site', 'other'], true]);
    await settle();
    expect([asked, clouds.reading()]).toEqual([['print of site', 'print of other'], false]);
    alone.set(false);
    await settle();
    expect(clouds.shown().size).toBe(0);
    clouds.switch('other', true);
    clouds.switch('site', true);
    clouds.switch('other', false);
    expect([...clouds.shown()]).toEqual(['site']);
  });

  it('draws the points of one that is here, and the box of another one', async () => {
    const clouds = made();
    await settle();
    expect(clouds.list().map(({ name, state, parts }) => [name, state, parts.map((part) => part.name)])).toEqual([['SITE', 'here', ['Scan 1.las', 'Scan 2.las']], ['OTHER', 'away', []]]);
    clouds.put(new Map([['site', at(PLACE)], ['other', at(PLACE)]]));
    await settle();
    const [points, box] = clouds.sources();
    expect([points instanceof TiledCloud, box instanceof NodeSource]).toEqual([true, true]);
    expect(box.bounds()).toEqual({ min: [0, 0, -10_000], max: [10_000, 6000, 30_000] });
    expect(clouds.heights()).toEqual([{ low: 0, high: 10_000 }]);
    // The same place again reads and draws nothing anew; another one moves both.
    clouds.put(new Map([['site', at(PLACE.slice())], ['other', at(PLACE.slice())]]));
    await settle();
    expect(clouds.sources()).toEqual([points, box]);
    clouds.put(new Map([['site', at(mat4Multiply(mat4Translate(5, 0, 0), PLACE))]]));
    await settle();
    expect(clouds.sources()).toEqual([points]);

    // In another system (docs/mercator_field_scans_PRD.md D41): the box's corners are converted.
    const bend: Bend = { point: (x, y) => [x + 100, y - 50], points: ([x, y], positions) => ({ origin: [x + 100, y - 50], positions }), near: () => mat4Translate(100, -50, 0) };
    clouds.put(new Map([['other', at(PLACE, bend)]]));
    await settle();
    expect(clouds.sources()[0].bounds()).toEqual({ min: [100_000, -50_000, -10_000], max: [110_000, -44_000, 30_000] });
  });

  it('looks again once the files were opened here, or on another try', async () => {
    members.set([cloud('other'), cloud('torn')]);
    const clouds = made();
    await settle();
    expect(clouds.list().map(({ state }) => state)).toEqual(['away', 'failed']);
    here.set('print of other', opened([100])).set('print of torn', opened([100]));
    clouds.again('other');
    clouds.again('torn');
    await settle();
    expect(clouds.list().map(({ state, parts }) => [state, parts])).toEqual([['here', []], ['here', []]]);
  });

  it('is only a box from the moment that its tiles turn out to be gone', async () => {
    const clouds = made();
    await settle();
    clouds.put(new Map([['site', at(PLACE)]]));
    await settle();
    const { kept, measure } = opened([60, 40]);
    const tile = { level: 0, x: 0, y: 0, z: 0, count: 100, box: kept.index.box, file: 'tiles.bin', at: 0, bytes: 10 };
    let problem = new DOMException('Too slow.', 'TimeoutError');
    const cloud = new OpenCloud({ ...kept, index: { ...kept.index, tiles: [tile] } }, measure, {
      open: async () => ({
        size: 10,
        read: async () => {
          throw problem;
        },
      }),
    });
    here.set('print of site', cloud);
    clouds.again('site');
    await settle();
    const tiles = cloud.tiles();
    // Another trouble says nothing about the tiles.
    await expect(tiles.read(tiles.root)).rejects.toThrow('Too slow.');
    await settle();
    expect([clouds.list()[0].state, clouds.sources()[0] instanceof TiledCloud]).toEqual(['here', true]);
    problem = new DOMException('It is gone.', 'NotReadableError');
    await expect(tiles.read(tiles.root)).rejects.toThrow('It is gone.');
    await settle();
    expect([clouds.list()[0].state, clouds.sources()[0] instanceof NodeSource]).toEqual(['away', true]);
    await expect(clouds.pictured('site', at(PLACE), SCENE)).rejects.toThrow('SITE');
    here.set('print of site', opened([60, 40]));
    clouds.again('site');
    await settle();
    expect(clouds.list()[0].state).toBe('here');
  });

  it('gives its points otherwise when its colours or its parts are others', async () => {
    const clouds = made();
    await settle();
    clouds.put(new Map([['site', at(PLACE)]]));
    await settle();
    const renew = vi.spyOn(clouds.sources()[0] as TiledCloud, 'renew');
    clouds.colors.set('kind');
    await settle();
    clouds.switchPart('site', 1, false);
    await settle();
    expect(renew).toHaveBeenCalledTimes(2);
    expect(clouds.list()[0].parts.map(({ shown }) => shown)).toEqual([true, false]);
    clouds.switchPart('site', 1, true);
    clouds.colors.set('kind');
    await settle();
    expect(renew).toHaveBeenCalledTimes(3);
  });

  it('says where it lies without its points, and where the ground is with them', async () => {
    members.set([cloud('site'), cloud('other', [652_000, 668_000])]);
    const clouds = made();
    const [site, other] = clouds.lying(new Set(['site', 'other']));
    expect([site.placed, other.placed, site.unit, site.box]).toEqual([true, false, 1000, [152_000_000, 168_000_000, 152_010_000, 168_006_000]]);
    expect(site.leftOf({ crs: 'EPSG:31370', x: 152_003, y: 0, z: 0 })).toBe(-3000);
    expect(await site.origin()).toEqual({ crs: 'EPSG:31370', x: 152_004, y: 168_002, z: 10 });
    // Without its points, the box is all that is known.
    expect(await other.origin()).toEqual({ crs: 'EPSG:31370', x: 652_005, y: 668_003, z: 5 });
    expect(site.page).toEqual(['/po', 'pointcloud', 'pointclouds/site']);
  });

  it('names for a camera what it leaves out, and shows what a camera kept', async () => {
    const clouds = made();
    await settle();
    clouds.switch('other', false);
    clouds.switchPart('site', 1, false);
    clouds.switchPart('site', 0, false);
    expect(clouds.scene()).toEqual([{ kind: 'cloud', id: 'pointclouds/other' }, { kind: 'cloud', id: 'pointclouds/site', layers: ['0', '1'] }]);
    clouds.show({ ...SCENE, hidden: [{ kind: 'cloud', id: 'pointclouds/other', layers: ['0'] }, { kind: 'cloud', id: 'pointclouds/site' }], drawing: { stretch: 1, byHeight: false, cloudColors: 'part' } });
    expect([[...clouds.shown()], clouds.colors(), clouds.scene()]).toEqual([['other'], 'part', [{ kind: 'cloud', id: 'pointclouds/other', layers: ['0'] }, { kind: 'cloud', id: 'pointclouds/site' }]]);
    // One from before heights were kept with it shows none.
    expect(clouds.seenBy({ ...SCENE, drawing: null }).size).toBe(0);
  });

  it('gives a camera\'s picture a cloud of its own, and none without the points', async () => {
    const clouds = made();
    await settle();
    clouds.put(new Map([['site', at(PLACE)]]));
    await settle();
    const seen = await clouds.pictured('site', at(PLACE), SCENE);
    expect([seen.source === clouds.sources()[0], seen.heights]).toEqual([false, { low: 0, high: 10_000 }]);
    expect((await clouds.pictured('site', at(PLACE), SCENE)).source).toBe(seen.source);
    await expect(clouds.pictured('other', at(PLACE), SCENE)).rejects.toThrow('The points of OTHER are not in this browser.');
    clouds.camerasClosed();
    expect((await clouds.pictured('site', at(PLACE), SCENE)).source).not.toBe(seen.source);
  });
});
