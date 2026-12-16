import { computed, signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryLike, HandleStore } from './image-export-delivery';
import { ImageExportController, type ImageSetupSource } from './image-export.controller';
import type { ImageExportRequest } from './image-export-types';
import { EMPTY_IMAGE_SETUP, IMAGE_PRESETS, newImageSetupId, validateImageSetup, type ImageExport, type ImageSetup, type ImageZone } from './image-setup';

// The image export's state (docs/mercator_image_icon_export_PRD.md D3, D7, D12, D19): what a change to an export does, what the worker's
// answers do, and where the files go. The store is the real rules (`validateImageSetup`) over plain signals.

const zone = (id: string, patch: Partial<ImageZone> = {}): ImageZone => ({ id, name: `Zone ${id}`, centre: { x: 50, y: 50 }, width: 100, height: 100, angle: 0, ...patch });

function fakeStore(setup: ImageSetup): ImageSetupSource & { setup: ReturnType<typeof signal<ImageSetup>> } {
  const state = signal(setup);
  const change = (edit: (s: ImageSetup) => ImageSetup): string | null => {
    const after = edit(state());
    const refusal = validateImageSetup(after);
    if (refusal) return refusal;
    state.set(after);
    return null;
  };
  return {
    setup: state,
    zones: computed(() => state().zones),
    exports: computed(() => state().exports),
    zone: (id) => state().zones.find((z) => z.id === id),
    export: (id) => state().exports.find((e) => e.id === id),
    addExport: (exp) => {
      const added = { ...exp, id: newImageSetupId() } as ImageExport;
      return change((s) => ({ ...s, exports: [...s.exports, added] })) ?? added;
    },
    changeExport: (id, patch) => change((s) => ({ ...s, exports: s.exports.map((e) => (e.id === id ? ({ ...e, ...patch } as ImageExport) : e)) })),
    removeExport: (id) => change((s) => ({ ...s, exports: s.exports.filter((e) => e.id !== id) })),
  };
}

function memoryHandles(): HandleStore & { kept: Map<string, DirectoryLike> } {
  const kept = new Map<string, DirectoryLike>();
  return { kept, get: async (key) => kept.get(key) ?? null, set: async (key, handle) => void kept.set(key, handle), delete: async (key) => void kept.delete(key) };
}

function directory(name: string, permission: 'granted' | 'prompt' = 'granted'): DirectoryLike & { written: Map<string, Blob> } {
  const written = new Map<string, Blob>();
  return {
    name,
    written,
    queryPermission: async () => permission,
    requestPermission: async () => 'denied',
    getFileHandle: async (file) => ({
      createWritable: async () => ({
        write: async (data: Blob) => void written.set(file, data),
        close: async () => undefined,
      }),
    }),
  };
}

function make(options: { exports?: ImageExport[]; zones?: ImageZone[]; folders?: boolean; handles?: HandleStore } = {}) {
  const store = fakeStore({ ...EMPTY_IMAGE_SETUP, zones: options.zones ?? [zone('z1')], exports: options.exports ?? [] });
  const posted: ImageExportRequest[] = [];
  const downloads: string[] = [];
  const controller = new ImageExportController({
    post: (request) => posted.push(request),
    store,
    drawingKey: () => 'd1',
    previewDelayMs: 0,
    handles: options.handles ?? memoryHandles(),
    folderSupported: options.folders ?? false,
    download: (_file, name) => downloads.push(name),
  });
  return { controller, store, posted, downloads };
}

const icon = (patch: Partial<ImageExport> = {}): ImageExport => ({
  id: 'e1',
  name: 'app',
  format: 'ico',
  rows: [
    { size: 16, zone: 'z1', imageFormat: 'bmp' },
    { size: 256, zone: 'z1', imageFormat: 'png' },
  ],
  ...patch,
});

