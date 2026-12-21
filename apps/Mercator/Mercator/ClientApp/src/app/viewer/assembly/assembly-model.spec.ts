import { CaseModel, EnclosureCase, type CadRecords } from '@mintplayer/mercator-cad';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import type { DrawingNews, NewsSource } from '../drawing-news';
import { AssemblyClient, type AssemblyStarter } from './assembly-client';
import { AssemblyModel, type AssemblyWish, type NamedDrawing } from './assembly-model';
import type { AssembledBoard, AssembledUnit, Assembly, AssemblyRequest, AssemblyResponse } from './assembly.protocol';

// What a window shows in 3D, kept up to date (docs/mercator_multi_board_PRD.md §8.4): which drawings the worker is given and when, with a worker that
// only writes down what it hears.

const facts = (models: Board3DFacts['models'] = [], items: readonly object[] = []): Board3DFacts => ({ board: { items, min: [0, 0, 0], max: [1, 1, 1], thickness: 1.6 }, models, maskColor: '', silkColor: '' }) as unknown as Board3DFacts;
const boardOf = (look: string): AssembledBoard => ({ look, designKey: look.split('/')[0], board: 1 }) as unknown as AssembledBoard;
const unitOf = (looks: readonly string[], over: Partial<AssembledUnit> = {}): AssembledUnit => ({ key: 'u', name: 'U', box: [0, 0, 1, 1], enclosure: null, boards: looks.map(boardOf), problems: [], ...over });
const assemblyOf = (units: readonly AssembledUnit[], looks: readonly (readonly [string, Board3DFacts])[] = []): Assembly => ({ units, cables: [], looks: new Map(looks) });

/** A worker that keeps what it was told, and answers when the spec says. */
function worker() {
  const heard: AssemblyRequest[] = [];
  let answer!: (message: AssemblyResponse) => void;
  let fail!: (error: string) => void;
  let started = 0;
  let stopped = 0;
  const start: AssemblyStarter = (one, broken) => {
    started++;
    [answer, fail] = [one, broken];
    return { post: (message) => void heard.push(message), stop: () => void stopped++ };
  };
  const asked = () => heard.filter((message) => message.kind === 'assemble');
  const given = () => heard.flatMap((message) => (message.kind === 'drawing' ? [`${message.drawing.key}@${message.drawing.version}`] : []));
  return {
    start,
    heard,
    asked,
    given,
    counts: () => ({ started, stopped }),
    answer: (assembly: Assembly | null, at = -1) => answer({ kind: 'assembled', seq: asked().at(at)!.seq, assembly }),
    refuse: (error: string) => answer({ kind: 'failed', seq: asked().at(-1)!.seq, error }),
    fail: (error: string) => fail(error),
  };
}

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('AssemblyClient', () => {
  it('tells the worker of a drawing once, and what it has of the looks', async () => {
    const at = worker();
    const client = new AssemblyClient(at.start);
    expect(at.counts().started).toBe(0);
    const drawing = { key: 'amp', id: 'drawings/amp', name: 'Amp', version: '1', records: {} as CadRecords };
    client.give(drawing);
    client.give({ ...drawing });
    client.give({ ...drawing, version: '2' });
    expect(at.given()).toEqual(['amp@1', 'amp@2']);

    const want = { enclosures: [], designs: ['amp'], others: ['amp'], implementations: {}, lit: {} };
    const first = client.ask(want);
    at.answer(assemblyOf([unitOf(['amp/1@2'])], [['amp/1@2', facts()]]));
    await first;
    expect(client.lookOf('amp/1@2')).toBeDefined();
    const second = client.ask(want);
    expect(at.asked().at(-1)).toMatchObject({ ask: { have: ['amp/1@2'] } });
    // The design changed: how it looked before is dropped.
    at.answer(assemblyOf([unitOf(['amp/1@3'])], [['amp/1@3', facts()]]));
    await second;
    expect([client.lookOf('amp/1@2'), client.lookOf('amp/1@3') === undefined]).toEqual([undefined, false]);
  });

  it('gives everything again to another worker when the first one breaks', async () => {
    const at = worker();
    const client = new AssemblyClient(at.start);
    const drawing = { key: 'amp', id: 'drawings/amp', name: 'Amp', version: '1', records: {} as CadRecords };
    client.give(drawing);
    const waiting = client.ask({ enclosures: [], designs: [], others: [], implementations: {}, lit: {} });
    at.fail('The file is gone.');
    await expect(waiting).rejects.toThrow('The file is gone.');
    expect(client.has('amp', '1')).toBe(false);
    client.give(drawing);
    expect(at.counts()).toEqual({ started: 2, stopped: 1 });
  });
});

