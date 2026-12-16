import {
  animateEntity,
  animationClip,
  headerCommand,
  layerOpacityAt,
  replaceCommand,
  type AnimationClip,
  type Command,
  type Entity,
  type Layer,
  type Operation,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import type { PackedSnaps } from '@mintplayer/mercator-snap';
import type { Tile } from '@mintplayer/mercator-render';
import type { Modification } from '@mintplayer/mercator-snap';
import { changedClips, type ClipData } from '../animation/clip-edits';
import type { AnimateEdit, AnimationAckResponse, AnimationFrameResponse, AnimationRequest, AnimationStateResponse, RowKey, TimelineRow } from '../animation/animation.protocol';
import { fadedLayerNames, frameEntity, isFramed } from '../animation/frame-set';
import { KeyRefused, keyedAnimation, type KeyedEdit } from '../animation/key-making';
import { copyKeys, deleteKeys, dropClip, pasteKeys, retimeKeys, setEasing, type AnimationShape } from '../animation/key-edits';

// The worker's side of the animation (docs/mercator_image_icon_export_PRD.md D16, D17, S9, M7). It follows the header's clips and
// keeps the shapes the open clip animates, builds each change of clips and keys as one undoable command, makes the editor's frame, and
// turns an edit made in the Animate mode into a key. Kept apart from `view.worker.ts`, which calls it from a few places.

/** A shape the worker holds for the open clip: its records as they stand, and where its snaps come from. */
export interface HeldShape {
  readonly handle: string;
  readonly cell: number | null;
  readonly records: [string, RecordObject][];
  readonly entity: Entity;
}

/** What the worker lends: reading, drawing and running a command. */
export interface AnimationHost {
  /** The model space's handle (the edit layer the frame is drawn over). */
  readonly owner: string;
  /** Every shape of the model that the filter takes, from the cells and the edit layer, read without noting them for a save. */
  scan(accept: (entity: Entity) => boolean): Promise<HeldShape[]>;
  /** The shapes as an edit takes them: noted for the save with their cells, read from what the session holds. */
  take(shapes: readonly { handle: string; cell: number | null }[]): Promise<{ entity: Entity; records: [string, RecordObject][] }[]>;
  detached(records: readonly (readonly [string, RecordObject])[]): Entity;
  /** The layers of the drawing, with their animation, and their records' handles. */
  layers(): { layer: Layer; handle: string; record: RecordObject }[];
  loaded(handle: string): void;
  tiles(entities: readonly Entity[]): Tile[];
  /** The model's edit layer's snaps, with the entities' (the framed shapes') in them. */
  snaps(entities: readonly Entity[]): PackedSnaps;
  /** The shapes whose rest poses the cells and the edit layer leave out now; the cells that held them are drawn again. */
  hide(next: ReadonlySet<string>, changed: ReadonlySet<string>, cellOf: (handle: string) => number | null): Promise<void>;
  run(command: Command): Promise<void>;
  post(response: AnimationStateResponse | AnimationFrameResponse | AnimationAckResponse, transfer?: Transferable[]): void;
}

interface Store {
  header: RecordObject | undefined;
  clips: ClipData[];
  clip: number | null;
  time: number;
  shapes: HeldShape[];
  dirty: boolean;
  hidden: Set<string>;
  /** The cell each shape was last read from, kept while its rest pose is hidden so that the cell is drawn again when it is let go. */
  cells: Map<string, number | null>;
}

let store: Store | null = null;

const clipOf = (value: RecordValue): ClipData => {
  const record = value as RecordObject;
  return { id: Number(record['id']), name: String(record['name'] ?? ''), duration: Number(record['duration'] ?? 1), loops: record['loops'] !== false };
};

const clipsOfHeader = (header: RecordObject | undefined): ClipData[] => {
  const list = header?.['animationClips'];
  return Array.isArray(list) ? list.map(clipOf) : [];
};

const clipRecords = (clips: readonly ClipData[]): RecordValue => clips.map((clip) => ({ $t: 'AnimationClip', id: clip.id, name: clip.name, duration: clip.duration, loops: clip.loops })) as RecordValue;

const modelClips = (clips: readonly ClipData[]): AnimationClip[] => clips.map((clip) => animationClip(clip.id, clip.name, clip.duration, clip.loops));

/** Takes the header's clips when a drawing is opened. */
export function openAnimation(head: { document: RecordObject }, host: Pick<AnimationHost, 'post'>): void {
  const header = head.document['header'] as RecordObject | undefined;
  store = { header, clips: clipsOfHeader(header), clip: null, time: 0, shapes: [], dirty: false, hidden: new Set(), cells: new Map() };
  postState(host);
}

/** Forgets the drawing. */
export function closeAnimation(): void {
  store = null;
}

/** Whether a clip is open: a command then asks for the frame to be made again (`refreshAnimation`). */
export const animationOpen = (): boolean => store !== null && store.clip !== null;

/** The operations of a command, an undo or a redo: the clips follow the header, and an open clip's shapes are read again. */
export function noteAnimation(operations: readonly Operation[], host: Pick<AnimationHost, 'post'>): void {
  if (store === null) return;
  let clipsMoved = false;
  for (const operation of operations) {
    if (operation.op === 'header') {
      const header: RecordObject = { ...(store.header ?? { $t: 'CadHeader' }), ...operation.set };
      for (const member of operation.unset) delete header[member];
      store.header = header;
      clipsMoved = true;
    }
  }
  if (clipsMoved) {
    store.clips = clipsOfHeader(store.header);
    // An undo of the clip's making, or a delete, closes it.
    const open = store.clip;
    if (open !== null && !store.clips.some((clip) => clip.id === open)) store.clip = null;
  }
  if (store.clip !== null) store.dirty = true;
  if (clipsMoved && store.clip === null) postState(host);
}

function rowsOf(held: Store, host: AnimationHost): TimelineRow[] {
  const clip = held.clip;
  if (clip === null) return [];
  const rows: TimelineRow[] = [];
  const tracksOf = (animation: AnimationShape | null | undefined) =>
    (animation?.tracks ?? [])
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => track.clip === clip && track.keys.length > 0)
      .map(({ track, index }) => ({
        index,
        property: track.property,
        vertex: track.vertex,
        base: [track.baseX, track.baseY, track.baseZ] as const,
        keys: track.keys.map((key) => ({ time: key.time, easing: key.easing, values: [...key.values] })),
      }));
  for (const shape of held.shapes) {
    const tracks = tracksOf(shape.entity.animation);
    if (tracks.length > 0) rows.push({ id: shape.handle, kind: 'shape', label: `${shape.entity.objectName()} ${shape.handle}`, tracks });
  }
  for (const { layer } of host.layers()) {
    const tracks = tracksOf(layer.animation);
    if (tracks.length > 0) rows.push({ id: `layer:${layer.name}`, kind: 'layer', label: layer.name, tracks });
  }
  return rows;
}

