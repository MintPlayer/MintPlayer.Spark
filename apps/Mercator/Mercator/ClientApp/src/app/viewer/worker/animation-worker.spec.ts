import { beforeEach, describe, expect, it } from 'vitest';
import {
  AnimationProperty,
  Color,
  EntityAnimation,
  Layer,
  LayerAnimation,
  Line,
  PartEncoder,
  XYZ,
  animationKey,
  animationTrack,
  replaceCommand,
  transformEntity,
  translation,
  type Command,
  type Entity,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import type { Tile } from '@mintplayer/mercator-render';
import type { PackedSnaps } from '@mintplayer/mercator-snap';
import {
  handleAnimation,
  heldClips,
  keyedCommand,
  keyedEditOf,
  noteAnimation,
  openAnimation,
  posedShapes,
  refreshAnimation,
  type AnimationHost,
  type HeldShape,
} from './animation-worker';
import type { AnimationRequest } from '../animation/animation.protocol';

// M7, D17 and S9: the worker's side of the animation, with a host that holds a few lines: the clips as commands, which shapes the frame
// draws and which rest poses it hides, the rows, and the Animate mode's command.

const A = AnimationProperty;

const move = (clip: number, to: number): ReturnType<typeof animationTrack> => animationTrack(clip, A.Move, [animationKey(0, [0, 0, 0]), animationKey(1, [to, 0, 0])]);

const line = (handle: string, tracks: ReturnType<typeof animationTrack>[] = [], layer: Layer | null = null): Line => {
  const made = new Line();
  made.startPoint = new XYZ(0, 0, 0);
  made.endPoint = new XYZ(10, 0, 0);
  made.handle = parseInt(handle, 16);
  made.layer = layer;
  if (tracks.length > 0) {
    made.animation = new EntityAnimation();
    made.animation.tracks = tracks;
  }
  return made;
};

const records = (handle: string): [string, RecordObject][] => [[handle, { $t: 'Line', $k: 1 }]];

interface Fake {
  readonly host: AnimationHost;
  readonly posted: { type: string; [key: string]: unknown }[];
  readonly hidden: { next: string[]; changed: string[] }[];
  readonly ran: Command[];
  readonly drawn: string[][];
}

function fake(shapes: Entity[], layers: Layer[] = []): Fake {
  const held: HeldShape[] = shapes.map((entity) => {
    const handle = (entity.handle as number).toString(16).toUpperCase();
    return { handle, cell: 0, records: records(handle), entity };
  });
  const posted: Fake['posted'] = [];
  const hidden: Fake['hidden'] = [];
  const ran: Command[] = [];
  const drawn: string[][] = [];
  const host: AnimationHost = {
    owner: '1F',
    scan: async (accept) => held.filter((shape) => accept(shape.entity)),
    take: async (wanted) => held.filter((shape) => wanted.some((w) => w.handle === shape.handle)).map(({ entity, records: own }) => ({ entity, records: own })),
    // A copy of the shape the records name, as the builder's `detached` gives one.
    detached: (own) => {
      const source = held.find((shape) => shape.handle === own[0][0])!.entity;
      const copy = line(own[0][0], (source.animation?.tracks ?? []).map((track) => animationTrack(track.clip, track.property, track.keys.map((k) => animationKey(k.time, k.values, k.easing)), [track.baseX, track.baseY, track.baseZ], track.vertex)), source.layer);
      return copy;
    },
    layers: () => layers.map((layer) => ({ layer, handle: 'L' + layer.name, record: { $t: 'Layer', name: layer.name } })),
    loaded: () => undefined,
    tiles: (entities) => {
      drawn.push(entities.map((entity) => entity.handle.toString(16).toUpperCase()));
      return entities.map(() => ({}) as Tile);
    },
    snaps: () => ({}) as PackedSnaps,
    hide: async (next, changed) => void hidden.push({ next: [...next].sort(), changed: [...changed].sort() }),
    run: async (command) => void ran.push(command),
    post: (response) => void posted.push(response as unknown as Fake["posted"][number]),
  };
  return { host, posted, hidden, ran, drawn };
}

const request = (op: AnimationRequest['op'], seq = 1): AnimationRequest => ({ type: 'animation', seq, name: 'Animation', op });
const header = (clips: object[]): { document: RecordObject } => ({ document: { header: { $t: 'CadHeader', animationClips: clips } } as unknown as RecordObject });
const spin = { $t: 'AnimationClip', id: 1, name: 'spin', duration: 2, loops: true };

describe('the clips', () => {
  let f: Fake;
  beforeEach(() => {
    f = fake([]);
    openAnimation(header([spin]), f.host);
  });

  it('are read from the header and posted when a drawing opens', () => {
    expect(f.posted[0]).toMatchObject({ type: 'animState', clip: null, clips: [{ id: 1, name: 'spin', duration: 2, loops: true }] });
  });

  it('a new clip is one command of the header, and its id comes back', async () => {
    await handleAnimation(request({ kind: 'clip', change: { kind: 'new', name: 'blink' } }, 7), f.host);
    expect(f.ran).toHaveLength(1);
    const operation = f.ran[0].operations[0];
    expect(operation).toMatchObject({ op: 'header', set: { animationClips: [expect.objectContaining({ id: 1 }), { $t: 'AnimationClip', id: 2, name: 'blink', duration: 1, loops: true }] } });
    expect(f.posted.at(-1)).toEqual({ type: 'animAck', seq: 7, refused: null, clip: 2 });
  });

  it('a refused name runs nothing and says why', async () => {
    await handleAnimation(request({ kind: 'clip', change: { kind: 'rename', id: 1, name: '  ' } }, 3), f.host);
    expect(f.ran).toHaveLength(0);
    expect(f.posted.at(-1)).toMatchObject({ type: 'animAck', seq: 3, refused: 'empty' });
  });

  it('follows the header through an undo: the clips it left are the clips there are', () => {
    noteAnimation([{ op: 'header', set: { animationClips: [] }, unset: [] }], f.host);
    expect(f.posted.at(-1)).toMatchObject({ type: 'animState', clips: [] });
  });

  it('a deleted clip takes its tracks from every shape in the same command', async () => {
    const shape = line('2F', [move(1, 5), move(2, 7)]);
    const g = fake([shape]);
    openAnimation(header([spin, { ...spin, id: 2, name: 'b' }]), g.host);
    await handleAnimation(request({ kind: 'clip', change: { kind: 'delete', id: 1 } }), g.host);
    const [command] = g.ran;
    expect(command.operations[0]).toMatchObject({ op: 'header' });
    const put = command.operations.find((operation) => operation.op === 'put') as unknown as { record: { animation: { tracks: { clip: number }[] } } };
    expect(put.record.animation.tracks.map((track) => track.clip)).toEqual([2]);
    // One undo: the inverses put the shape's tracks back and the header's clips.
    expect(command.inverses.some((operation) => operation.op === 'header')).toBe(true);
  });
});

describe('the open clip', () => {
  it('hides the rest poses of the animated shapes only, and draws only them', async () => {
    const still = line('10');
    const spinning = line('2F', [move(1, 5)]);
    const other = line('30', [move(2, 5)]);
    const f = fake([still, spinning, other]);
    openAnimation(header([spin, { ...spin, id: 2, name: 'b' }]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    // Clip 2's shape is not framed in clip 1: it stays in the cells.
    expect(f.hidden).toEqual([{ next: ['2F'], changed: ['2F'] }]);
    expect(f.drawn.at(-1)).toEqual(['2F']);
    expect(f.posted.find((p) => p.type === 'animState' && p['clip'] === 1)?.['rows']).toMatchObject([{ id: '2F', kind: 'shape', tracks: [{ property: A.Move }] }]);
  });

  it('a layer whose opacity the clip animates frames every shape on it, and a fade to nothing leaves them out', async () => {
    const layer = new Layer('fade');
    layer.animation = new LayerAnimation();
    layer.animation.tracks = [animationTrack(1, A.Opacity, [animationKey(0, [1]), animationKey(1, [0])])];
    const f = fake([line('10', [], layer), line('11', [], layer), line('12')], [layer]);
    openAnimation(header([spin]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    expect(f.hidden[0].next).toEqual(['10', '11']);
    expect(f.drawn.at(-1)).toEqual(['10', '11']);
    // At the end of the clip the layer is gone: nothing is drawn, and the frame still comes.
    await handleAnimation(request({ kind: 'frame', time: 1 }), f.host);
    expect(f.drawn.at(-1)).toEqual([]);
    expect(f.posted.at(-1)).toMatchObject({ type: 'animFrame', time: 1 });
    // The layer is a row of its own.
    expect((f.posted.find((p) => p.type === 'animState' && p['clip'] === 1)?.['rows'] as { id: string }[]).map((row) => row.id)).toEqual(['layer:fade']);
  });

  it('closing it lets the rest poses go: the cells that held them are drawn again', async () => {
    const f = fake([line('2F', [move(1, 5)])]);
    openAnimation(header([spin]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    await handleAnimation(request({ kind: 'open', clip: null }), f.host);
    expect(f.hidden.at(-1)).toEqual({ next: [], changed: ['2F'] });
    expect(f.posted.at(-1)).toMatchObject({ type: 'animAck', refused: null });
  });

  it('draws each shape from its rest pose at the time: moved by the track, not by the frame before', async () => {
    const f = fake([line('2F', [move(1, 8)])]);
    const poses: number[] = [];
    f.host.tiles = (entities) => {
      for (const entity of entities) poses.push((entity as Line).endPoint.x);
      return [];
    };
    openAnimation(header([spin]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    for (const time of [1, 0.5, 1, 0]) await handleAnimation(request({ kind: 'frame', time }), f.host);
    // Clip is 2 s: at 1 the track is at its last key (8), at 0.5 half way, at 0 the rest pose. The start of the line moved by the same.
    expect(poses.slice(-4)).toEqual([18, 14, 18, 10]);
  });

  it('after an edit it reads the shapes again, hides the new ones and posts the rows', async () => {
    const shapes: Entity[] = [line('2F', [move(1, 5)])];
    const f = fake(shapes);
    openAnimation(header([spin]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    // A second shape gets a track (a command): the page's edit.
    const added = line('30', [move(1, 3)]);
    const g = fake([...shapes, added]);
    // Same store, another host: what it reads is the drawing after the command.
    noteAnimation([{ op: 'put', handle: '30', record: { $t: 'Line' } }], g.host);
    await refreshAnimation(g.host);
    expect(g.hidden.at(-1)).toEqual({ next: ['2F', '30'], changed: ['30'] });
    expect(g.posted.some((p) => p.type === 'animState')).toBe(true);
  });
});

describe('keys', () => {
  it('a retime is one command that moves the key and leaves the others', async () => {
    const f = fake([line('2F', [move(1, 5)])]);
    openAnimation(header([spin]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    await handleAnimation(request({ kind: 'keys', change: { kind: 'retime', keys: [{ row: '2F', track: 0, key: 1 }], delta: 0.5 } }), f.host);
    const put = f.ran[0].operations.find((operation) => operation.op === 'put') as unknown as { record: { animation: { tracks: { keys: { time: number }[] }[] } } };
    expect(put.record.animation.tracks[0].keys.map((key) => key.time ?? 0)).toEqual([0, 1.5]);
  });

  it('deleting the last keys of a shape takes its animation away', async () => {
    const f = fake([line('2F', [move(1, 5)])]);
    openAnimation(header([spin]), f.host);
    await handleAnimation(request({ kind: 'open', clip: 1 }), f.host);
    await handleAnimation(request({ kind: 'keys', change: { kind: 'delete', keys: [{ row: '2F', track: 0, key: 0 }, { row: '2F', track: 0, key: 1 }] } }), f.host);
    const put = f.ran[0].operations.find((operation) => operation.op === 'put') as unknown as { record: Record<string, unknown> };
    expect(put.record['animation']).toBeUndefined();
  });
});

describe('the Animate mode', () => {
  it('keys only the edits that can be keys: a move, a turn, a scale, a grip and a colour or a transparency', () => {
    expect(keyedEditOf({ kind: 'transform', matrix: [1, 0, 0, 1, 5, 0], copy: false })).toEqual({ kind: 'matrix', matrix: [1, 0, 0, 1, 5, 0] });
    expect(keyedEditOf({ kind: 'transform', matrix: [1, 0, 0, 1, 5, 0], copy: true })).toBeNull();
    expect(keyedEditOf({ kind: 'transform', matrix: [1, 0, 0, 1, 5, 0], copy: false, affine: true })).toBeNull();
    expect(keyedEditOf({ kind: 'grip', grips: [], copy: false })).toEqual({ kind: 'diff' });
    expect(keyedEditOf({ kind: 'grip', grips: [], copy: true })).toBeNull();
    expect(keyedEditOf({ kind: 'properties', changes: [{ key: 'color', value: 3 }, { key: 'transparency', value: 20 }] })).toEqual({ kind: 'diff' });
    // A layer or a linetype is not a key: it changes the drawing as it does with the mode off.
    expect(keyedEditOf({ kind: 'properties', changes: [{ key: 'layer', value: 'x' }] })).toBeNull();
    expect(keyedEditOf({ kind: 'erase' })).toBeNull();
  });

  it('poses the shapes of an edit first, and turns what the edit made into keys on the shape as drawn', async () => {
    const rest = line('2F', [move(1, 8)]);
    const f = fake([rest]);
    openAnimation(header([spin]), f.host);
    const found = [{ entity: rest as Entity, records: records('2F') }];
    const encoder = new PartEncoder();
    const host = { detached: f.host.detached, encode: (entity: Entity, place: number) => encoder.entity(entity, place) };
    const rests = posedShapes(found, { clip: 1, time: 0.5 }, { clips: heldClips() }, host);
    // What the view shows at 0.5: the line moved by 4.
    expect((found[0].entity as Line).endPoint.x).toBeCloseTo(14, 9);
    expect(found[0].entity.animation).toBeNull();
    expect(rests[0].rest.entity).toBe(rest);

    // The edit: the user moves it by (0, 3). The existing command machinery works on the posed copy and replaces its records.
    const edited = host.detached(found[0].records) as Line;
    transformEntity(edited, translation(0, 3));
    const command = replaceCommand('Move', [{ records: found[0].records, entity: edited }]);
    const afterRecord = (command.operations[0] as { record: RecordObject }).record;
    const said: string[] = [];
    const keyed = keyedCommand('Move', command, rests, { kind: 'matrix', matrix: translation(0, 3) }, { clip: 1, time: 0.5 }, said, {
      detached: (own) => (own[0][1] === afterRecord ? edited : host.detached(own)),
    });
    expect(said).toEqual([]);
    const put = keyed!.operations[0] as unknown as { record: { animation: { tracks: { keys: { time: number; values: number[] }[] }[] }; endPoint?: unknown } };
    const key = put.record.animation.tracks[0].keys.find((k) => Math.abs(k.time - 0.5) < 1e-9)!;
    // The key holds what the track gave (4) plus the edit's (0, 3); the shape itself is as drawn.
    expect(key.values[0]).toBeCloseTo(4, 9);
    expect(key.values[1]).toBeCloseTo(3, 9);
    expect(rest.endPoint.x).toBe(10);
  });

  it('says why an edit could not be a key, and makes no command', () => {
    const rest = line('2F');
    const f = fake([rest]);
    openAnimation(header([spin]), f.host);
    const found = [{ entity: rest as Entity, records: records('2F') }];
    const encoder = new PartEncoder();
    const host = { detached: f.host.detached, encode: (entity: Entity, place: number) => encoder.entity(entity, place) };
    const rests = posedShapes(found, { clip: 1, time: 0.5 }, { clips: heldClips() }, host);
    const edited = host.detached(found[0].records) as Line;
    edited.color = Color.fromIndex(256);
    const command = replaceCommand('Colour', [{ records: found[0].records, entity: edited }]);
    const said: string[] = [];
    expect(keyedCommand('Colour', command, rests, { kind: 'diff' }, { clip: 1, time: 0.5 }, said, host)).toBeNull();
    expect(said).toEqual(['animateNothing']);
  });
});