describe('AssemblyModel', () => {
  let at: ReturnType<typeof worker>;
  let channels: Map<string, Subject<LiveChannelEvent<DrawingNews>>>;
  let versions: Record<string, number>;
  let readings: string[];
  let downloads: string[];
  let model: AssemblyModel;
  const named = (key: string): NamedDrawing => ({ key, id: `drawings/${key}`, name: key });
  const wish = (over: Partial<AssemblyWish> = {}): AssemblyWish => ({ enclosures: [named('box')], designs: [named('amp')], others: [], implementations: {}, lit: {}, open: null, ...over });

  beforeEach(() => {
    at = worker();
    channels = new Map();
    versions = { amp: 1, box: 1 };
    readings = [];
    downloads = [];
    const live = {
      watchChannel: (_kind: string, key: string) => {
        const news = new Subject<LiveChannelEvent<DrawingNews>>();
        channels.set(key, news);
        return news;
      },
    } as unknown as NewsSource;
    model = new AssemblyModel(
      {
        live,
        recordsOf: async (key) => (readings.push(key), { records: {} as CadRecords, version: `${versions[key]}` }),
        download: async (drawing, file) => (downloads.push(`${drawing}/${file}`), new Blob(['no model'])),
      },
      new AssemblyClient(at.start),
    );
  });
  afterEach(() => {
    model.stop();
    vi.useRealTimers();
  });

  it('reads the drawings, and after a save only the one that was saved', async () => {
    const first = model.show(wish());
    await settled();
    expect([readings, model.busy()]).toEqual([['amp', 'box'], true]);
    at.answer(assemblyOf([unitOf([])]));
    await first;
    expect([model.busy(), model.failed(), model.assembly()!.units.length]).toEqual([false, null, 1]);

    vi.useFakeTimers();
    channels.get('amp')!.next({ type: 'message', message: { type: 'state', version: 1, crs: null } });
    versions['amp'] = 2;
    channels.get('amp')!.next({ type: 'message', message: { type: 'saved', version: 2, origin: 'tab', entities: true } });
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    await settled();
    expect(readings).toEqual(['amp', 'box', 'amp']);
    expect(at.given()).toEqual(['amp@1', 'box@1', 'amp@2']);
  });

  it('takes the drawing that is open from the editor, after each of its edits, and follows the others only', async () => {
    const read = vi.fn(async () => ({}) as CadRecords);
    const open = (edits: number) => ({ key: 'box', edits, read });
    const first = model.show(wish({ open: open(1) }));
    await settled();
    expect([...channels.keys()]).toEqual(['amp']);
    at.answer(assemblyOf([unitOf([])]));
    await first;
    const again = model.show(wish({ open: open(1) }));
    await settled();
    at.answer(assemblyOf([unitOf([])]));
    await again;
    expect(read).toHaveBeenCalledTimes(1);
    void model.show(wish({ open: open(2) }));
    await settled();
    expect(read).toHaveBeenCalledTimes(2);
    expect(at.given()).toEqual(['amp@1', 'box@open-1', 'box@open-2']);
    expect(readings).toEqual(['amp']);
  });

  it('says what went wrong, and shows what it had', async () => {
    const first = model.show(wish());
    await settled();
    at.answer(assemblyOf([unitOf([])]));
    await first;
    const second = model.show(wish({ lit: { amp: ['GND'] } }));
    await settled();
    at.refuse('No board.');
    await second;
    expect([model.failed(), model.busy(), model.assembly()!.units.length]).toEqual(['No board.', false, 1]);
  });

  it('reads the file of a bought case and gives it to the worker, also when it is no model', async () => {
    const file = Object.assign(new CaseModel(), { drawing: 'box', file: 'case.glb', format: 'glb' });
    const bought = (state: 'wanted' | 'failed') => unitOf([], { enclosure: { settings: new EnclosureCase(), model: { state, file, bodies: [] } } as unknown as AssembledUnit['enclosure'] });
    const shown = model.show(wish());
    await settled();
    at.answer(assemblyOf([bought('wanted')]));
    await vi.waitFor(() => expect(at.asked()).toHaveLength(2));
    expect(downloads).toEqual(['box/case.glb']);
    expect(at.heard.find((message) => message.kind === 'model')).toEqual({ kind: 'model', key: 'box/case.glb', model: null });
    at.answer(assemblyOf([bought('failed')]));
    await shown;
    expect(model.assembly()!.units[0].enclosure!.model!.state).toBe('failed');
  });

  it('shows the boards before the files of their parts are read, and names the parts whose file is none', async () => {
    const models = [{ key: 'amp/u1.glb', drawing: 'amp', file: 'u1.glb', format: 'glb' }] as unknown as Board3DFacts['models'];
    const items = [{ kind: 'model', key: 'amp/u1.glb', designator: 'U10' }, { kind: 'model', key: 'amp/u1.glb', designator: 'U2' }];
    const shown = model.show(wish());
    await settled();
    at.answer(assemblyOf([unitOf(['amp/1@1'])], [['amp/1@1', facts(models, items)]]));
    await shown;
    expect(model.assembly()).toBeDefined();
    await vi.waitFor(() => expect(model.modelsRead()).toBe(1));
    expect(model.missing()).toEqual(['U2', 'U10']);
  });

  it('is whole once the parts are read too, for the last thing that was asked, and not when that failed', async () => {
    const models = [{ key: 'amp/u1.glb', drawing: 'amp', file: 'u1.glb', format: 'glb' }] as unknown as Board3DFacts['models'];
    void model.show(wish());
    await settled();
    // Asked again before the first answer came: that is waited for as well.
    void model.show(wish({ implementations: { amp: 2 } }));
    const whole = model.whole().then(() => model.modelsRead());
    at.answer(assemblyOf([unitOf(['amp/1@1'])], [['amp/1@1', facts()]]));
    await vi.waitFor(() => expect(at.asked()).toHaveLength(2));
    at.answer(assemblyOf([unitOf(['amp/2@1'])], [['amp/2@1', facts(models)]]));
    expect(await whole).toBe(1);

    void model.show(wish({ implementations: { amp: 3 } }));
    const refused = expect(model.whole()).rejects.toThrow('No board.');
    await vi.waitFor(() => expect(at.asked()).toHaveLength(3));
    at.refuse('No board.');
    await refused;
  });

  it('asks nothing more once it is stopped', async () => {
    const shown = model.show(wish());
    await settled();
    model.stop();
    await shown;
    expect(model.assembly()).toBeUndefined();
    const asked = at.asked().length;
    await model.show(wish());
    expect(at.asked()).toHaveLength(asked);
  });
});