describe('the image export controller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:test/${++n}`, revokeObjectURL: () => undefined }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks the worker for the clips when it opens, and takes the list', () => {
    const { controller, posted } = make();
    controller.open();
    expect(posted[0]).toEqual({ type: 'imageClips' });
    controller.handle({ type: 'imageClipList', clips: [{ name: 'spin', durationS: 2, loops: true }] });
    expect(controller.clipsAvailable()).toBe(true);
  });

  it('makes a new export from the first zone, in the format asked, with one image at a size that fits', () => {
    const { controller, store } = make();
    expect(controller.create('ico')).toBe(true);
    const made = store.exports()[0];
    expect(made.format).toBe('ico');
    expect(made.rows).toEqual([{ size: 32, zone: 'z1', imageFormat: 'bmp' }]);
    expect(controller.selected()?.id).toBe(made.id);
  });

  it('makes a preset\'s rows from the zone (D3) and gives a new cursor its hot spot', () => {
    const { controller, store } = make();
    controller.create('cur', IMAGE_PRESETS.find((p) => p.id === 'cursor'));
    expect(store.exports()[0].rows.map((r) => r.size)).toEqual([32, 48, 64]);
    expect(store.exports()[0].hotspot).toEqual({ x: 0, y: 0 });
  });

  it('refuses a new export when the drawing has no zone', () => {
    const { controller, store } = make({ zones: [] });
    expect(controller.create('ico')).toBe(false);
    expect(store.exports()).toEqual([]);
  });

  it('takes a format\'s limits when the format changes: 256 at most in an icon, no image format in a PNG', () => {
    const { controller, store } = make({ exports: [icon({ format: 'png', rows: [{ size: 512, zone: 'z1', imageFormat: null }, { size: 300, zone: 'z1', imageFormat: null }] })] });
    controller.setFormat('ico');
    // Both sizes are cut to 256, which a size can appear once at: one row is left, as PNG (BMP below 256 only).
    expect(store.exports()[0].rows).toEqual([{ size: 256, zone: 'z1', imageFormat: 'png' }]);
    controller.setFormat('png');
    expect(store.exports()[0].rows[0].imageFormat).toBeNull();
  });

  it('keeps a size once: the second is refused with the store\'s rule', () => {
    const { controller, store } = make({ exports: [icon()] });
    controller.setRowSize(0, 256);
    expect(controller.error()).toMatch(/once/);
    expect(store.exports()[0].rows[0].size).toBe(16);
  });

  it('follows the default image format when a row\'s size moves across 256, and keeps a choice the user made', () => {
    const { controller, store } = make({ exports: [icon({ rows: [{ size: 16, zone: 'z1', imageFormat: 'bmp' }, { size: 32, zone: 'z1', imageFormat: 'png' }] })] });
    controller.setRowSize(0, 256);
    expect(store.exports()[0].rows[0]).toEqual({ size: 256, zone: 'z1', imageFormat: 'png' });
    controller.setRowSize(1, 48);
    expect(store.exports()[0].rows[1].imageFormat).toBe('png');
  });

  it('shows a row whose zone is gone as missing, and refuses to run (D3)', () => {
    const { controller, posted } = make({ exports: [icon()], zones: [] });
    controller.open();
    expect(controller.missingRows()).toHaveLength(2);
    expect(controller.problems()).toContain('missingZone');
    controller.start();
    expect(posted.some((r) => r.type === 'imageExport')).toBe(false);
  });

  it('asks for a preview after a change, and asks again after the next', async () => {
    const { controller, posted } = make({ exports: [icon()] });
    controller.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(posted.filter((r) => r.type === 'imagePreview')).toHaveLength(1);
    controller.setRowSize(0, 24);
    await vi.advanceTimersByTimeAsync(10);
    expect(posted.filter((r) => r.type === 'imagePreview')).toHaveLength(2);
  });

  it('holds an export that needs a clip until the drawing has one', () => {
    const { controller } = make({ exports: [icon({ format: 'gif', rows: [{ size: 32, zone: 'z1' }] })] });
    expect(controller.problems()).toContain('noClip');
    controller.handle({ type: 'imageClipList', clips: [{ name: 'spin', durationS: 1, loops: true }] });
    controller.setClip('spin');
    expect(controller.problems()).toEqual([]);
  });

  it('starts an SVG and a WebP with the drawing\'s clip, as their names say, and a still once the user takes it away', () => {
    // Found by hand (2026-12-16): "WebP (animated with a clip)" started as a still, and its file had no frame.
    const { controller, store } = make();
    controller.handle({ type: 'imageClipList', clips: [{ name: 'spin', durationS: 2, loops: true }] });
    for (const format of ['gif', 'svg', 'webp'] as const) {
      controller.create(format);
      expect(store.exports().at(-1)?.clip, format).toBe('spin');
    }
    // The WebP, made last, is the one selected: without its clip it is a still, which needs none.
    controller.setClip(null);
    expect(store.exports().at(-1)?.clip ?? null).toBeNull();
    expect(controller.problems()).toEqual([]);
    // A format changed to one that plays a clip takes it too; a still format has none.
    controller.create('png');
    controller.setFormat('webp');
    expect(store.exports().at(-1)?.clip).toBe('spin');
    controller.setFormat('png');
    expect(store.exports().at(-1)?.clip ?? null).toBeNull();
  });

  it('plays a clip\'s frames at the preview\'s rate and shows a still\'s one picture', () => {
    const { controller, posted } = make({ exports: [icon()] });
    controller.open();
    controller.requestPreview();
    const asked = posted.filter((r) => r.type === 'imagePreview').at(-1) as Extract<ImageExportRequest, { type: 'imagePreview' }>;
    controller.handle({ type: 'imagePreviewed', id: asked.id, rows: [{ size: 16, zone: 'z1', frames: [new Blob(['a']), new Blob(['b'])] }], fps: 10 });
    expect(controller.preview().rows[0].urls).toHaveLength(2);
    expect(controller.frame()).toBe(0);
    vi.advanceTimersByTime(250);
    expect(controller.frame()).toBeGreaterThan(0);
    controller.close();
    expect(controller.preview().rows).toEqual([]);
  });

  it('ignores a preview an older request asked for', () => {
    const { controller } = make({ exports: [icon()] });
    controller.open();
    controller.requestPreview();
    controller.handle({ type: 'imagePreviewed', id: 999, rows: [{ size: 16, zone: 'z1', frames: [new Blob(['a'])] }], fps: null });
    expect(controller.preview().rows).toEqual([]);
  });

  it('turns a click on the drawing into a hot spot, as a fraction of the zone, and refuses one outside', () => {
    const { controller, store } = make({ exports: [icon({ format: 'cur', hotspot: { x: 0, y: 0 } })] });
    controller.hotspotPicked({ x: 25, y: 75 });
    expect(store.exports()[0].hotspot).toEqual({ x: 0.25, y: 0.25 });
    controller.hotspotPicked({ x: 500, y: 50 });
    expect(controller.error()).toBe('outside');
    expect(store.exports()[0].hotspot).toEqual({ x: 0.25, y: 0.25 });
  });

  describe('the files (D19)', () => {
    const run = async (made: ReturnType<typeof make>, files: { name: string; blob: Blob }[], snippet: string | null = null) => {
      made.controller.start();
      const request = made.posted.filter((r) => r.type === 'imageExport').at(-1) as Extract<ImageExportRequest, { type: 'imageExport' }>;
      made.controller.handle({ type: 'imageDone', id: request.id, files, snippet, notes: {} as never });
      // The zip is made by a library that loads on demand: real I/O that fake timers do not run.
      await vi.waitFor(() => expect(made.controller.result()).not.toBeNull(), { timeout: 5000 });
    };

    it('downloads one file as it is', async () => {
      const made = make({ exports: [icon()] });
      made.controller.open();
      await run(made, [{ name: 'app.ico', blob: new Blob(['x']) }]);
      expect(made.downloads).toEqual(['app.ico']);
      expect(made.controller.result()?.delivered).toBe('download');
    });

    it('downloads several files as one zip named after the export', async () => {
      const made = make({ exports: [icon({ format: 'png' })] });
      made.controller.open();
      await run(made, [
        { name: 'app-16.png', blob: new Blob(['a']) },
        { name: 'app-256.png', blob: new Blob(['b']) },
      ]);
      expect(made.downloads).toEqual(['app.zip']);
      expect(made.controller.result()?.files).toHaveLength(2);
    });

    it('keeps the snippet of the web set to show beside the files', async () => {
      const made = make({ exports: [icon({ format: 'webset' })] });
      made.controller.open();
      await run(made, [{ name: 'favicon.ico', blob: new Blob(['x']) }], '<link rel="icon" href="/favicon.ico">');
      expect(made.controller.result()?.snippet).toContain('favicon.ico');
    });

    it('writes straight into the remembered folder when the browser still allows it, and downloads nothing', async () => {
      const handles = memoryHandles();
      const folder = directory('icons');
      handles.kept.set('d1|e1', folder);
      const made = make({ exports: [icon({ format: 'png' })], folders: true, handles });
      made.controller.open();
      await run(made, [
        { name: 'app-16.png', blob: new Blob(['a']) },
        { name: 'app-256.png', blob: new Blob(['b']) },
      ]);
      expect([...folder.written.keys()]).toEqual(['app-16.png', 'app-256.png']);
      expect(made.downloads).toEqual([]);
      expect(made.controller.result()?.delivered).toBe('folder');
    });

    it('falls back to the zip when the folder\'s permission has gone (it needs a click to ask again)', async () => {
      const handles = memoryHandles();
      handles.kept.set('d1|e1', directory('icons', 'prompt'));
      const made = make({ exports: [icon({ format: 'png' })], folders: true, handles });
      made.controller.open();
      await run(made, [
        { name: 'app-16.png', blob: new Blob(['a']) },
        { name: 'app-256.png', blob: new Blob(['b']) },
      ]);
      expect(made.downloads).toEqual(['app.zip']);
    });

    it('remembers the folder the user picks, per drawing and export', async () => {
      const handles = memoryHandles();
      const folder = directory('web');
      const made = make({ exports: [icon({ format: 'png' })], folders: true, handles });
      (made.controller as unknown as { options: { chooseFolder: () => Promise<DirectoryLike> } }).options.chooseFolder = async () => folder;
      made.controller.open();
      await run(made, [{ name: 'app-16.png', blob: new Blob(['a']) }, { name: 'app-256.png', blob: new Blob(['b']) }]);
      await made.controller.saveToFolder();
      expect(handles.kept.get('d1|e1')).toBe(folder);
      expect(made.controller.folderName()).toBe('web');
      expect(folder.written.size).toBe(2);
    });
  });
});
