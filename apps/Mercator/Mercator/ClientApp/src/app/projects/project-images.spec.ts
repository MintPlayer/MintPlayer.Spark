import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AssemblyReader } from '../viewer/assembly/assembly-model';
import type { StudioSource } from '../viewer/cameras/camera-studio';
import { EMPTY_IMAGE_SETUP, type ImageCamera } from '../viewer/images/image-setup';
import { ImageSetupService } from '../viewer/images/image-setup.service';
import { ImageSetupStore } from '../viewer/images/image-setup.store';
import { ProjectImages } from './project-images';

// A project's cameras (docs/mercator_3d_views_PRD.md D9). The project page has no toolbar with a history, so the keys for it are here.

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

describe('the cameras of a project', () => {
  let images: ProjectImages;
  const key = (over: KeyboardEventInit & { key: string }, target: HTMLElement = document.body): boolean => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...over });
    target.dispatchEvent(event);
    images.key(event);
    return event.defaultPrevented;
  };
  const names = (): string[] => images.cameras.all().map(({ name }) => name);

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [ImageSetupStore, { provide: ImageSetupService, useValue: { get: async () => ({ setup: EMPTY_IMAGE_SETUP, revision: 0 }), put: async (_owner: unknown, setup: unknown) => ({ setup, revision: 0 }) } }],
    });
    const store = TestBed.inject(ImageSetupStore);
    await store.open({ kind: 'project', key: 'p' });
    images = new ProjectImages({ store, reader: {} as AssemblyReader, source: {} as StudioSource, key: signal('p'), newName: (n) => `Export ${n}` });
    images.cameras.add(FRONT);
  });

  it('go back and forward with the keys that everyone knows', () => {
    expect(key({ key: 'z', ctrlKey: true })).toBe(true);
    expect(names()).toEqual([]);
    key({ key: 'y', ctrlKey: true });
    expect(names()).toEqual(['Front']);
    key({ key: 'z', metaKey: true });
    expect(names()).toEqual([]);
    key({ key: 'Z', ctrlKey: true, shiftKey: true });
    expect(names()).toEqual(['Front']);
  });

  it('leave a field its own, and every other key', () => {
    const field = document.body.appendChild(document.createElement('input'));
    expect(key({ key: 'z', ctrlKey: true }, field)).toBe(false);
    field.remove();
    expect([key({ key: 'z' }), key({ key: 'x', ctrlKey: true }), key({ key: 'z', ctrlKey: true, altKey: true })]).toEqual([false, false, false]);
    expect(names()).toEqual(['Front']);
  });

  it('open the exports in a dialog, with the formats that a camera can have', () => {
    images.cameras.openExports();
    expect(images.open()).toBe(true);
    expect(images.controller.formats).toEqual(['ico', 'cur', 'png', 'jpeg', 'bmp', 'webset', 'webp']);
  });
});
