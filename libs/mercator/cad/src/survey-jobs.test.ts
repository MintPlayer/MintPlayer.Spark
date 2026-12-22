import { describe, expect, it } from 'vitest';
import { CadDictionary, CadDocument, surveyJobsCommand, surveyJobsOf, toRecords, withSurveyJob, type Command, type KeptSurveyJob, type RecordObject } from './index';

// The corrections of a drawing's jobs as a record of the head (docs/mercator_field_scans_PRD.md D34): an XRecord MERCATOR_JOBS in the root dictionary,
// which a switch changes in the same command as the points.

interface Height {
  readonly kind: 'instrumentHeight';
  readonly station: number;
  readonly height: number;
}

const isHeight = (value: unknown): value is Height => value !== null && typeof value === 'object' && (value as { kind?: unknown }).kind === 'instrumentHeight';

function drawing(): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  document.header.handleSeed = 0x100;
  return document;
}

const recordsOf = (document: CadDocument): Map<string, RecordObject> => toRecords(document).records;

function after(records: Map<string, RecordObject>, command: Command, inverses = false): Map<string, RecordObject> {
  const map = new Map(records);
  for (const operation of inverses ? command.inverses : command.operations) {
    if (operation.op === 'put') map.set(operation.handle, operation.record);
    else if (operation.op === 'remove') map.delete(operation.handle);
  }
  return map;
}

const job = (on: boolean, source = 'a'.repeat(32)): KeptSurveyJob<Height> => ({
  source,
  corrections: [{ correction: { kind: 'instrumentHeight', station: 34, height: 1.56 }, on }],
  stations: on ? [{ record: 34, x: 150000.125, y: 170000.5, dx: 0, dy: 0, dz: 0.06, turn: 0 }] : [],
});

describe('the corrections of a drawing’s jobs in the head (field scans PRD D34)', () => {
  it('keeps them, reads them back to the bit, and the inverses take the record away again', () => {
    const records = recordsOf(drawing());
    expect(surveyJobsOf(records, '50', isHeight)).toEqual([]);
    const command = surveyJobsCommand('switch', records, ['50', records.get('50')!], () => 0x60, [job(true)])!;
    const changed = after(records, command);
    expect(changed.get('60')).toMatchObject({ $t: 'XRecord', name: 'MERCATOR_JOBS', owner: { $h: '50' } });
    expect(surveyJobsOf(changed, '50', isHeight)).toEqual([job(true)]);
    const undone = after(changed, command, true);
    expect(undone.has('60')).toBe(false);
    expect(undone.get('50')).toEqual(records.get('50'));
  });

  it('changes only the record it has, and nothing when it holds these already', () => {
    const records = recordsOf(drawing());
    const kept = after(records, surveyJobsCommand('switch', records, ['50', records.get('50')!], () => 0x60, [job(true)])!);
    const off = surveyJobsCommand('switch', kept, ['50', kept.get('50')!], () => 0x61, [job(false)])!;
    expect(off.operations.map(({ handle }) => handle)).toEqual(['60']);
    expect(surveyJobsOf(after(kept, off), '50', isHeight)).toEqual([job(false)]);
    expect(surveyJobsCommand('switch', kept, ['50', kept.get('50')!], () => 0x61, [job(true)])).toBeNull();
    expect(surveyJobsCommand('switch', records, ['50', records.get('50')!], () => 0x61, [])).toBeNull();
  });

  it('leaves out what can’t be read with: a job that isn’t one, and a correction the reader doesn’t take', () => {
    const records = recordsOf(drawing());
    const strange = { source: 'b'.repeat(32), corrections: [{ correction: { kind: 'scale', factor: 1 }, on: true }, ...job(true).corrections], stations: [] };
    const command = surveyJobsCommand('switch', records, ['50', records.get('50')!], () => 0x60, [strange, { source: 7 } as unknown as KeptSurveyJob])!;
    expect(surveyJobsOf(after(records, command), '50', isHeight)).toEqual([{ ...strange, corrections: job(true).corrections }]);
  });

  it('keeps what a proposed correction was computed with, and of it only what can be read with (D36)', () => {
    const records = recordsOf(drawing());
    const height = { kind: 'instrumentHeight', station: 35, height: 1.6 } as const;
    const proposed = { source: 'a'.repeat(32), corrections: [{ correction: { kind: 'instrumentHeight', station: 34, height: 1.56 }, on: true, basis: [height, { kind: 'scale', factor: 1 }] }], stations: [] };
    const command = surveyJobsCommand('switch', records, ['50', records.get('50')!], () => 0x60, [proposed, { source: 'c'.repeat(32), corrections: [{ correction: height, on: true, basis: 'all' }], stations: [] } as unknown as KeptSurveyJob])!;
    expect(surveyJobsOf(after(records, command), '50', isHeight)).toEqual([{ ...proposed, corrections: [{ ...proposed.corrections[0], basis: [height] }] }]);
  });

  it('puts a job in its place by its source, after the others when it is new, and lets one without corrections go', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(32));
    const kept = [job(true, a), job(true, b)];
    expect(withSurveyJob(kept, job(false, a)).map(({ source, corrections }) => [source, corrections[0].on])).toEqual([
      [a, false],
      [b, true],
    ]);
    expect(withSurveyJob(kept, job(true, c)).map(({ source }) => source)).toEqual([a, b, c]);
    expect(withSurveyJob(kept, { source: a, corrections: [], stations: [] }).map(({ source }) => source)).toEqual([b]);
  });
});
