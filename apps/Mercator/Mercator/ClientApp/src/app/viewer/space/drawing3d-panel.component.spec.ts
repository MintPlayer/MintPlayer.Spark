import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { LayerState } from '@mintplayer/mercator-render';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneView } from '../cameras/scene-cameras';
import type { CameraScene } from '../images/image-setup';
import type { DrawingInSpace } from './drawing-in-space';
import { Drawing3dPanelComponent } from './drawing3d-panel.component';
import { FakeWorker, layer } from './space-test-kit';
import type { WorkerSpace } from './worker-space';

// jsdom has no WebGL, so nothing asks for the cells by drawing: the tests read them, and look at what the window says and keeps.

type Inside = { shown: () => DrawingInSpace | null; view: SceneView };

describe('Drawing3dPanelComponent', () => {
  let fixture: ComponentFixture<Drawing3dPanelComponent>;
  let worker: FakeWorker;
  let space: WritableSignal<WorkerSpace | null>;
  let layers: WritableSignal<readonly LayerState[]>;

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  const find = <T extends HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-${mark}]`);
  const inside = (): Inside => fixture.componentInstance as unknown as Inside;
  const readAll = async (): Promise<void> => {
    await inside().shown()!.whole();
    await settle();
  };
  const hidden = (): readonly string[] => inside().view.scene().hidden.flatMap(({ layers = [] }) => layers);

  beforeEach(async () => {
    worker = new FakeWorker();
    space = signal<WorkerSpace | null>(null);
    layers = signal([layer('0'), layer('Trees', 'hidden'), layer('Walls')]);
    vi.stubGlobal('ResizeObserver', class {
      observe(): void {}
      disconnect(): void {}
      unobserve(): void {}
    });
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
    fixture = TestBed.createComponent(Drawing3dPanelComponent);
    fixture.componentRef.setInput('viewer', { name: () => 'Field.dwg', drawingKey: () => 'k1', space, unit: () => 1000, layers });
    await settle();
  });
  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('waits for the drawing, says how far it is, and is done', async () => {
    // Without WebGL the stage says that in place of the window's own note.
    expect([find('stage3d-unsupported') !== null, find('drawing3d')!.hasAttribute('data-drawing3d-read'), find('stage3d-drawn')]).toEqual([true, false, null]);
    space.set(worker.space);
    await settle();
    expect(find('drawing3d-reading')!.textContent).toContain('0 / 3');
    await readAll();
    expect(find('drawing3d-reading')).toBeNull();
    expect(find('drawing3d')!.hasAttribute('data-drawing3d-done')).toBe(true);
    // A drawing is not made of nodes, so there is nothing for a .glb.
    expect(find('stage3d-glb')).toBeNull();
  });

  it('says it when nothing has a height, and gives the ends of the colours in the drawing\'s own unit', async () => {
    worker.heights = [null, null, null];
    space.set(worker.space);
    await settle();
    await readAll();
    expect(find('drawing3d-flat')).not.toBeNull();
    find('drawing3d-by-height')!.querySelector('input')!.click();
    await settle();
    expect(find('drawing3d-scale')).toBeNull();

    worker.heights = [40, 41, 42];
    worker.space.changed('all');
    await readAll();
    expect(find('drawing3d-flat')).toBeNull();
    inside().view.show({ ...inside().view.scene(), drawing: { stretch: 10, byHeight: true } });
    await settle();
    expect([find('drawing3d-low')!.textContent, find('drawing3d-high')!.textContent]).toEqual(['40.00', '42.00']);
  });

  it('keeps for a camera what it shows, and shows what a camera kept', async () => {
    space.set(worker.space);
    await settle();
    const { view } = inside();
    expect(view.scene()).toMatchObject({ board: null, drawing: { stretch: 1, byHeight: false }, hidden: [{ kind: 'drawing', layers: ['Trees'] }] });
    const kept: CameraScene = { ...view.scene(), hidden: [{ kind: 'drawing', id: 'x', layers: ['Walls'] }], drawing: { stretch: 5, byHeight: true } };
    view.show(kept);
    await settle();
    expect(view.scene()).toMatchObject({ drawing: { stretch: 5, byHeight: true } });
    expect(hidden()).toEqual(['Walls']);
    expect(inside().shown()!.source.hides(2, 2)).toBe(true);
    // A camera that was placed among boards has nothing to show here.
    expect([view.sees(kept), view.sees({ ...kept, drawing: null })]).toEqual([true, false]);
  });

  it('switches a layer with the plan, also while a camera has layers of its own', async () => {
    space.set(worker.space);
    await settle();
    layers.set([layer('0', 'hidden'), layer('Trees'), layer('Walls')]);
    await settle();
    expect(hidden()).toEqual(['0']);
    inside().view.show({ ...inside().view.scene(), hidden: [{ kind: 'drawing', id: 'x', layers: ['Trees'] }] });
    await settle();
    layers.set([layer('0', 'hidden'), layer('Trees'), layer('Walls', 'hidden')]);
    await settle();
    expect(hidden()).toEqual(['Trees', 'Walls']);
  });

  it('says that a part could not be read, and asks again when it is told to', async () => {
    worker.fails = true;
    space.set(worker.space);
    await settle();
    expect(find('drawing3d-failed')).not.toBeNull();
    worker.fails = false;
    find('drawing3d-retry')!.click();
    await settle();
    expect(find('drawing3d-failed')).toBeNull();
  });
});