function postState(host: Pick<AnimationHost, 'post'> & Partial<AnimationHost>): void {
  if (store === null) return;
  const rows = store.clip === null || host.layers === undefined ? [] : rowsOf(store, host as AnimationHost);
  host.post({ type: 'animState', clips: store.clips, clip: store.clip, rows });
}

/** The shapes the frame draws and the layers that fade: read again from the cells when something changed. */
async function reread(held: Store, host: AnimationHost): Promise<void> {
  if (held.clip === null) {
    held.shapes = [];
    return;
  }
  const clip = held.clip;
  const faded = fadedLayerNames(host.layers().map(({ layer }) => layer), clip);
  held.shapes = await host.scan((entity) => entity.animation !== null || faded.has(entity.layer?.name ?? ''));
  for (const shape of held.shapes) held.cells.set(shape.handle, shape.cell);
  held.dirty = false;
}

/** The set of handles whose rest poses the cells leave out, from the shapes the clip frames. */
function framedHandles(held: Store, host: AnimationHost): Set<string> {
  const clip = held.clip;
  const handles = new Set<string>();
  if (clip === null) return handles;
  const faded = fadedLayerNames(host.layers().map(({ layer }) => layer), clip);
  for (const shape of held.shapes) if (isFramed(shape.entity, clip, faded)) handles.add(shape.handle);
  return handles;
}

