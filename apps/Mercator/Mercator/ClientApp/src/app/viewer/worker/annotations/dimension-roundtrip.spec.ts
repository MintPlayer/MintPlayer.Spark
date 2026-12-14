import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { overridesFromCad } from '@mintplayer/mercator-annotate';
import {
  ACadVersion,
  CadDocument,
  Dimension,
  DimensionAligned,
  dimensionAssociationOf,
  dimensionOverridesOf,
  eraseCommand,
  fromRecords,
  Line,
  readDwg,
  readDxf,
  writeDwg,
  writeDxf,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { surveyHostOver, type SurveyHost } from '../../points/survey-host.testing';
import { contextOf } from './apply-annotate';
import { applyDimension, followedBy, releaseShapes, type DimensionContext } from './apply-dimensions';
import { draft, drawLine, ends, reactorsOf, request } from './dimension-test-kit';
import { scanDimensions } from './dimension-scan';

// A drawing made through the worker's own code on the CAD library's new-drawing template (so every table the writers need is there),
// written to DXF and DWG and read back (annotation PRD D6, M10); and what the loose ends of the links do (no reactor is left behind).
// Invented drawings only.

const TEMPLATE = join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..', '..', 'libs', 'mercator', 'cad', 'templates', 'new-drawing.dxf');
const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(TEMPLATE))).document;

interface Made {
  readonly host: SurveyHost;
  readonly model: string;
  readonly line: string;
  readonly context: DimensionContext;
}

/** A line, a style of its own, and an aligned dimension of that style with an override and a link to both ends of the line. */
async function made(): Promise<Made> {
  const { host, model } = surveyHostOver(template());
  const context: DimensionContext = { ...contextOf(host, fakeContext(), null), scale: 500 };
  await applyDimension(host, request('Styles', [], model), { op: 'styles', ops: [{ op: 'create', name: 'Walls', from: 'Standard', changes: { dimtxt: 0.4 } }] }, context);
  const line = await drawLine(host, 10, model);
  await applyDimension(host, request('Dimension', [], model), { op: 'create', items: [{ draft: draft(10), style: 'Walls', association: ends(line) }] }, context);
  const [found] = await scanDimensions(host);
  await applyDimension(host, request('Override', [found.handle], model), { op: 'change', change: { kind: 'overrides', overrides: { dimtxt: 0.77 } } }, context);
  return { host, model, line, context };
}

const documentOf = (host: SurveyHost): CadDocument => {
  const { head, blocks } = host.view.builder.currentRecords();
  return fromRecords({ ...head, records: new Map([...head.records, ...blocks]) });
};

const facts = (document: CadDocument) => {
  const model = document.modelSpace()!;
  const dimension = model.entities.find((entity) => entity instanceof DimensionAligned) as DimensionAligned;
  const line = model.entities.find((entity) => entity instanceof Line) as Line;
  const assoc = dimensionAssociationOf(dimension);
  return {
    dimension,
    line,
    assoc,
    style: dimension.style?.name,
    shapes: dimension.block?.entities.map((entity) => entity.constructor.name).join(',') ?? '',
    override: overridesFromCad(dimensionOverridesOf(dimension as Dimension, document)).dimtxt,
    segments: [assoc?.firstPointRef?.osnapType, assoc?.secondPointRef?.osnapType],
  };
};

