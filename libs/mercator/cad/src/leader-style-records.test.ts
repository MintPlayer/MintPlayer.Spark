import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HandleSeed,
  MultiLeader,
  MultiLeaderStyle,
  PartialDocument,
  addEntitiesCommand,
  applyOperations,
  defaultMultiLeaderLook,
  geometryOfMultiLeader,
  leaderStyleAddCommand,
  leaderStyleReplaceCommand,
  newMultiLeaderStyle,
  readDxf,
  toRecords,
  writeMultiLeader,
  type MultiLeaderGeometry,
  type RecordObject,
} from './index';

// A multileader style and a leader as the drawing's records see them: new, changed, and the dictionary a drawing lacks.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const hex = (n: number): string => n.toString(16).toUpperCase();

const geometry: MultiLeaderGeometry = {
  z: 0,
  scale: 1,
  arrow: '',
  arrowSize: 2.5,
  landingOn: true,
  gap: 1,
  path: 'straight',
  roots: [{ lines: [{ points: [[0, 0]] }], connection: [10, 5], direction: [1, 0], landing: 3 }],
  text: { value: 'Pole', at: [14, 6.6], direction: [1, 0], height: 2.5, boxWidth: 0, boxHeight: 3.3, attachment: 1, styleName: 'Standard', frame: false, lineSpacing: 1, mask: false },
  block: null,
};

describe('multileader styles as records', () => {
  it('adds a style to the dictionary, and a leader that uses it, and undoes both', () => {
    const document = template();
    const partial = PartialDocument.open(toRecords(document));
    const seed = new HandleSeed(partial.document.header.handleSeed);
    const root = hex(partial.document.rootDictionary!.handle);
    const records = toRecords(partial.document);
    const rootRecord = [...records.records ?? []].find(([handle]) => handle === root);
    expect(rootRecord).toBeDefined();
    const dictionary = partial.document.rootDictionary!.get('ACAD_MLEADERSTYLE')!;
    const dictionaryRecord = [...(records.records ?? [])].find(([handle]) => handle === hex(dictionary.handle));
    const style = newMultiLeaderStyle('Plan', { arrowSize: 2.5, textHeight: 2.5, landingGap: 1, landingDistance: 3, textStyle: partial.document.textStyles.get('Standard') });
    seed.take();
    const styleHandle = seed.take();
    const command = leaderStyleAddCommand('style', rootRecord as [string, RecordObject], dictionaryRecord as [string, RecordObject], 0, styleHandle, style);
    applyOperations(partial, command.operations);
    const stored = partial.object(hex(styleHandle)) as MultiLeaderStyle;
    expect(stored).toBeInstanceOf(MultiLeaderStyle);
    expect(stored.name).toBe('Plan');
    expect(stored.textStyle?.name).toBe('Standard');
    expect(stored.landingDistance).toBe(3);

    const entity = new MultiLeader();
    writeMultiLeader(entity, geometry, defaultMultiLeaderLook, { style: stored, textStyle: partial.document.textStyles.get('Standard'), arrow: null, block: null });
    const added = addEntitiesCommand('leader', [entity], partial.document.modelSpace()!, null, seed);
    applyOperations(partial, added.operations);
    const read = partial.document.modelSpace()!.entities.find((e) => e instanceof MultiLeader) as MultiLeader;
    expect(read.style?.name).toBe('Plan');
    expect(geometryOfMultiLeader(read).text?.value).toBe('Pole');
    expect(geometryOfMultiLeader(read).roots[0].lines[0].points).toEqual([[0, 0]]);

    applyOperations(partial, added.inverses);
    applyOperations(partial, command.inverses);
    expect(partial.object(hex(styleHandle))).toBeUndefined();
  });

  it('changes a style and keeps its handle', () => {
    const partial = PartialDocument.open(toRecords(template()));
    const existing = partial.document.mLeaderStyles()[0];
    const records = [...(toRecords(partial.document).records ?? [])];
    const record = records.find(([handle]) => handle === hex(existing.handle)) as [string, RecordObject];
    existing.landingDistance = 7;
    const command = leaderStyleReplaceCommand('style', record, existing);
    applyOperations(partial, command.operations);
    expect((partial.object(hex(existing.handle)) as MultiLeaderStyle).landingDistance).toBe(7);
    applyOperations(partial, command.inverses);
    expect((partial.object(hex(existing.handle)) as MultiLeaderStyle).landingDistance).toBe(8);
  });
});
