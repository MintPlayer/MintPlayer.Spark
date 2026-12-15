import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addMultiLeader,
  BlockRecord,
  defaultMultiLeaderLook,
  DimensionAngular3Pt,
  DimensionDiameter,
  DimensionLinear,
  DimensionRadius,
  ensureMultiLeaderStyle,
  Leader,
  Line,
  mirrorAcross,
  MultiLeader,
  readDxf,
  rotationAbout,
  scalingAbout,
  Tolerance,
  transformEntity,
  TransformRefused,
  translation,
  writeDxf,
  XYZ,
  type CadDocument,
  type MultiLeaderGeometry,
} from './index';
import { numberedObject } from './generated/imaging';

// The transforms of annotation (annotation PRD D4 to D7, D29): invented drawings, nothing of a real one.

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9);
const at = (p: { x: number; y: number }, x: number, y: number) => {
  close(p.x, x);
  close(p.y, y);
};

const linear = (): DimensionLinear => {
  const d = new DimensionLinear();
  d.definitionPoint = new XYZ(10, 3, 0);
  d.firstPoint = new XYZ(0, 0, 0);
  d.secondPoint = new XYZ(10, 0, 0);
  d.textMiddlePoint = new XYZ(5, 3, 0);
  d.measurement = 10;
  d.text = 'about <>';
  d.textRotation = 0.2;
  return d;
};

describe('a dimension through a similarity', () => {
  it('moves with its points, its text place and its measurement kept', () => {
    const d = linear();
    transformEntity(d, translation(100, -20));
    at(d.firstPoint, 100, -20);
    at(d.secondPoint, 110, -20);
    at(d.definitionPoint, 110, -17);
    at(d.textMiddlePoint, 105, -17);
    close(d.measurement, 10);
    expect(d.text).toBe('about <>');
  });

  it('turns: the dimension line turns, the text keeps its own turn from the default', () => {
    const d = linear();
    transformEntity(d, rotationAbout([0, 0], Math.PI / 2));
    at(d.secondPoint, 0, 10);
    close(d.rotation, Math.PI / 2);
    close(d.textRotation, 0.2);
  });

  it('scales: lengths scale and the measured value is measured again, a typed text stays', () => {
    const d = linear();
    transformEntity(d, scalingAbout([0, 0], 2));
    at(d.secondPoint, 20, 0);
    close(d.measurement, 20);
    expect(d.text).toBe('about <>');
    const r = new DimensionRadius();
    r.leaderLength = 3;
    r.measurement = 4;
    transformEntity(r, scalingAbout([0, 0], 2));
    close(r.leaderLength, 6);
    close(r.measurement, 8);
    const diameter = new DimensionDiameter();
    diameter.measurement = 5;
    transformEntity(diameter, scalingAbout([0, 0], 3));
    close(diameter.measurement, 15);
  });

  it('mirrors: the text turns the other way and stays readable, an angle stays an angle', () => {
    const d = linear();
    transformEntity(d, mirrorAcross([0, 0], [1, 0]));
    at(d.secondPoint, 10, 0);
    at(d.definitionPoint, 10, -3);
    close(d.textRotation, -0.2);
    const a = new DimensionAngular3Pt();
    a.angleVertex = new XYZ(0, 0, 0);
    a.firstPoint = new XYZ(5, 0, 0);
    a.secondPoint = new XYZ(0, 5, 0);
    a.measurement = Math.PI / 2;
    transformEntity(a, scalingAbout([0, 0], 4));
    close(a.measurement, Math.PI / 2);
  });
});

describe('a LEADER through a similarity', () => {
  it('moves, turns and scales its vertices and its text', () => {
    const leader = new Leader();
    leader.vertices = [new XYZ(0, 0, 0), new XYZ(4, 0, 0)];
    leader.annotationOffset = new XYZ(1, 0, 0);
    leader.textHeight = 2;
    transformEntity(leader, scalingAbout([0, 0], 2));
    transformEntity(leader, rotationAbout([0, 0], Math.PI / 2));
    at(leader.vertices[1], 0, 8);
    at(leader.annotationOffset, 0, 2);
    close(leader.textHeight, 4);
  });
});

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

const geometry: MultiLeaderGeometry = {
  z: 0,
  scale: 1,
  arrow: '',
  arrowSize: 2.5,
  landingOn: true,
  gap: 1,
  path: 'straight',
  roots: [{ lines: [{ points: [[0, 0]] }], connection: [20, 6], direction: [1, 0], landing: 3 }],
  text: { value: 'Fence post', at: [24, 7.6], direction: [1, 0], height: 2.5, boxWidth: 0, boxHeight: 3.3, attachment: 1, styleName: 'Standard', frame: false, lineSpacing: 1, mask: false },
  block: null,
};

const multileader = (document: CadDocument): MultiLeader => {
  const style = ensureMultiLeaderStyle(document, 'Survey', { arrowSize: 2.5, textHeight: 2.5, landingGap: 1, landingDistance: 3 });
  return addMultiLeader(document, document.modelSpace()!, geometry, defaultMultiLeaderLook, style);
};

describe('a MULTILEADER through a similarity', () => {
  it('moves its tips, its landing and its text together', () => {
    const entity = multileader(template());
    transformEntity(entity, translation(10, 5));
    const data = entity.contextData;
    at(data.leaderRoots[0].lines[0].points[0], 10, 5);
    at(data.leaderRoots[0].connectionPoint, 30, 11);
    at(data.textLocation, 34, 12.6);
  });

  it('scales its sizes with it, and keeps mirrored text readable', () => {
    const entity = multileader(template());
    transformEntity(entity, scalingAbout([0, 0], 2));
    close(entity.contextData.textHeight, 5);
    close(entity.contextData.arrowheadSize, 5);
    close(entity.contextData.leaderRoots[0].landingDistance, 6);
    transformEntity(entity, mirrorAcross([0, 0], [0, 1]));
    at(entity.contextData.leaderRoots[0].connectionPoint, -40, 12);
    // The text direction ran to the right; mirrored it runs to the left, which is read upside down: it is turned back.
    expect(Math.abs(entity.contextData.textRotation)).toBeLessThan(Math.PI / 2 + 1e-9);
  });
});

describe('what has no rule is still refused', () => {
  it('names a tolerance', () => {
    expect(() => transformEntity(new Tolerance(), translation(1, 0))).toThrow(TransformRefused);
  });
});

describe('a copied dimension through a DXF file', () => {
  it('comes back with its moved points, its own block and its text', () => {
    const document = template();
    const block = new BlockRecord('*D1');
    numberedObject(document, block);
    document.blockRecords.add(block);
    const picture = new Line();
    numberedObject(document, picture);
    picture.owner = block;
    block.entities.push(picture);
    const dimension = linear();
    numberedObject(document, dimension);
    dimension.owner = document.modelSpace()!;
    dimension.block = block;
    dimension.style = document.dimensionStyles.get('Standard') ?? null;
    document.modelSpace()!.entities.push(dimension);
    transformEntity(dimension, rotationAbout([0, 0], Math.PI / 2));
    transformEntity(dimension, translation(30, 40));

    const read = readDxf(writeDxf(document).data).document;
    const back = read.modelSpace()!.entities.find((e) => e instanceof DimensionLinear) as DimensionLinear;
    expect(back).toBeDefined();
    at(back.firstPoint, 30, 40);
    at(back.secondPoint, 30, 50);
    at(back.definitionPoint, 27, 50);
    close(back.rotation, Math.PI / 2);
    close(back.measurement, 10);
    expect(back.text).toBe('about <>');
    expect(back.block?.name).toBe('*D1');
  });
});
