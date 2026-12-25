import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageExportController, type ImageSetupSource } from './image-export.controller';
import { ImageExportPanelComponent } from './image-export-panel.component';
import type { ImageExportRequest } from './image-export-types';
import { newImageSetupId, validateImageSetup, type ImageExport, type ImageSetup, type ImageZone } from './image-setup';

// The image export section of the plot dialog (docs/mercator_image_icon_export_PRD.md D3, D7, D12, D19) as the user sees it: the exports, the
// rows with their zone and image format, a row whose zone is gone, the preview on light and on dark, and the files it made.

const zone: ImageZone = { id: 'z1', name: 'Logo', centre: { x: 50, y: 50 }, width: 100, height: 100, angle: 0 };
const icon: ImageExport = {
  id: 'e1',
  name: 'app',
  format: 'ico',
  rows: [
    { width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' },
    { width: 256, height: 256, source: { kind: 'zone', id: 'gone' }, imageFormat: 'png' },
  ],
};

function store(initial: ImageSetup): ImageSetupSource {
  const state = signal(initial);
  const change = (edit: (s: ImageSetup) => ImageSetup): string | null => {
    const after = edit(state());
    const refusal = validateImageSetup(after);
    if (refusal) return refusal;
    state.set(after);
    return null;
  };
  return {
    zones: computed(() => state().zones),
    cameras: computed(() => state().cameras),
    views: computed(() => state().views),
    exports: computed(() => state().exports),
    zone: (id) => state().zones.find((z) => z.id === id),
    camera: (id) => state().cameras.find((c) => c.id === id),
    export: (id) => state().exports.find((e) => e.id === id),
    addExport: (exp) => {
      const added = { ...exp, id: newImageSetupId() } as ImageExport;
      return change((s) => ({ ...s, exports: [...s.exports, added] })) ?? added;
    },
    changeExport: (id, patch) => change((s) => ({ ...s, exports: s.exports.map((e) => (e.id === id ? ({ ...e, ...patch } as ImageExport) : e)) })),
    removeExport: (id) => change((s) => ({ ...s, exports: s.exports.filter((e) => e.id !== id) })),
  };
}

describe('ImageExportPanelComponent', () => {
  let fixture: ComponentFixture<ImageExportPanelComponent>;
  let controller: ImageExportController;
  let posted: ImageExportRequest[];

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const all = (mark: string): HTMLElement[] => [...root().querySelectorAll<HTMLElement>(`[data-${mark}]`)];

  const open = async (setup: ImageSetup): Promise<void> => {
    posted = [];
    controller = new ImageExportController({
      post: (r) => posted.push(r),
      store: store(setup),
      drawingKey: () => 'd1',
      previewDelayMs: 1_000_000,
      folderSupported: true,
      handles: { get: async () => null, set: async () => undefined, delete: async () => undefined },
    });
    fixture = TestBed.createComponent(ImageExportPanelComponent);
    fixture.componentRef.setInput('controller', controller);
    await settle();
  };

  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined }));
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
  });

  it('tells the user to place a zone first when the drawing has none', async () => {
    await open({ zones: [], sections: [], views: [], cameras: [], exports: [] });
    expect(all('image-no-zones')).toHaveLength(1);
    expect(root().querySelector<HTMLButtonElement>('[data-image-new]')!.disabled).toBe(true);
  });

  it('asks the worker for the clips when it opens', async () => {
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [] });
    expect(posted[0]).toEqual({ type: 'imageClips' });
    expect(all('image-no-clips')).toHaveLength(1);
  });

  it('makes an export from the first zone with the New button', async () => {
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [] });
    root().querySelector<HTMLButtonElement>('[data-image-new]')!.click();
    await settle();
    expect(controller.exports()).toHaveLength(1);
    expect(all('image-row')).toHaveLength(1);
    expect(all('image-row-format')).toHaveLength(1);
  });

  it('lists the rows of an export, and shows a row whose zone is gone as missing, with the export refusing to run (D3)', async () => {
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [icon] });
    expect(all('image-row').map((r) => r.dataset['imageRow'])).toEqual(['16', '256']);
    expect(all('image-row-missing')).toHaveLength(1);
    expect(all('image-problem').map((p) => p.dataset['imageProblem'])).toContain('missingZone');
    expect(root().querySelector<HTMLButtonElement>('[data-image-start]')!.disabled).toBe(true);
  });

  it('asks for the export when everything is in place, and shows its progress', async () => {
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [{ ...icon, rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }] }] });
    root().querySelector<HTMLButtonElement>('[data-image-start]')!.click();
    await settle();
    const request = posted.find((r) => r.type === 'imageExport')!;
    expect(request.type).toBe('imageExport');
    controller.handle({ type: 'imageProgress', id: (request as { id: number }).id, fraction: 0.5, done: 1, total: 2 });
    await settle();
    expect(all('image-progress')).toHaveLength(1);
  });

  it('shows every row of the preview at 100 % on a light and on a dark ground', async () => {
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [{ ...icon, rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' } }, { width: 32, height: 32, source: { kind: 'zone', id: 'z1' } }] }] });
    controller.requestPreview();
    const asked = posted.filter((r) => r.type === 'imagePreview').at(-1) as { id: number };
    controller.handle({
      type: 'imagePreviewed',
      id: asked.id,
      rows: [
        { width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, frames: [new Blob(['a'])] },
        { width: 32, height: 32, source: { kind: 'zone', id: 'z1' }, frames: [new Blob(['b'])] },
      ],
      fps: null,
    });
    await settle();
    const swatches = all('image-swatch');
    expect(swatches.map((s) => s.dataset['imageSwatch'])).toEqual(['light', 'dark']);
    const sizes = [...swatches[1].querySelectorAll('img')].map((img) => img.getAttribute('width'));
    expect(sizes).toEqual(['16', '32']);
  });

  it('lists the files of a finished export, each to download on its own, with the snippet to paste for the web set', async () => {
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [{ ...icon, format: 'webset', rows: [{ width: 512, height: 512, source: { kind: 'zone', id: 'z1' } }] }] });
    controller.start();
    const request = posted.find((r) => r.type === 'imageExport') as { id: number };
    controller.handle({
      type: 'imageDone',
      id: request.id,
      files: [
        { name: 'favicon.ico', blob: new Blob(['a']) },
        { name: 'site.webmanifest', blob: new Blob(['{}']) },
      ],
      snippet: '<link rel="icon" href="/favicon.ico">',
      notes: {} as never,
    });
    await vi.waitFor(() => expect(controller.result()).not.toBeNull(), { timeout: 5000 });
    await settle();
    expect(all('image-file').map((f) => f.dataset['imageFile'])).toEqual(['favicon.ico', 'site.webmanifest']);
    expect(all('image-snippet')[0].textContent).toContain('favicon.ico');
    expect(all('image-zip')).toHaveLength(1);
    expect(all('image-folder')).toHaveLength(1);
  });

  it('keeps the frame rate typed for an animated export of a clip', async () => {
    const animated: ImageExport = { id: 'e2', name: 'spin', format: 'apng', rows: [{ width: 32, height: 32, source: { kind: 'zone', id: 'z1' } }], clip: 'Clip 1' };
    await open({ zones: [zone], sections: [], views: [], cameras: [], exports: [animated] });
    controller.handle({ type: 'imageClipList', clips: [{ name: 'Clip 1', durationS: 1, loops: true }] });
    await settle();
    const fps = root().querySelector<HTMLInputElement>('[data-image-fps]')!;
    expect(fps.value).toBe('12');
    fps.value = '10';
    fps.dispatchEvent(new Event('change'));
    await settle();
    expect(controller.selected()?.fps).toBe(10);
    expect(controller.selected()?.clip).toBe('Clip 1');
    expect(root().querySelector<HTMLInputElement>('[data-image-fps]')!.value).toBe('10');
  });
});