/** Draws the frame at `time`: each framed shape from its rest pose, in a tile set of its own. */
function postFrame(held: Store, host: AnimationHost, time: number): void {
  const started = performance.now();
  held.time = time;
  const clip = held.clip;
  if (clip === null) {
    host.post({ type: 'animFrame', owner: host.owner, time, tiles: [], snaps: host.snaps([]), ms: 0 });
    return;
  }
  const clips = modelClips(held.clips);
  const layers = host.layers();
  const faded = fadedLayerNames(layers.map(({ layer }) => layer), clip);
  const opacityOf = new Map(layers.map(({ layer }) => [layer.name, layerOpacityAt(layer, clips, clip, time)]));
  const posed: Entity[] = [];
  for (const shape of held.shapes) {
    if (!isFramed(shape.entity, clip, faded)) continue;
    const copy = host.detached(shape.records);
    if (frameEntity(copy, clips, clip, time, opacityOf.get(copy.layer?.name ?? '') ?? 1)) posed.push(copy);
  }
  const tiles = host.tiles(posed);
  const snaps = host.snaps(posed);
  const transfer: Transferable[] = [];
  for (const tile of tiles) for (const value of Object.values(tile)) if (value instanceof ArrayBuffer) transfer.push(value);
  host.post({ type: 'animFrame', owner: host.owner, time, tiles, snaps, ms: Math.round((performance.now() - started) * 100) / 100 }, transfer);
}

/** The editor's frame after an edit: the shapes again, the rest poses hidden again, the rows and the frame. Called after each command. */
export async function refreshAnimation(host: AnimationHost): Promise<void> {
  if (store === null || store.clip === null || !store.dirty) return;
  await reread(store, host);
  await syncHidden(store, host);
  postState(host);
  postFrame(store, host, store.time);
}

async function syncHidden(held: Store, host: AnimationHost): Promise<void> {
  const next = framedHandles(held, host);
  const same = next.size === held.hidden.size && [...next].every((handle) => held.hidden.has(handle));
  if (same) return;
  const changed = new Set([...next, ...held.hidden].filter((handle) => !(next.has(handle) && held.hidden.has(handle))));
  held.hidden = next;
  await host.hide(next, changed, (handle) => held.cells.get(handle) ?? null);
}

const refusal = (ack: Pick<AnimationAckResponse, 'seq'>, refused: AnimationAckResponse['refused'], clip: number | null = null): AnimationAckResponse => ({ type: 'animAck', seq: ack.seq, refused, clip });

/** The page's request. */
export async function handleAnimation(request: AnimationRequest, host: AnimationHost): Promise<void> {
  const held = store;
  if (held === null) return;
  const { op } = request;
  if (op.kind === 'frame') {
    // A frame of a clip not open, or one made before the shapes were read, waits for them.
    if (held.dirty) await reread(held, host);
    postFrame(held, host, op.time);
    return;
  }
  if (op.kind === 'open') {
    held.clip = op.clip !== null && held.clips.some((clip) => clip.id === op.clip) ? op.clip : null;
    await reread(held, host);
    held.dirty = false;
    // Closing releases the rest poses (the cells are drawn again with them), opening hides them.
    await syncHidden(held, host);
    postState(host);
    postFrame(held, host, held.time);
    host.post(refusal(request, null));
    return;
  }
  if (op.kind === 'clip') {
    const changed = changedClips(held.clips, op.change);
    if ('refused' in changed) {
      host.post(refusal(request, changed.refused));
      return;
    }
    const header = headerCommand(request.name, held.header, { animationClips: clipRecords(changed.clips) }, []);
    const commands: Command[] = [header];
    if (op.change.kind === 'delete') commands.push(...(await dropClipCommands(request.name, op.change.id, host)));
    await host.run(joined(request.name, commands));
    host.post(refusal(request, null, changed.id));
    return;
  }
  // Keys.
  const command = await keyCommand(request, op.change, held, host);
  if (command === null) {
    host.post(refusal(request, 'none'));
    return;
  }
  await host.run(command);
  host.post(refusal(request, null));
}

