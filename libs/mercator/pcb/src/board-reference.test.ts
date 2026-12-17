import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BlockRecord,
  Circle,
  Insert,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  PcbLayer,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  PcbPart,
  PcbShape,
  Point,
  readDxf,
  TextEntity,
  UnitsType,
  XY,
  XYZ,
  type CadDocument,
  type Entity,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { BOARD_REFERENCE_LAYERS, boardReference, isConnectorDesignator } from './board-reference';

// The `board` preset of a reference to a PCB design (docs/mercator_pcb_PRD.md D22, §5.8 J4).

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

function rectangle(x0: number, y0: number, x1: number, y1: number): LwPolyline {
  const made = new LwPolyline();
  made.isClosed = true;
  made.vertices = [new LwPolylineVertex(new XY(x0, y0)), new LwPolylineVertex(new XY(x1, y0)), new LwPolylineVertex(new XY(x1, y1)), new LwPolylineVertex(new XY(x0, y1))];
  return made;
}

function board(): { document: CadDocument; entities: Entity[] } {
  const document = template();
  document.header.insUnits = UnitsType.Millimeters;
  const layer = (name: string, role: PcbLayerRole): Layer => {
    const made = new Layer(name);
    made.handle = document.header.handleSeed++;
    made.pcb = Object.assign(new PcbLayer(), { role });
    document.layers.add(made);
    return made;
  };
  const edge = layer('Edge.Cuts', PcbLayerRole.Outline);
  const fab = layer('F.Fab', PcbLayerRole.FabTop);
  const yard = layer('F.CrtYd', PcbLayerRole.CourtyardTop);
  const copper = layer('F.Cu', PcbLayerRole.Copper);
  const footprint = (name: string, withFab: boolean): BlockRecord => {
    const block = new BlockRecord(name);
    block.handle = document.header.handleSeed++;
    document.blockRecords.add(block);
    const outline = withFab ? rectangle(0, 0, 4, 2) : rectangle(-1, -1, 5, 3);
    outline.layer = withFab ? fab : yard;
    outline.owner = block;
    block.entities.push(outline);
    if (name === 'HDR') {
      // A courtyard too: the fabrication outline wins.
      const crt = rectangle(-9, -9, 9, 9);
      crt.layer = yard;
      crt.owner = block;
      block.entities.push(crt);
      const peg = new PcbPad();
      peg.kind = PcbPadKind.Hole;
      peg.location = new XYZ(1, 0, 0);
      peg.drill = 2;
      peg.layer = copper;
      peg.owner = block;
      block.entities.push(peg);
    }
    return block;
  };
  const insert = (block: BlockRecord, designator: string, x: number, y: number, bottom: boolean): Insert => {
    const made = new Insert();
    made.block = block;
    made.insertPoint = new XYZ(x, y, 0);
    if (bottom) made.xScale = -1;
    made.layer = copper;
    made.pcb = Object.assign(new PcbShape(), { part: Object.assign(new PcbPart(), { id: 1, designator, bottom }) });
    return made;
  };
  const entities: Entity[] = [];
  const outline = rectangle(0, 0, 50, 30);
  outline.layer = edge;
  entities.push(outline);
  const mount = new PcbPad();
  mount.kind = PcbPadKind.Hole;
  mount.location = new XYZ(3, 3, 0);
  mount.drill = 3.2;
  mount.layer = copper;
  entities.push(mount);
  entities.push(insert(footprint('HDR', true), 'J1', 10, 5, false));
  entities.push(insert(footprint('USB', false), 'P2', 40, 20, true));
  entities.push(insert(footprint('RES', true), 'R1', 25, 15, false));
  const track = new Line();
  track.layer = copper;
  entities.push(track);
  return { document, entities };
}

function target(units: UnitsType): CadDocument {
  const document = template();
  document.header.insUnits = units;
  for (const name of Object.values(BOARD_REFERENCE_LAYERS)) {
    const layer = new Layer(name);
    layer.handle = document.header.handleSeed++;
    document.layers.add(layer);
  }
  return document;
}

