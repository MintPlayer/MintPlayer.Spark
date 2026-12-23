import { describe, expect, it } from 'vitest';
import type { DrawingFilesService } from '../files/drawing-files.service';
import type { DrawingFileInfo } from '../files/file-types';
import { PictureLayer, type PictureLayerHost } from './picture-layer';
import { bestLineSnap } from './picture-snaps';
import type { PictureItem, PicturesResponse } from './picture-types';

// The pictures of an open drawing as the page keeps them (annotation PRD D17, D26): found among the drawing's files, hidden by their layers,
// told of when the drawing lacks the file. Nothing is opened here: no tile is asked for. The files are invented.

const file = (id: string, name: string, kind: 'image' | 'pdf' = 'image'): DrawingFileInfo => ({
  id,
  name,
  kind,
  contentType: 'x',
  bytes: 1,
  sha256: id,
  width: 100,
  height: 50,
  createdAt: '2026-12-14T00:00:00Z',
  download: `/f/${id}`,
  source: null,
});

const item = (over: Partial<PictureItem>): PictureItem => ({
  handle: 'A1',
  cell: 0,
  kind: 'image',
  order: 0,
  layer: 0,
  top: 0,
  matrix: [10, 0, 0, 5, 0, 0],
  clip: null,
  brightness: 50,
  contrast: 50,
  fade: 0,
  fileName: 'photo.png',
  fileId: null,
  page: 1,
  pixelsWide: 100,
  pixelsHigh: 50,
  pageWidth: null,
  pageHeight: null,
  layersOff: [],
  ...over,
});

const message = (scope: string, items: PictureItem[], owner = 'M1'): PicturesResponse => ({ type: 'pictures', scope, owner, items });