const joined = (name: string, parts: readonly Command[]): Command => ({
  name,
  operations: parts.flatMap((part) => part.operations),
  inverses: [...parts].reverse().flatMap((part) => part.inverses),
});

/** The commands that take a deleted clip's tracks from every shape and layer. */
async function dropClipCommands(name: string, clip: number, host: AnimationHost): Promise<Command[]> {
  const commands: Command[] = [];
  const shapes = await host.scan((entity) => entity.animation?.tracks.some((track) => track.clip === clip) === true);
  const taken = await host.take(shapes.map(({ handle, cell }) => ({ handle, cell })));
  const pairs = taken.map(({ entity, records }) => {
    const copy = host.detached(records);
    if (copy.animation !== null) {
      dropClip(copy.animation, clip);
      if (copy.animation.tracks.length === 0) copy.animation = null;
    }
    return { records, entity: copy };
  });
  if (pairs.length > 0) commands.push(replaceCommand(name, pairs));
  for (const layer of layerCommands(name, host, (animation) => dropClip(animation, clip))) commands.push(layer);
  return commands;
}

/** A command per layer that `change` changes in its animation record (a plain record: the model's classes are not needed for it). */
function layerCommands(name: string, host: AnimationHost, change: (animation: AnimationShape, row: string) => boolean | void, only?: ReadonlySet<string>): Command[] {
  const commands: Command[] = [];
  for (const { layer, handle, record } of host.layers()) {
    if (layer.animation === null || (only !== undefined && !only.has(`layer:${layer.name}`))) continue;
    const copy = structuredClone(record) as RecordObject;
    const animation = copy['animation'] as unknown as AnimationShape | null | undefined;
    if (animation === undefined || animation === null) continue;
    change(animation, `layer:${layer.name}`);
    if (animation.tracks.length === 0) delete copy['animation'];
    host.loaded(handle);
    commands.push({ name, operations: [{ op: 'put', handle, record: copy }], inverses: [{ op: 'put', handle, record }] });
  }
  return commands;
}

async function keyCommand(request: AnimationRequest, change: Extract<AnimationRequest['op'], { kind: 'keys' }>['change'], held: Store, host: AnimationHost): Promise<Command | null> {
  const clip = held.clip;
  if (clip === null) return null;
  const duration = held.clips.find((candidate) => candidate.id === clip)?.duration ?? 1;
  const rowsOfKeys = new Map<string, RowKey[]>();
  if (change.kind === 'paste') rowsOfKeys.set(change.row, []);
  else for (const key of change.keys) rowsOfKeys.set(key.row, [...(rowsOfKeys.get(key.row) ?? []), key]);
  const apply = (animation: AnimationShape, row: string): void => {
    const refs = rowsOfKeys.get(row) ?? [];
    if (change.kind === 'retime') retimeKeys(animation, refs, change.delta, duration);
    else if (change.kind === 'easing') setEasing(animation, refs, change.easing);
    else if (change.kind === 'delete') deleteKeys(animation, refs);
    else pasteKeys(animation, clip, change.items, change.time, duration);
  };
  const commands: Command[] = [];
  const shapeRows = [...rowsOfKeys.keys()].filter((row) => !row.startsWith('layer:'));
  const taken = await host.take(shapeRows.map((handle) => ({ handle, cell: held.shapes.find((shape) => shape.handle === handle)?.cell ?? null })));
  const pairs = taken.map(({ entity, records }) => {
    const copy = host.detached(records);
    const handle = records[0][0];
    if (copy.animation !== null) {
      apply(copy.animation, handle);
      if (copy.animation.tracks.length === 0) copy.animation = null;
    }
    return { records, entity: copy };
  });
  if (pairs.length > 0) commands.push(replaceCommand(request.name, pairs));
  const layerRows = new Set([...rowsOfKeys.keys()].filter((row) => row.startsWith('layer:')));
  if (layerRows.size > 0) {
    commands.push(...layerCommands(request.name, host, (animation, row) => void apply(animation, row), layerRows));
  }
  return commands.length === 0 ? null : joined(request.name, commands);
}