describe('through DXF and DWG, from the template', () => {
  it('keeps the dimension, its block, style, override and link, and the shape\'s reactor, in DWG R2000 and R2018 and in DXF', async () => {
    const { host } = await made();
    const original = facts(documentOf(host));
    expect(original.assoc?.associativityFlags()).toBe(3);
    expect(original.style).toBe('Walls');
    expect(original.shapes.split(',').length).toBeGreaterThan(2);
    expect(original.override).toBeCloseTo(0.77);
    for (const version of [ACadVersion.AC1015, ACadVersion.AC1032]) {
      const document = documentOf(host);
      document.header.version = version;
      const readBack = readDwg(writeDwg(document).data).document;
      console.log('DBG', version, document.dimensionStyles.entries().map((s) => s.name + ':' + s.handle), readBack.dimensionStyles.entries().map((s) => s.name + ':' + s.handle), (document.modelSpace()!.entities.find((e) => e instanceof DimensionAligned) as DimensionAligned).style?.handle);
      const dump = [...host.view.builder.currentRecords().head.records].filter(([, r]) => r.$t === 'DimensionStyle').map(([h, r]) => h + ' ' + JSON.stringify(r));
      console.log('REC', dump.join('\n'));
      const back = facts(readBack);
      expect(back.assoc?.associativityFlags()).toBe(3);
      expect(back.assoc?.firstPointRef?.main.geometry).toBe(back.line);
      expect(back.assoc?.secondPointRef?.main.geometry).toBe(back.line);
      expect(back.segments).toEqual(original.segments);
      expect(back.assoc?.firstPointRef?.point.x).toBeCloseTo(original.assoc!.firstPointRef!.point.x);
      expect(back.assoc?.secondPointRef?.point.x).toBeCloseTo(original.assoc!.secondPointRef!.point.x);
      expect(back.line.reactors?.includes(back.assoc!)).toBe(true);
      expect(back.style).toBe('Walls');
      expect(back.shapes).toBe(original.shapes);
      expect(back.override).toBeCloseTo(0.77);
    }
    const document = documentOf(host);
    document.header.version = ACadVersion.AC1032;
    const dxf = facts(readDxf(writeDxf(document).data).document);
    expect(dxf.assoc?.firstPointRef?.main.geometry).toBe(dxf.line);
    expect(dxf.line.reactors?.includes(dxf.assoc!)).toBe(true);
    expect(dxf.shapes).toBe(original.shapes);
  });
});

describe('no reactor is left behind', () => {
  const recordOf = (host: SurveyHost, handle: string): RecordObject => host.view.builder.record(handle)!;

  it('dissociating a shape that the same command moves: the shape moves and has no reactor, and one undo gives both back', async () => {
    const { host, model, line, context } = await made();
    const [, record] = (await host.readShapes([{ handle: line, cell: null }], true))[0].records[0];
    const end = record['endPoint'] as { x: number };
    const moved: RecordObject = { ...record, endPoint: { ...(record['endPoint'] as RecordObject), x: end.x + 5 } };
    const main = { name: 'Move', operations: [{ op: 'put' as const, handle: line, record: moved }], inverses: [{ op: 'put' as const, handle: line, record }] };
    const { command } = await followedBy(host, request('Move', [line], model), new Set([line]), context, new Map(), undefined, new Set(), new Set(), main);
    await host.applyEdit([...main.operations, ...command.operations], [model], 0);
    expect((recordOf(host, line)['endPoint'] as { x: number }).x).toBeCloseTo(end.x + 5);
    expect(reactorsOf(host, line)).toEqual([]);
    expect((await scanDimensions(host))[0].association).toBeNull();
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(reactorsOf(host, line)).toHaveLength(1);
    expect((recordOf(host, line)['endPoint'] as { x: number }).x).toBeCloseTo(end.x);
    expect((await scanDimensions(host))[0].association?.refs.filter((ref) => ref !== null)).toHaveLength(2);
  });

  it('erasing the dimension and its shape in one command: nothing is left, and one undo gives both back with their link', async () => {
    const { host, model, line } = await made();
    const [found] = await scanDimensions(host);
    const shape = (await host.readShapes([{ handle: line, cell: null }], true))[0];
    const erase = eraseCommand('Erase', [found.copy.records, shape.records]);
    const freed = await releaseShapes(host, request('Erase', [], model), erase);
    // The shape goes with its record: no edit of it is made.
    expect(freed.operations.filter((operation) => operation.op === 'put' && operation.handle === line)).toHaveLength(0);
    await host.applyEdit([...erase.operations, ...freed.operations], [model], 0);
    expect(host.view.builder.record(line)).toBeUndefined();
    expect(await scanDimensions(host)).toHaveLength(0);
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(reactorsOf(host, line)).toHaveLength(1);
    expect((await scanDimensions(host))[0].association?.refs.filter((ref) => ref !== null)).toHaveLength(2);
  });

  it('erasing the dimension alone: the shape\'s reactor goes, and one undo brings it back', async () => {
    const { host, model, line } = await made();
    const [found] = await scanDimensions(host);
    const erase = eraseCommand('Erase', [found.copy.records]);
    const freed = await releaseShapes(host, request('Erase', [], model), erase);
    await host.applyEdit([...erase.operations, ...freed.operations], [model], 0);
    expect(reactorsOf(host, line)).toEqual([]);
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(reactorsOf(host, line)).toHaveLength(1);
  });
});