function layer(files: DrawingFileInfo[] | Error) {
  const forgotten: string[] = [];
  const modes: Record<number, 'edit' | 'hidden'> = {};
  let repaints = 0;
  let listed = 0;
  const host: PictureLayerHost = {
    drawingKey: () => 'drawing-1',
    layerMode: (index) => modes[index],
    layerName: (index) => (index === 3 ? 'Plans' : '0'),
    repaint: () => void repaints++,
    forget: (id) => void forgotten.push(id),
  };
  const service = {
    list: async () => {
      listed++;
      if (files instanceof Error) throw files;
      return { files, storageBytes: 0, maxStorageBytes: 1 };
    },
  } as unknown as DrawingFilesService;
  return { layer: new PictureLayer(host, service), modes, forgotten, repaints: () => repaints, listed: () => listed };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('the pictures of a drawing on the page', () => {
  it('asks for the drawing\'s files once, and places a picture whose file it finds', async () => {
    const { layer: pictures, listed } = layer([file('f1', 'Photo.png')]);
    pictures.receive(message('c0', [item({ handle: 'A1' })]));
    pictures.receive(message('c1', [item({ handle: 'A2', order: 0 })]));
    await settle();
    expect(listed()).toBe(1);
    const placements = pictures.placementsOf('M1');
    expect(placements.map((p) => p.id)).toEqual(['A1', 'A2']);
    expect(placements[0].imageId).toBe('f1');
    expect(placements[0].order).toBeLessThan(placements[1].order);
    // Another layout's block has none of them.
    expect(pictures.placementsOf('P1')).toEqual([]);
    expect(pictures.notes()).toEqual([]);
  });

  it('says plainly which files the drawing lacks, once for each name, and keeps the shapes that show it', async () => {
    const { layer: pictures } = layer([file('f1', 'other.png')]);
    pictures.receive(message('c0', [item({ handle: 'A1', fileName: 'C:\\plans\\lost.tif' }), item({ handle: 'A2', fileName: 'LOST.TIF', cell: 4 })]));
    await settle();
    expect(pictures.placementsOf('M1')).toEqual([]);
    const [note, ...rest] = pictures.notes();
    expect(rest).toEqual([]);
    expect(note).toMatchObject({ kind: 'missing', name: 'lost.tif', pictureKind: 'image' });
    expect(note.entities).toEqual([{ handle: 'A1', cell: 0 }, { handle: 'A2', cell: 4 }]);
  });

  it('gives the frame of a missing file its name, in the middle of the frame', async () => {
    const { layer: pictures } = layer([file('f1', 'other.png')]);
    pictures.receive(message('c0', [item({ handle: 'A1', fileName: 'C:\\plans\\lost.tif', matrix: [10, 0, 0, 4, 100, 200] })]));
    await settle();
    const [label] = pictures.missingOf('M1');
    expect(label.name).toBe('lost.tif');
    expect(label.at).toEqual([105, 202]);
    expect(pictures.missingOf('other-owner')).toEqual([]);
  });

  it('calls no file missing while it does not know the files (a server that did not answer)', async () => {
    const { layer: pictures } = layer(new Error('offline'));
    pictures.receive(message('c0', [item({})]));
    await settle();
    expect(pictures.files()).toBeNull();
    expect(pictures.notes()).toEqual([]);
    expect(pictures.placementsOf('M1')).toEqual([]);
  });

  it('shows the picture when the file is added, and not before', async () => {
    const list: DrawingFileInfo[] = [];
    const { layer: pictures, repaints } = layer(list);
    pictures.receive(message('c0', [item({})]));
    await settle();
    expect(pictures.notes()).toHaveLength(1);
    const before = repaints();
    list.push(file('f9', 'photo.png'));
    pictures.filesChanged();
    await settle();
    expect(repaints()).toBeGreaterThan(before);
    expect(pictures.notes()).toEqual([]);
    expect(pictures.placementsOf('M1')).toHaveLength(1);
  });

  it('leaves out, in a viewport that freezes its layer, the pictures on that layer, and only there', async () => {
    const { layer: pictures } = layer([file('f1', 'photo.png')]);
    pictures.receive(message('c0', [item({ layer: 3, top: -1 }), item({ handle: 'A2', layer: 1, top: -1 })]));
    await settle();
    expect(pictures.placementsOf('M1')).toHaveLength(2);
    expect(pictures.placementsOf('M1', ['Plans']).map((p) => p.id)).toEqual(['A2']);
    expect(pictures.placementsOf('M1')).toHaveLength(2);
  });

  it('leaves out a picture whose layer is hidden, and draws it again when the layer shows', async () => {
    const { layer: pictures, modes } = layer([file('f1', 'photo.png')]);
    pictures.receive(message('c0', [item({ layer: 3, top: 3 })]));
    await settle();
    modes[3] = 'hidden';
    pictures.layersChanged();
    expect(pictures.placementsOf('M1')).toEqual([]);
    modes[3] = 'edit';
    pictures.layersChanged();
    expect(pictures.placementsOf('M1')).toHaveLength(1);
  });

  it('forgets the pictures of a cell that is drawn again without them, and of a drawing that closes', async () => {
    const { layer: pictures } = layer([file('f1', 'photo.png')]);
    pictures.receive(message('c0', [item({})]));
    await settle();
    expect(pictures.placementsOf('M1')).toHaveLength(1);
    pictures.receive(message('c0', []));
    expect(pictures.placementsOf('M1')).toEqual([]);
    pictures.receive(message('c0', [item({})]));
    pictures.reset();
    expect(pictures.placementsOf('M1')).toEqual([]);
    expect(pictures.files()).toBeNull();
  });

  it('lists what the image manager shows from the pictures it has seen', async () => {
    const { layer: pictures } = layer([file('f1', 'photo.png'), file('f2', 'plan.pdf', 'pdf')]);
    pictures.receive(message('c0', [item({}), item({ handle: 'A2' }), item({ handle: 'A3', kind: 'underlay', fileName: 'plan.pdf' })]));
    await settle();
    const { images, pdfUses } = pictures.uses();
    expect(images).toEqual([expect.objectContaining({ fileId: 'f1', uses: 2 })]);
    expect(pdfUses).toEqual({ f2: 1 });
  });
});

describe('the snaps of a PDF\'s lines', () => {
  const found = [
    { at: [10, 0] as const, kind: 'nearest' as const },
    { at: [5, 0] as const, kind: 'midpoint' as const },
    { at: [0, 1] as const, kind: 'endpoint' as const },
    { at: [0, 2] as const, kind: 'endpoint' as const },
  ];

  it('takes an end before a middle before the closest point, and the nearer of two ends', () => {
    expect(bestLineSnap(found as never, [0, 1.8], {})).toMatchObject({ kind: 'endpoint', point: [0, 2] });
  });

  it('takes only the kinds the running snaps allow', () => {
    expect(bestLineSnap(found as never, [0, 0], { kinds: new Set(['midpoint']) })).toMatchObject({ kind: 'midpoint', point: [5, 0] });
    expect(bestLineSnap(found as never, [0, 0], { kinds: new Set(['center']) })).toBeNull();
    expect(bestLineSnap([], [0, 0], {})).toBeNull();
  });
});
