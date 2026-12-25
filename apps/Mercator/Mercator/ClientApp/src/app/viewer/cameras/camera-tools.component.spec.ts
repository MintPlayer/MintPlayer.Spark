import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_IMAGE_SETUP, type ImageCamera } from '../images/image-setup';
import { ImageSetupService } from '../images/image-setup.service';
import { ImageSetupStore } from '../images/image-setup.store';
import { CameraToolsComponent } from './camera-tools.component';
import { SceneCameras } from './scene-cameras';

// The cameras under a 3D picture (docs/mercator_3d_views_PRD.md D7): the button, the list, and what one that is looked through can be given.

const FRONT: Omit<ImageCamera, 'id'> = {
  name: 'Front',
  position: { x: 0, y: -100, z: 50 },
  aim: { x: 0, y: 0, z: 0 },
  up: { x: 0, y: 0, z: 1 },
  lens: 50,
  width: 1920,
  height: 1080,
  background: null,
  scene: { board: null, cases: 'clear', lids: true, apart: 0, hidden: [], implementations: [] },
};

describe('CameraToolsComponent', () => {
  let fixture: ComponentFixture<CameraToolsComponent>;
  let cameras: SceneCameras;
  const editable = signal(true);

  const settle = async (): Promise<void> => {
    fixture.componentRef.setInput('listed', cameras.all());
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const find = <T extends HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-${mark}]`);
  const type = async (mark: string, value: string): Promise<void> => {
    const field = find<HTMLInputElement>(mark)!;
    field.value = value;
    field.dispatchEvent(new Event('change'));
    await settle();
  };
  const front = (): ImageCamera => cameras.all()[0];

  beforeEach(async () => {
    editable.set(true);
    TestBed.configureTestingModule({
      providers: [
        ImageSetupStore,
        { provide: ImageSetupService, useValue: { get: async () => ({ setup: EMPTY_IMAGE_SETUP, revision: 0 }), put: async (_owner: unknown, setup: unknown) => ({ setup, revision: 0 }) } },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
      ],
    });
    const store = TestBed.inject(ImageSetupStore);
    await store.open({ kind: 'drawing', key: 'abc' });
    cameras = new SceneCameras({ store, editable, openExports: () => undefined });
    fixture = TestBed.createComponent(CameraToolsComponent);
    fixture.componentRef.setInput('cameras', cameras);
    fixture.componentRef.setInput('ready', true);
    await settle();
  });

  it('offers only a camera from here while there is none, and none where the drawing is edited elsewhere', async () => {
    const here = vi.fn();
    fixture.componentInstance.here.subscribe(here);
    expect([find('camera-list-toggle'), find('camera-exports')]).toEqual([null, null]);
    find<HTMLButtonElement>('camera-here')!.click();
    expect(here).toHaveBeenCalledTimes(1);
    editable.set(false);
    await settle();
    expect(find<HTMLButtonElement>('camera-here')!.disabled).toBe(true);
  });

  it('lists the cameras, and looks through one and out of it again', async () => {
    cameras.add(FRONT);
    cameras.look(null);
    await settle();
    expect([find('camera-list'), find('camera-settings')]).toEqual([null, null]);
    find<HTMLButtonElement>('camera-list-toggle')!.click();
    await settle();
    const look = find<HTMLButtonElement>('camera-look')!;
    look.click();
    await settle();
    expect([cameras.through()?.name, find('camera-settings') !== null]).toEqual(['Front', true]);
    look.click();
    await settle();
    expect([cameras.through(), find('camera-settings')]).toEqual([null, null]);
  });

  it('asks for the cameras to be shown in the picture, but not while one is looked through', async () => {
    const show = vi.fn();
    fixture.componentInstance.show.subscribe(show);
    expect(find('camera-show')).toBeNull();
    cameras.add(FRONT);
    await settle();
    const box = (): HTMLInputElement => find('camera-show')!.querySelector('input')!;
    expect(box().disabled).toBe(true);
    cameras.look(null);
    await settle();
    expect(box().disabled).toBe(false);
    box().click();
    expect(show.mock.calls).toEqual([[true]]);
  });

  it('changes the name, the size, the lens and the background of the camera that is looked through', async () => {
    cameras.add(FRONT);
    await settle();
    await type('camera-name', '  Side ');
    await type('camera-width', '1280');
    await type('camera-height', '99999');
    await type('camera-lens', '35.5');
    expect(front()).toMatchObject({ name: 'Side', width: 1280, height: 8192, lens: 35.5 });
    find('camera-transparent')!.querySelector('input')!.click();
    await settle();
    expect(front().background).toBe('#ffffff');
    await type('camera-background', '#123456');
    expect(front().background).toBe('#123456');
  });

  it('has the steps back and forward where no toolbar has them, also when no camera is left', async () => {
    cameras.add(FRONT);
    await settle();
    expect(find('camera-undo')).toBeNull();
    const store = TestBed.inject(ImageSetupStore);
    cameras = new SceneCameras({ store, editable, openExports: () => undefined, history: store });
    fixture.componentRef.setInput('cameras', cameras);
    await settle();
    expect([find<HTMLButtonElement>('camera-undo')!.disabled, find<HTMLButtonElement>('camera-redo')!.disabled]).toEqual([false, true]);
    find('camera-remove')?.click();
    if (cameras.all().length > 0) cameras.remove(front().id);
    await settle();
    expect(find('camera-list-toggle')).toBeNull();
    find('camera-undo')!.click();
    await settle();
    expect(front().name).toBe('Front');
    find('camera-redo')!.click();
    await settle();
    expect(cameras.all()).toEqual([]);
  });

  it('shows what is kept again when nothing useful was typed', async () => {
    cameras.add(FRONT);
    await settle();
    await type('camera-name', '   ');
    await type('camera-lens', 'wide');
    expect([front().name, find<HTMLInputElement>('camera-name')!.value, front().lens, find<HTMLInputElement>('camera-lens')!.value]).toEqual(['Front', 'Front', 50, '50']);
  });
});