// ---- The Animate mode ----

/** What the Animate mode does with a modify command: the edit it keys, or null for a change that stays an edit of the drawing. */
export function keyedEditOf(change: Modification): KeyedEdit | null {
  if (change.kind === 'transform') return change.copy || change.affine === true ? null : { kind: 'matrix', matrix: change.matrix };
  if (change.kind === 'grip') return change.copy ? null : { kind: 'diff' };
  // Properties: only a colour and a transparency are keys; any other row changes the drawing as it does when the mode is off.
  if (change.kind === 'properties') return change.changes.length > 0 && change.changes.every((c) => c.key === 'color' || c.key === 'transparency') ? { kind: 'diff' } : null;
  return null;
}

/** A shape of an edit in the Animate mode: as drawn, and as the view shows it at the current time. */
export interface RestShape {
  readonly rest: { entity: Entity; records: [string, RecordObject][] };
  readonly posed: Entity;
}

/**
 * Puts the shapes of an edit at their pose of the current time, in place: the edit then works on what the user sees. The shapes as
 * they were drawn are returned, for `keyedCommand`.
 */
export function posedShapes(
  found: { entity: Entity; records: [string, RecordObject][] }[],
  animate: AnimateEdit,
  store_: { clips: readonly ClipData[] },
  host: { detached: AnimationHost['detached']; encode: (entity: Entity, place: number) => [string, RecordObject][] },
): RestShape[] {
  const clips = modelClips(store_.clips);
  return found.map((shape) => {
    const rest = { entity: shape.entity, records: shape.records };
    const copy = host.detached(shape.records);
    animateEntity(copy, clips, animate.clip, animate.time);
    // The tracks stay with the shape as drawn; the posed copy the edit works on carries none.
    copy.animation = null;
    const place = shape.records[0]?.[1]['$k'];
    shape.entity = copy;
    shape.records = typeof place === 'number' ? host.encode(copy, place) : shape.records;
    return { rest, posed: host.detached(shape.records) };
  });
}

/** The clips the worker holds, for the page's modify to pass to `posedShapes`. */
export const heldClips = (): readonly ClipData[] => store?.clips ?? [];

/**
 * The command of an edit in the Animate mode: the shapes as drawn, with the keys the edit made. `command` is what the edit made of the
 * posed copies; what it changed is read from it, and it is thrown away. Null when nothing could become a key; the reasons go to `said`.
 */
export function keyedCommand(
  name: string,
  command: Command,
  rests: readonly RestShape[],
  edit: KeyedEdit,
  animate: AnimateEdit,
  said: string[],
  host: { detached: AnimationHost['detached'] },
): Command | null {
  const clips = modelClips(store?.clips ?? []);
  const puts = command.operations.filter((operation): operation is Extract<Operation, { op: 'put' }> => operation.op === 'put');
  const pairs: { records: [string, RecordObject][]; entity: Entity }[] = [];
  for (const { rest, posed } of rests) {
    const own = new Set(rest.records.map(([handle]) => handle));
    const after = puts.filter((operation) => own.has(operation.handle)).map((operation) => [operation.handle, operation.record] as [string, RecordObject]);
    if (after.length === 0) continue;
    // The records of the same entity the edit made: its own first, as `detached` wants them.
    const first = after.findIndex(([handle]) => handle === rest.records[0][0]);
    if (first > 0) after.unshift(...after.splice(first, 1));
    const edited = host.detached(after);
    try {
      const animation = keyedAnimation({ rest: rest.entity, posed, edited, clips, clipId: animate.clip, time: animate.time, edit });
      const entity = host.detached(rest.records);
      entity.animation = animation;
      pairs.push({ records: rest.records, entity });
    } catch (error) {
      if (!(error instanceof KeyRefused)) throw error;
      const key = `animate${error.reason.charAt(0).toUpperCase()}${error.reason.slice(1)}`;
      if (!said.includes(key)) said.push(key);
    }
  }
  return pairs.length === 0 ? null : replaceCommand(name, pairs);
}
