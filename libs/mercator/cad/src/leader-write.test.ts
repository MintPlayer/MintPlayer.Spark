import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACadVersion, MultiLeader, addMultiLeader, defaultMultiLeaderLook, ensureMultiLeaderStyle, geometryOfMultiLeader, layoutMultiLeader, readDwg, readDxf, writeDwg, writeDxf, type CadDocument, type MultiLeaderGeometry } from './index';

// A MULTILEADER made from nothing: its style in its dictionary, its context data, and what is stored comes back through DWG and DXF, with invented values.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const versions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];

const geometry: MultiLeaderGeometry = {
  z: 0,
  scale: 1,
  arrow: '',
  arrowSize: 2.5,
  landingOn: true,
  gap: 1,
  path: 'straight',
  roots: [
    {
      lines: [{ points: [[0, 0]] }, { points: [[0, 12]] }],
      connection: [20, 6],
      direction: [1, 0],
      landing: 3,
    },
  ],
  text: { value: 'Fence post', at: [24, 7.6], direction: [1, 0], height: 2.5, boxWidth: 0, boxHeight: 3.3, attachment: 1, styleName: 'Standard', frame: false, lineSpacing: 1, mask: false },
  block: null,
};

const made = (): CadDocument => {
  const document = template();
  const style = ensureMultiLeaderStyle(document, 'Survey', { arrowSize: 2.5, textHeight: 2.5, landingGap: 1, landingDistance: 3 });
  addMultiLeader(document, document.modelSpace()!, geometry, defaultMultiLeaderLook, style);
  return document;
};

const only = (document: CadDocument): MultiLeader => document.modelSpace()!.entities.find((e) => e instanceof MultiLeader) as MultiLeader;

const round = (g: MultiLeaderGeometry): unknown => JSON.parse(JSON.stringify(g, (_, v) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v)));

describe('a new MULTILEADER', () => {
  it('has its style in the drawing and its context filled', () => {
    const document = made();
    const entity = only(document);
    expect(entity.style?.name).toBe('Survey');
    expect(document.mLeaderStyles().map((s) => s.name)).toContain('Survey');
    expect(entity.contextData.leaderRoots[0].lines).toHaveLength(2);
    expect(entity.contextData.hasTextContents).toBe(true);
    expect(entity.contextData.textLabel).toBe('Fence post');
    expect(entity.propertyOverrideFlags).toBe(0);
  });

  it('makes the style\'s dictionary when the drawing has none', () => {
    const document = template();
    document.rootDictionary!.remove('ACAD_MLEADERSTYLE');
    const style = ensureMultiLeaderStyle(document, 'Plan', { arrowSize: 2, textHeight: 2, landingGap: 1, landingDistance: 2 });
    expect(document.mLeaderStyles().map((s) => s.name)).toEqual(['Plan']);
    expect(style!.owner).not.toBeNull();
  });

  it('marks what differs from its style as an override', () => {
    const document = template();
    const style = ensureMultiLeaderStyle(document, 'Survey', { arrowSize: 2.5, textHeight: 2.5, landingGap: 1, landingDistance: 3 });
    const entity = addMultiLeader(document, document.modelSpace()!, { ...geometry, arrowSize: 4 }, defaultMultiLeaderLook, style);
    expect(entity.propertyOverrideFlags & 0x200).toBe(0x200);
  });

  const check = (document: CadDocument): void => {
    const entity = only(document);
    expect(round(geometryOfMultiLeader(entity))).toEqual(round(geometry));
    expect(entity.style?.name).toBe('Survey');
    expect(layoutMultiLeader(geometryOfMultiLeader(entity)).map((p) => p.kind)).toEqual(['arrow', 'line', 'arrow', 'line', 'line', 'text']);
  };

  for (const version of versions) {
    it(`survives DWG ${version}`, () => {
      const document = made();
      document.header.version = version;
      check(readDwg(writeDwg(document).data).document);
    });
    it(`survives DXF ${version}`, () => {
      const document = made();
      document.header.version = version;
      check(readDxf(writeDxf(document).data).document);
    });
  }
});
