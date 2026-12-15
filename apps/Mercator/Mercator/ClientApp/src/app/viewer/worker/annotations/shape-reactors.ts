import { referenceKey, storedClassName, stubOf, type CadObject, type Command, type Operation, type RecordObject, type RecordValue } from '@mintplayer/mercator-cad';
import type { StylesHost } from '../../styles/styles-host';
import { locate } from './apply-annotate';
import type { ShapeObjects } from './association-link';

// The reactors on the shapes a dimension follows (annotation PRD D6): AutoCAD keeps the DIMASSOC's handle in each shape's record, so that a
// shape knows which dimensions to tell. They are edits of the shapes' own records, collected here and made one command with the rest.
// A shape the same command moves is edited on top of the record that command puts (`outcome`), after it: the undo of both ends with the
// command's own inverse. A shape the same command removes is left alone: its record goes with it.

interface Held {
  readonly before: RecordObject;
  now: RecordObject;
  readonly className: string;
}

const reactorsOf = (record: RecordObject): RecordValue[] => (Array.isArray(record['reactors']) ? (record['reactors'] as RecordValue[]) : []);

export class ShapeReactors {
  private readonly held = new Map<string, Held | null>();

  /** `leave`: the handles of shapes the command being made changes or removes. */
  constructor(
    private readonly host: StylesHost,
    private readonly leave: ReadonlySet<string> = new Set(),
    /** The record each handle holds after the command being made (null: removed there). */
    private readonly outcome: ReadonlyMap<string, RecordObject | null> = new Map(),
  ) {}

  private async load(handle: string): Promise<Held | null> {
    const known = this.held.get(handle);
    if (known !== undefined) return known;
    if (this.leave.has(handle)) {
      const record = this.outcome.get(handle) ?? null;
      const held = record === null ? null : { before: record, now: record, className: String(record.$t) };
      this.held.set(handle, held);
      return held;
    }
    const [found] = await this.host.readShapes(await locate(this.host, handle), true);
    const own = found?.records[0];
    const held = own === undefined || own[0] !== handle ? null : { before: own[1], now: own[1], className: storedClassName(found.entity) };
    this.held.set(handle, held);
    return held;
  }

  /** The shapes' objects as `writeObject` wants them: stubs of their class, which the file refers to by handle. Read them with `preload` first. */
  readonly objects: ShapeObjects = {
    object: (handle): CadObject | null => {
      const held = this.held.get(handle);
      return held === undefined || held === null ? null : stubOf(held.className, Number.parseInt(handle, 16));
    },
    handleOf: (object) => object.handle.toString(16).toUpperCase(),
  };

  /** Reads these shapes; the ones that are not in the drawing (or are left) are not known to `objects`. */
  async preload(handles: Iterable<string>): Promise<void> {
    for (const handle of handles) await this.load(handle);
  }

  async add(shape: string, assoc: string): Promise<void> {
    const held = await this.load(shape);
    if (held === null || reactorsOf(held.now).some((reactor) => referenceKey(reactor) === assoc)) return;
    held.now = { ...held.now, reactors: [...reactorsOf(held.now), { $h: assoc, $t: 'DimAssoc' }] };
  }

  async remove(shape: string, assoc: string): Promise<void> {
    const held = await this.load(shape);
    if (held === null) return;
    const kept = reactorsOf(held.now).filter((reactor) => referenceKey(reactor) !== assoc);
    if (kept.length === reactorsOf(held.now).length) return;
    const changed: RecordObject = { ...held.now };
    if (kept.length === 0) delete changed['reactors'];
    else changed['reactors'] = kept;
    held.now = changed;
  }

  /** The records that changed as one command (empty when none did). */
  command(name: string): Command {
    const operations: Operation[] = [];
    const inverses: Operation[] = [];
    for (const [handle, held] of this.held) {
      if (held === null || held.now === held.before) continue;
      operations.push({ op: 'put', handle, record: held.now });
      inverses.unshift({ op: 'put', handle, record: held.before });
    }
    return { name, operations, inverses };
  }
}