describe('isConnectorDesignator', () => {
  it('takes J, P, X and CN', () => {
    expect(['J1', 'P12', 'X3', 'CN4', 'j2'].every(isConnectorDesignator)).toBe(true);
    expect(['R1', 'C3', 'U1', 'SW1', ''].some(isConnectorDesignator)).toBe(false);
  });
});

describe('boardReference', () => {
  it('copies the outline, the holes and each connector at the board\'s coordinates', () => {
    const { document, entities } = board();
    const into = target(UnitsType.Millimeters);
    const reference = boardReference(document, entities, into);

    expect(reference.connectors).toEqual([
      { designator: 'J1', x: 10, y: 5 },
      { designator: 'P2', x: 40, y: 20 },
    ]);
    expect(reference.entities.every((entity) => entity.handle === 0 && entity.owner === null)).toBe(true);

    const outline = reference.entities.filter((entity) => entity.layer === into.layers.get(BOARD_REFERENCE_LAYERS.outline));
    expect(outline).toHaveLength(1);
    expect((outline[0] as LwPolyline).vertices[2].location.x).toBe(50);

    const holes = reference.entities.filter((entity): entity is Circle => entity instanceof Circle);
    // The board's own hole, and the header's mounting hole where the footprint puts it.
    expect(holes.map((hole) => [hole.center.x, hole.center.y, hole.radius])).toEqual([
      [3, 3, 1.6],
      [11, 5, 1],
    ]);

    const connectors = reference.entities.filter((entity) => entity.layer === into.layers.get(BOARD_REFERENCE_LAYERS.connectors));
    expect(connectors.filter((entity) => entity instanceof Point).map((point) => [(point as Point).location.x, (point as Point).location.y])).toEqual([
      [10, 5],
      [40, 20],
    ]);
    expect(connectors.filter((entity) => entity instanceof TextEntity).map((text) => (text as TextEntity).value)).toEqual(['J1', 'P2']);
    // J1's fabrication outline (not its courtyard) at its place: 4 x 2 from (10, 5).
    const header = connectors.filter((entity): entity is LwPolyline => entity instanceof LwPolyline)[0];
    expect(header.vertices.map((vertex) => [vertex.location.x, vertex.location.y])).toEqual([
      [10, 5],
      [14, 5],
      [14, 7],
      [10, 7],
    ]);
  });

  it('mirrors a part on the bottom, and falls back to its courtyard', () => {
    const { document, entities } = board();
    const reference = boardReference(document, entities, target(UnitsType.Millimeters));
    const usb = reference.entities.filter((entity): entity is LwPolyline => entity instanceof LwPolyline).filter((entity) => entity.layer?.name === BOARD_REFERENCE_LAYERS.connectors)[1];
    // The courtyard (-1..5, -1..3) mirrored in x about the insert at (40, 20).
    const xs = usb!.vertices.map((vertex) => vertex.location.x);
    const ys = usb!.vertices.map((vertex) => vertex.location.y);
    expect(Math.min(...xs)).toBeCloseTo(35);
    expect(Math.max(...xs)).toBeCloseTo(41);
    expect(Math.min(...ys)).toBeCloseTo(19);
    expect(Math.max(...ys)).toBeCloseTo(23);
  });

  it('scales the copy to the drawing\'s unit', () => {
    const { document, entities } = board();
    const reference = boardReference(document, entities, target(UnitsType.Meters));
    expect(reference.connectors[0]).toEqual({ designator: 'J1', x: 0.01, y: 0.005 });
    const outline = reference.entities.find((entity): entity is LwPolyline => entity instanceof LwPolyline)!;
    expect(outline.vertices[2].location.x).toBeCloseTo(0.05);
    expect(reference.entities.find((entity): entity is Circle => entity instanceof Circle)!.radius).toBeCloseTo(0.0016);
  });
});
