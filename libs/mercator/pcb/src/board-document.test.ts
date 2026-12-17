import { Circle, Hatch, HatchPolylineEdge, LwPolyline, readDxf, writeDocumentDxf, type CadDocument } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { boardDocument } from './board-document';
import type { FabBoard, FabPad } from './fab-board';

function pad(over: Partial<FabPad>): FabPad {
  return {
    designator: 'R1',
    number: '1',
    net: '',
    x: 0,
    y: 0,
    shape: 'rect',
    w: 1,
    h: 0.5,
    rotation: 0,
    polygon: [],
    layers: 1,
    drill: 0,
    plated: false,
    maskExpansion: 0.05,
    pasteExpansion: 0,
    ...over,
  };
}

function board(): FabBoard {
  return {
    name: 'test',
    copperCount: 2,
    thickness: 1.6,
    outerCopperOz: 1,
    innerCopperOz: 0.5,
    finish: 'hasl',
    clearance: 0.2,
    trackWidth: 0.2,
    outlines: [[0, 0, 20, 0, 20, 10, 0, 10]],
    pads: [
      pad({ x: 2, y: 2 }),
      pad({ x: 5, y: 2, shape: 'circle', w: 1.6, h: 1.6, layers: 3, drill: 0.8, plated: true, maskExpansion: 0.1, pasteExpansion: null }),
      pad({ x: 8, y: 2, shape: 'oval', w: 2, h: 1, layers: 2, rotation: 30 }),
      pad({ x: 11, y: 2, shape: 'polygon', polygon: [0, 0, 1, 0, 1, 1, 0, 1], layers: 1, pasteExpansion: null }),
      pad({ x: 14, y: 2, shape: 'circle', w: 3, h: 3, layers: 0, drill: 3, plated: false, maskExpansion: null, pasteExpansion: null }),
    ],
    tracks: [{ net: 'A', layer: 0, width: 0.25, points: [2, 2, 5, 2, 5, 5] }],
    vias: [{ net: 'A', x: 5, y: 5, diameter: 0.6, drill: 0.3, from: 0, to: 1, tented: true }],
    regions: [{ net: 'A', layer: 1, points: [0, 0, 4, 0, 4, 4] }],
    strokes: [
      { layer: 'silk', side: 0, x0: 1, y0: 1, x1: 3, y1: 1, width: 0.15 },
      { layer: 'silk', side: 1, x0: 1, y0: 1, x1: 3, y1: 1, width: 0.15 },
      { layer: 'courtyard', side: 0, x0: 1, y0: 1, x1: 3, y1: 1, width: 0.05 },
    ],
    fills: [{ layer: 'fab', side: 1, points: [0, 0, 1, 0, 1, 1] }],
    parts: [],
  };
}

/** The entity count of each layer that has any. */
function counts(document: CadDocument): Record<string, number> {
  const made: Record<string, number> = {};
  for (const entity of document.modelSpace()!.entities) {
    const name = entity.layer!.name;
    made[name] = (made[name] ?? 0) + 1;
  }
  return made;
}

describe('boardDocument', () => {
  it('has one layer per board layer, named as KiCad names them, with its role', () => {
    const names = boardDocument(board()).layers.entries().map((layer) => layer.name);
    for (const name of ['Edge.Cuts', 'F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Fab', 'B.Fab', 'F.CrtYd', 'B.CrtYd', 'Drill.PTH', 'Drill.NPTH']) {
      expect(names).toContain(name);
    }
    expect(boardDocument({ ...board(), copperCount: 4 }).layers.entries().map((layer) => layer.name)).toEqual(expect.arrayContaining(['In1.Cu', 'In2.Cu']));
    const silk = boardDocument(board()).layers.get('F.SilkS')!;
    expect(silk.pcb!.role).toBe(2);
    expect(silk.color.isByLayer).toBe(false);
  });

  it('puts each item on its layers', () => {
    const document = boardDocument(board());
    // Copper: pad 1 (F), pad 2 (F, B), pad 3 oval (B), pad 4 polygon (F), track (F), via (F, B), region (B).
    expect(counts(document)).toEqual({
      'Edge.Cuts': 1,
      'F.Cu': 5,
      'B.Cu': 4,
      'F.Mask': 3,
      'B.Mask': 2,
      'F.Paste': 1,
      'B.Paste': 1,
      'F.SilkS': 1,
      'B.SilkS': 1,
      'F.CrtYd': 1,
      'B.Fab': 1,
      'Drill.PTH': 2,
      'Drill.NPTH': 1,
    });
  });

  it('draws the shapes: closed outline, a track of constant width, solid hatches, drills as circles', () => {
    const entities = boardDocument(board()).modelSpace()!.entities;
    const outline = entities.find((e) => e.layer!.name === 'Edge.Cuts') as LwPolyline;
    expect(outline.isClosed).toBe(true);
    const track = entities.find((e) => e.layer!.name === 'F.Cu' && e instanceof LwPolyline) as LwPolyline;
    expect(track.constantWidth).toBe(0.25);
    expect(track.vertices).toHaveLength(3);
    expect(entities.filter((e) => e.layer!.name === 'B.Cu').every((e) => e instanceof Hatch && e.isSolid)).toBe(true);
    const drills = entities.filter((e) => e.layer!.name === 'Drill.PTH') as Circle[];
    expect(drills.map((d) => d.radius)).toEqual([0.4, 0.15]);
  });

  it('opens the mask by the expansion and leaves a covered pad closed', () => {
    const entities = boardDocument(board()).modelSpace()!.entities;
    const masks = entities.filter((e) => e.layer!.name === 'F.Mask') as Hatch[];
    // Pad 1: 1 x 0.5 grown by 0.05 on every side: 1.1 x 0.6.
    const vertices = (masks[0].paths[0].edges[0] as HatchPolylineEdge).vertices;
    expect(Math.max(...vertices.map((v) => v.x)) - Math.min(...vertices.map((v) => v.x))).toBeCloseTo(1.1, 9);
    expect(Math.max(...vertices.map((v) => v.y)) - Math.min(...vertices.map((v) => v.y))).toBeCloseTo(0.6, 9);
    // The hole without copper and without mask opening has neither.
    expect(masks).toHaveLength(3);
  });

  it('gives entities to the chosen layers only', () => {
    const document = boardDocument(board(), { layers: new Set(['Edge.Cuts', 'F.SilkS']) });
    expect(counts(document)).toEqual({ 'Edge.Cuts': 1, 'F.SilkS': 1 });
    expect(document.layers.get('B.Cu')).not.toBeNull();
  });

  it('is in millimetres', () => {
    expect(boardDocument(board()).header.insUnits).toBe(4);
  });

  it('writes as DXF and reads back with the same layers and entity counts', () => {
    const written = boardDocument(board());
    const layers = written.layers.entries().map((layer) => layer.name).filter((name) => name !== '0');
    const expected = counts(written);
    const read = readDxf(writeDocumentDxf(written).data).document;
    expect(counts(read)).toEqual(expected);
    const readLayers = read.layers.entries().map((layer) => layer.name);
    for (const name of layers) expect(readLayers).toContain(name);
  });
});
