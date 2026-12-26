import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { mat4Identity, stripBox, stripOf, TiledCloud, type BoxCut, type PointBlock } from '@mintplayer/mercator-view3d';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { keptCut } from '../viewer/cuts/scene-cuts';
import type { SceneSection } from '../viewer/images/image-setup';
import { ImageSetupStore } from '../viewer/images/image-setup.store';
import { ProjectStrips } from './project-strips';

// The drawings of the strips of a project's point clouds (docs/mercator_3d_views_PRD.md D43, D44).

/** A wall of 8 by 3 m along x, at y = 0, in millimetres; its points are the same each time. */
function wall(): PointBlock {
  const positions: number[] = [];
  for (let x = 0; x <= 8000; x += 25) for (let z = 0; z <= 3000; z += 100) positions.push(x, 0, z);
  return { origin: [0, 0, 0], positions: Float32Array.from(positions) } as PointBlock;
}

/** A cloud of one block. */
function cloudOf(block: PointBlock): TiledCloud {
  const cloud = Object.create(TiledCloud.prototype) as TiledCloud;
  Object.defineProperty(cloud, 'placed', { value: mat4Identity() });
  cloud.pointsAfter = async function* () {
    yield block;
  };
  return cloud;
}

const strip = (y: number, thick: number, tilt = 0): BoxCut => stripBox({ from: [500, y - tilt], to: [7500, y + tilt], front: thick / 2, back: thick / 2, low: 0, high: 3000 });
const section = (box: BoxCut, more: Partial<SceneSection> = {}): SceneSection => ({ id: 's1', name: 'A', board: null, drawing: true, cut: keptCut(box), ...more });

describe('ProjectStrips', () => {
  let strips: ProjectStrips;
  let drawings: Set<string>;
  const uploads = { makeDrawing: vi.fn(), remakeDrawing: vi.fn(), discard: vi.fn() };
  const http = { post: vi.fn() };
  const setup = { changeSection: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    uploads.makeDrawing.mockResolvedValue({ key: 'new' });
    uploads.remakeDrawing.mockResolvedValue(undefined);
    uploads.discard.mockResolvedValue(undefined);
    http.post.mockReturnValue(of(null));
    drawings = new Set();
    TestBed.configureTestingModule({
      providers: [
        ProjectStrips,
        { provide: HttpClient, useValue: http },
        { provide: DrawingUploadService, useValue: uploads },
        { provide: ImageSetupStore, useValue: setup },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
      ],
    });
    strips = TestBed.inject(ProjectStrips);
    const cloud = cloudOf(wall());
    strips.of({ key: () => 'p1', drawings: () => drawings, sources: () => [cloud], stretch: () => 1, origin: () => null });
  });

  it('turns a thin strip to the wall that stands along it, and puts it there', async () => {
    const box = strip(100, 60, 70);
    const turned = (await strips.along(box))!;
    expect(strips.error()).toBeNull();
    expect(Math.abs(turned.turn)).toBeLessThan(0.001);
    expect(Math.abs(turned.center[1])).toBeLessThan(5);
    expect(turned.size).toEqual(box.size);
    expect(strips.busy()).toBeNull();
  });

  it('only turns a thick strip', async () => {
    const box = strip(100, 400, 70);
    const turned = (await strips.along(box))!;
    expect(Math.abs(turned.turn)).toBeLessThan(0.001);
    expect(turned.center).toEqual(box.center);
  });

  it('says so when no wall stands along it', async () => {
    expect(await strips.along(strip(2000, 60))).toBeNull();
    expect(strips.error()).toBe('app.stripNoWall');
  });

  it('makes a drawing, adds it to the project, and keeps which one it is', async () => {
    const box = strip(0, 60);
    await strips.make(section(box), stripOf(box));
    expect(strips.error()).toBeNull();
    expect(uploads.makeDrawing).toHaveBeenCalledOnce();
    expect(uploads.makeDrawing.mock.calls[0][0]).toBe('app.cutSection A');
    expect(http.post.mock.calls[0][0]).toBe('/api/mercator/projects/p1/members');
    expect(setup.changeSection).toHaveBeenCalledWith('s1', { made: { drawing: 'new', cut: keptCut(box) } });
    expect(strips.busy()).toBeNull();
  });

  it('takes the drawing away again when the project does not take it', async () => {
    http.post.mockReturnValue(throwError(() => new Error('refused')));
    const box = strip(0, 60);
    await strips.make(section(box), stripOf(box));
    expect(uploads.discard).toHaveBeenCalledWith('new');
    expect(setup.changeSection).not.toHaveBeenCalled();
    expect(strips.error()).toBe('refused');
  });

  it('makes a drawing again when the project still has it, and a new one when it does not', async () => {
    const box = strip(0, 60);
    const made = section(box, { made: { drawing: 'old', cut: keptCut(box) } });
    drawings.add('old');
    await strips.make(made, stripOf(box));
    expect(uploads.remakeDrawing.mock.calls[0][0]).toMatchObject({ key: 'old' });
    expect(uploads.makeDrawing).not.toHaveBeenCalled();
    drawings.clear();
    await strips.make(made, stripOf(box));
    expect(uploads.makeDrawing).toHaveBeenCalledOnce();
  });

  it('makes no drawing of a strip without points', async () => {
    const box = strip(2000, 60);
    await strips.make(section(box), stripOf(box));
    expect(strips.error()).toBe('app.stripEmpty');
    expect(uploads.makeDrawing).not.toHaveBeenCalled();
  });

  it('knows whether the strip has moved since its drawing was made', () => {
    const [box, other] = [strip(0, 60), strip(50, 60)];
    expect(strips.drawingOf(section(box))).toBeNull();
    const made = { drawing: 'old', cut: keptCut(box) };
    expect(strips.drawingOf(section(box, { made }))).toBeNull();
    drawings.add('old');
    expect(strips.drawingOf(section(box, { made }))).toMatchObject({ outdated: false });
    expect(strips.drawingOf(section(other, { made }))).toMatchObject({ outdated: true });
  });
});
