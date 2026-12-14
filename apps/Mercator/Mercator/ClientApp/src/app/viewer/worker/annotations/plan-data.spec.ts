import { addEntitiesCommand, LwPolyline, LwPolylineVertex, XY } from '@mintplayer/mercator-cad';
import type { BoundaryLine } from '@mintplayer/mercator-annotate';
import { checkBoundaryPlan } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { applyAnnotate, contextOf } from './apply-annotate';
import { planDataOf, planParcelsOf } from './plan-data';

// The data of the check from an invented drawing: what the drawing says is read, the rest is "look yourself", never a guess.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: [], current: [] }) as unknown as Modify;
const hex = (handle: number): string => handle.toString(16).toUpperCase();

describe('PlanData from the drawing (D12)', () => {
  it('reads the parcels with their labels and the north arrow from Mercator\'s objects, and leaves the rest to a person', async () => {
    const host = surveyHost();
    const document = host.view.builder.entities([]).document;
    const polyline = new LwPolyline();
    polyline.vertices = [[0, 0], [20, 0], [20, 15], [0, 15]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    polyline.flags |= 1;
    const owner = document.blockRecords.entries().find((record) => hex(record.handle) === MODEL_SPACE)!;
    const drawn = addEntitiesCommand('Draw', [polyline], owner, document.layers.get('0'), host.view.seed);
    host.placeNew(MODEL_SPACE, document, [polyline], drawn.operations);
    await host.applyEdit(drawn.operations, [MODEL_SPACE], 0);
    const handle = hex(polyline.handle);
    const line: BoundaryLine = { key: handle, closed: true, vertices: [[0, 0], [20, 0], [20, 15], [0, 15]].map((at, i) => ({ at: at as [number, number], name: String.fromCharCode(65 + i) })) };
    const context = { ...contextOf(host, fakeContext(), null), scale: 500 };
    await applyAnnotate(host, request('Labels'), { kind: 'label', op: { op: 'make', line, options: { scale: 500, unitsPerMetre: 1, textHeightMm: 2.5, decimals: 2, decimalSeparator: '.', side: 'outside', corners: true, lengths: true } } }, context);
    await applyAnnotate(host, request('North'), { kind: 'table', op: { op: 'north', options: { at: [0, 0, 0], sizeMm: 20, scale: 500 }, followView: null } }, context);

    const reads = [{ handle, corners: line.vertices.map((v: BoundaryLine['vertices'][number], i: number) => ({ x: v.at[0], y: v.at[1], bulge: 0, name: v.name ?? String(i) })) }];
    const data = await planDataOf(host, { parcels: reads, coordinateSystem: null, sources: null, drawingUnitMeters: 1 });
    expect(data.facts.north).toBe('present');
    expect(data.facts.scale).toBe('present');
    expect(data.facts.coordinateSystem).toBe('look');
    expect(data.parcels[0].corners.every((corner) => corner.labelled && corner.sideLabelled)).toBe(true);
    expect(data.coordinateTable).toBeNull();
    // Nothing is found missing that the drawing does not say is missing: the unknown are listed as "look yourself".
    const found = checkBoundaryPlan(data);
    expect(found.some((finding) => finding.code === 'noNorth')).toBe(false);
    expect(found.find((finding) => finding.code === 'noCoordinateSystem')?.status).toBe('look');
  });

  it('a parcel is not taken as new unless it is said so', () => {
    const [parcel] = planParcelsOf([{ handle: 'p', corners: [{ x: 0, y: 0, bulge: 0, name: '' }] }], new Set());
    expect(parcel).toMatchObject({ isNew: false, existing: true, name: null, sourceNamed: null });
    expect(parcel.corners[0]).toMatchObject({ name: null, labelled: false });
    expect(planParcelsOf([{ handle: 'p', corners: [] }], new Set(), () => true)[0].isNew).toBe(true);
  });
});
