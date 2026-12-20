import { headerWith, headWithSeed, PcbDesign, PcbNet, recordValueOf, type Insert, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import type { RemoteSave, SaveBatch } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../points/survey-host.testing';
import { remoteOperations, takeRemote } from './remote-save';

// Two tabs of one drawing, one after the other at the editing (docs/mercator_multi_board_PRD.md F27, S12): the second takes over what the
// first one saved, and its own save doesn't take it away again.

/** A design with nets of these names. */
const designWith = (...names: string[]): PcbDesign => {
  const design = new PcbDesign();
  design.kind = 'Design';
  design.nets = names.map((name, i) => Object.assign(new PcbNet(), { id: i + 1, name }));
  design.nextId = names.length + 1;
  return design;
};

/** A tab applies operations of its own, and they wait for its next save. */
const edit = (tab: SurveyHost, operations: readonly Operation[]): void => {
  tab.view.builder.apply(operations);
  for (const operation of operations) {
    if (operation.op === 'header') tab.view.contentHead = { ...tab.view.contentHead, document: headerWith(tab.view.contentHead.document, operation) };
    else if (operation.op === 'put') tab.view.saves.placed(operation.handle, { cell: `${MODEL_SPACE}:0:0:0`, entity: true, primitives: 1, box: null });
  }
  tab.view.saves.note(operations, tab.view.seed.value);
};

/** The tab's save, as `takeSave` makes it. */
const saved = (tab: SurveyHost): SaveBatch => {
  const batch = tab.view.saves.take((seed) => headWithSeed(tab.view.contentHead as never, seed))!;
  tab.view.saves.saved(batch.version + 1);
  return batch;
};

/** Another tab's save arrives in this one. */
const receive = (tab: SurveyHost, batch: SaveBatch): void => {
  const { operations, header, seed } = remoteOperations(tab.view.contentHead, { ...batch, version: batch.version + 1 });
  if (seed !== null) tab.view.seed.raise(seed);
  tab.view.builder.apply(header === null ? operations : [...operations, header]);
  if (header !== null) tab.view.contentHead = { ...tab.view.contentHead, document: headerWith(tab.view.contentHead.document, header) };
  tab.view.saves.remote({ ...batch, version: batch.version + 1 });
};

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const setDesign = (design: PcbDesign): Operation => ({ op: 'header', set: { pcb: recordValueOf(design) }, unset: [] });
const track = (tab: SurveyHost): Operation => {
  const handle = tab.view.seed.take();
  const at = (x: number): RecordObject => ({ $t: 'XYZ', x, y: 0, z: 0 });
  return { op: 'put', handle: hex(handle), record: { $t: 'Line', owner: { $h: MODEL_SPACE }, $k: 2 ** 40 + handle, startPoint: at(0), endPoint: at(10) } };
};
const headOf = (batch: SaveBatch): RecordObject => (batch.ops.find((op) => op.op === 'head')!.value as { document: RecordObject }).document;
const netsIn = (document: RecordObject): unknown[] => ((document['header'] as RecordObject)['pcb'] as { nets: { name: string }[] }).nets.map(({ name }) => name);

describe('a tab that takes over the editing', () => {
  it('sees the nets the other tab saved, and keeps them in its own save', () => {
    const [first, second] = [surveyHost(), surveyHost()];
    edit(first, [setDesign(designWith('GND'))]);
    receive(second, saved(first));
    edit(first, [setDesign(designWith('GND', 'SDA')), track(first)]);
    receive(second, saved(first));
    expect(second.view.builder.entities([]).document.header.pcb!.nets.map(({ name }) => name)).toEqual(['GND', 'SDA']);

    // It draws a track, which takes a handle, so its save sends the whole head.
    const mine = track(second);
    edit(second, [mine]);
    const batch = saved(second);
    expect(netsIn(headOf(batch))).toEqual(['GND', 'SDA']);
    // And its handle is not one the first tab gave out.
    expect(batch.ops.filter((op) => op.op === 'upsert').map((op) => op.handle)).toEqual([mine.handle]);
    expect(first.view.builder.record(mine.handle!)).toBeUndefined();
  });

  it('loads what a save puts together, also when something that goes is between an insert and its attribute', () => {
    const tab = surveyHost();
    // The document is open, so what comes is loaded into it.
    tab.view.builder.entities([]);
    const [insert, attribute] = [0x9000, 0x9001];
    const point: RecordObject = { $t: 'XYZ', x: 1, y: 2, z: 0 };
    const block = [...tab.view.builder.currentRecords().head.records].find(([, record]) => record.$t === 'BlockRecord')![0];
    const old = track(tab);
    edit(tab, [old]);
    const cell = `${MODEL_SPACE}:0:0:0`;
    const batch: SaveBatch = {
      version: tab.view.saves.version,
      ops: [
        { op: 'upsert', handle: hex(insert), cell, value: { $t: 'Insert', $k: 2 ** 40 + insert, owner: { $h: MODEL_SPACE }, block: { $h: block }, insertPoint: point, attributes: [{ $h: hex(attribute) }] } },
        { op: 'delete', handle: old.handle!, cell },
        { op: 'upsert', handle: hex(attribute), cell, value: { $t: 'AttributeEntity', owner: { $h: hex(insert) }, insertPoint: point, value: 'R1', tagName: 'DESIGNATOR' } },
      ],
      cells: [],
      entityCount: 1,
    };
    receive(tab, batch);
    expect((tab.view.builder.entity(hex(insert)) as Insert).attributes.map(({ value }) => value)).toEqual(['R1']);
    expect(tab.view.builder.entity(old.handle!)).toBeNull();
  });

  it('says so when the save takes away what a change that waits here is on, and takes nothing of it', () => {
    const tab = surveyHost();
    edit(tab, [track(tab)]);
    const gone = (handle: string): RemoteSave => ({ version: 2, ops: [{ op: 'delete', handle, cell: null }], cells: [], entityCount: null });
    expect(takeRemote(tab.view, gone(MODEL_SPACE))).toEqual({ operations: [], collides: true });
    expect(takeRemote(tab.view, gone('9000'))).toMatchObject({ operations: [{ op: 'remove', handle: '9000' }], collides: false });
  });

  it('takes nothing from a save without a head', () => {
    const tab = surveyHost();
    expect(remoteOperations(tab.view.contentHead, { version: 2, ops: [{ op: 'delete', handle: 'A0', cell: null }], cells: [], entityCount: null })).toEqual({
      operations: [{ op: 'remove', handle: 'A0' }],
      header: null,
      seed: null,
    });
  });
});
