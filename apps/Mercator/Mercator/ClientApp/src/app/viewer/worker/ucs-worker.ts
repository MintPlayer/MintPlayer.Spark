import {
  activeUcsOf,
  headerCommand,
  namedUcsList,
  ucsActivateCommand,
  ucsAddCommand,
  ucsDeleteCommand,
  ucsRenameCommand,
  type Command,
  type Operation,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import { WORLD_UCS, isWorldUcs, type Ucs } from '@mintplayer/mercator-core';
import type { UcsAckResponse, UcsChange, UcsRefusal, UcsRequest, UcsStateResponse } from './ucs-protocol';

// The worker's side of the coordinate systems (styles PRD D8, D37). It keeps the UCS table's records and the header as the
// commands leave them (`noteUcs` sees every operation, a command's, an undo's or a redo's), builds each change as one
// undoable command, and tells the page the systems and the active one whenever either moved. Kept apart from
// `view.worker.ts`, which calls it from three places.

/** What the worker lends: the handle seed, the saves' bookkeeping for head records, and running a command. */
export interface UcsWorkerHost {
  take(): number;
  /** A head record a command changes that came from the server (the table, a system). */
  loaded(handle: string): void;
  /** A head record a command makes. */
  placed(handle: string): void;
  /** Records the command in the history and applies it (`applyEdit`). */
  run(command: Command): Promise<void>;
  post(response: UcsStateResponse | UcsAckResponse): void;
}

/** The records this file follows: the table, the systems, and the header. */
interface UcsStore {
  tableHandle: string;
  records: Map<string, RecordObject>;
  header: RecordObject | undefined;
}

let store: UcsStore | null = null;

const xyz = (x: number, y: number): RecordValue => ({ $t: 'XYZ', x, y, z: 0 });

const stateOf = (held: UcsStore): UcsStateResponse => ({
  type: 'ucsState',
  named: namedUcsList(held.records),
  active: activeUcsOf(held.header),
});

/**
 * Takes the head's UCS table and systems and its header when a drawing is opened, and posts the state: after the page's
 * `opened`, which resets what it holds of the drawing.
 */
export function openUcs(head: { document: RecordObject; records: ReadonlyMap<string, RecordObject> }, tableHandle: string, host: Pick<UcsWorkerHost, 'post'>): void {
  const records = new Map<string, RecordObject>();
  for (const [handle, record] of head.records) if (handle === tableHandle || record.$t === 'UCS') records.set(handle, record);
  store = { tableHandle, records, header: head.document['header'] as RecordObject | undefined };
  host.post(stateOf(store));
}

/** Forgets the drawing (a new one is opened, or this one closed). */
export function closeUcs(): void {
  store = null;
}

/** The operations of a command, an undo or a redo: the store follows them, and the page hears of a change. */
export function noteUcs(operations: readonly Operation[], host: Pick<UcsWorkerHost, 'post'>): void {
  if (store === null) return;
  let changed = false;
  for (const operation of operations) {
    if (operation.op === 'header') {
      const header: RecordObject = { ...(store.header ?? { $t: 'CadHeader' }), ...operation.set };
      for (const member of operation.unset) delete header[member];
      store.header = header;
      changed = true;
    } else if (operation.op === 'put') {
      if (operation.handle === store.tableHandle || operation.record.$t === 'UCS') {
        store.records.set(operation.handle, operation.record);
        changed = true;
      }
    } else if (store.records.has(operation.handle)) {
      store.records.delete(operation.handle);
      changed = true;
    }
  }
  if (changed) host.post(stateOf(store));
}

const compose = (name: string, ...parts: readonly Command[]): Command => ({
  name,
  operations: parts.flatMap((part) => part.operations),
  inverses: [...parts].reverse().flatMap((part) => part.inverses),
});

/** The header's members for an unnamed system, which `ucsActivateCommand` leaves to World. */
function unnamedActivate(name: string, header: RecordObject | undefined, ucs: Ucs): Command {
  return headerCommand(
    name,
    header,
    {
      ucsName: '',
      modelSpaceOrigin: xyz(ucs.origin[0], ucs.origin[1]),
      modelSpaceXAxis: xyz(Math.cos(ucs.angle), Math.sin(ucs.angle)),
      modelSpaceYAxis: xyz(-Math.sin(ucs.angle), Math.cos(ucs.angle)),
    },
    [],
  );
}

/** The command that makes `ucs` active: World clears the header's members, a named or unnamed system sets them. */
export function activateCommand(name: string, header: RecordObject | undefined, ucs: Ucs): Command {
  if (ucs.name === null && isWorldUcs(ucs)) return ucsActivateCommand(name, header, WORLD_UCS);
  return ucs.name === null ? unnamedActivate(name, header, ucs) : ucsActivateCommand(name, header, ucs);
}

const COMMAND = 'ucs';

/** What a change builds: a command, or why it cannot be. */
function build(held: UcsStore, change: UcsChange, host: UcsWorkerHost): Command | { refused: UcsRefusal } {
  const table = held.records.get(held.tableHandle);
  if (table === undefined) return { refused: 'unknown' };
  const named = namedUcsList(held.records);
  const active = activeUcsOf(held.header);
  const upper = (text: string): string => text.toUpperCase();
  switch (change.kind) {
    case 'activate':
      return activateCommand(COMMAND, held.header, change.ucs);
    case 'save': {
      const { name, origin, angle } = change.ucs;
      const same = named.find((system) => upper(system.name) === upper(name));
      if (same !== undefined) {
        const record = held.records.get(same.handle)!;
        host.loaded(same.handle);
        const moved: RecordObject = { ...record, origin: xyz(origin[0], origin[1]), xAxis: xyz(Math.cos(angle), Math.sin(angle)), yAxis: xyz(-Math.sin(angle), Math.cos(angle)) };
        return { name: COMMAND, operations: [{ op: 'put', handle: same.handle, record: moved }], inverses: [{ op: 'put', handle: same.handle, record }] };
      }
      const trial = ucsAddCommand(COMMAND, [held.tableHandle, table], change.ucs, 0);
      if ('refused' in trial) return trial;
      const handle = host.take();
      host.loaded(held.tableHandle);
      host.placed(handle.toString(16).toUpperCase());
      return ucsAddCommand(COMMAND, [held.tableHandle, table], change.ucs, handle) as Command;
    }
    case 'rename': {
      const system = named.find((candidate) => candidate.handle === change.handle);
      if (system === undefined) return { refused: 'unknown' };
      const renamed = ucsRenameCommand(COMMAND, [held.tableHandle, table], system.handle, held.records.get(system.handle)!, change.name);
      if ('refused' in renamed) return renamed;
      host.loaded(held.tableHandle);
      host.loaded(system.handle);
      // The header names the active system: it follows the new name.
      return upper(active.name ?? '') === upper(system.name) && active.name !== null
        ? compose(COMMAND, renamed, activateCommand(COMMAND, held.header, { ...active, name: change.name }))
        : renamed;
    }
    case 'delete': {
      const system = named.find((candidate) => candidate.handle === change.handle);
      if (system === undefined) return { refused: 'unknown' };
      host.loaded(held.tableHandle);
      host.loaded(system.handle);
      const removed = ucsDeleteCommand(COMMAND, [held.tableHandle, table], system.handle, held.records.get(system.handle)!);
      return active.name !== null && upper(active.name) === upper(system.name) ? compose(COMMAND, removed, activateCommand(COMMAND, held.header, WORLD_UCS)) : removed;
    }
  }
}

/** The page's request: one command, and the answer with its refusal. */
export async function handleUcs(request: UcsRequest, host: UcsWorkerHost): Promise<void> {
  if (store === null) return;
  const built = build(store, request.change, host);
  if ('refused' in built) {
    host.post({ type: 'ucsAck', seq: request.seq, refused: built.refused });
    return;
  }
  await host.run(built);
  host.post({ type: 'ucsAck', seq: request.seq, refused: null });
}
