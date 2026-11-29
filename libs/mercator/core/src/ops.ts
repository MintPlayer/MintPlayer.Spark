import type { Content, Entity } from './model';

/**
 * One change to a drawing's content (D12, D13), as the server applies it: upsert or delete an entity by id, or set or
 * remove a value in the tables by path. Entities are values: an edit replaces an entity, it never mutates one, so an
 * operation's inverse can hold the entity as it was.
 */
export type Op =
  | { op: 'upsert'; id: string; value: Entity }
  | { op: 'delete'; id: string }
  | { op: 'table'; path: string[]; value: unknown }
  | { op: 'table-remove'; path: string[] };

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

function checkPath(path: readonly string[]): void {
  if (path.length === 0 || path.some((s) => s.length === 0 || FORBIDDEN.has(s))) throw new Error(`Invalid table path: ${path.join('/')}`);
}

type Bag = Record<string, unknown>;

/** The object that holds the path's last segment, creating objects on the way when `create`. */
function parentOf(root: Bag, path: readonly string[], create: boolean): Bag | undefined {
  let target = root;
  for (const segment of path.slice(0, -1)) {
    const next = target[segment];
    if (next === null || typeof next !== 'object') {
      if (!create) return undefined;
      target[segment] = {};
    }
    target = target[segment] as Bag;
  }
  return target;
}

/** Applies one operation and returns its inverse, or null when it changed nothing. */
export function applyOp(content: Content, op: Op): Op | null {
  switch (op.op) {
    case 'upsert': {
      const before = content.entities.get(op.id);
      content.entities.set(op.id, op.value);
      return before ? { op: 'upsert', id: op.id, value: before } : { op: 'delete', id: op.id };
    }
    case 'delete': {
      const before = content.entities.get(op.id);
      if (!before) return null;
      content.entities.delete(op.id);
      return { op: 'upsert', id: op.id, value: before };
    }
    case 'table': {
      checkPath(op.path);
      const parent = parentOf(content.tables as unknown as Bag, op.path, true)!;
      const last = op.path[op.path.length - 1];
      const had = Object.prototype.hasOwnProperty.call(parent, last);
      const before = parent[last];
      parent[last] = structuredClone(op.value);
      return had ? { op: 'table', path: op.path, value: before } : { op: 'table-remove', path: op.path };
    }
    case 'table-remove': {
      checkPath(op.path);
      const parent = parentOf(content.tables as unknown as Bag, op.path, false);
      const last = op.path[op.path.length - 1];
      if (!parent || !Object.prototype.hasOwnProperty.call(parent, last)) return null;
      const before = parent[last];
      delete parent[last];
      return { op: 'table', path: op.path, value: before };
    }
  }
}

/** Applies operations in order and returns their inverse, which undoes them when applied in its own order. */
export function applyOps(content: Content, ops: readonly Op[]): Op[] {
  const inverse: Op[] = [];
  for (const op of ops) {
    const undo = applyOp(content, op);
    if (undo) inverse.push(undo);
  }
  return inverse.reverse();
}

/** A user's command as undo sees it: what it did and how to take it back. */
export interface Transaction {
  label: string;
  ops: Op[];
  inverse: Op[];
}

/**
 * Undo and redo over operations (D12). Every change, its undo and its redo go to `sink` as operations, so the server
 * stores an undo like any other edit and the history survives no reload: it is the session's, as in AutoCAD.
 */
export class History {
  private readonly done: Transaction[] = [];
  private readonly undone: Transaction[] = [];

  constructor(
    private readonly content: Content,
    private readonly sink: (ops: Op[]) => void,
    private readonly limit = 1000,
  ) {}

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** The label of the command an undo would take back. */
  get undoLabel(): string | undefined {
    return this.done[this.done.length - 1]?.label;
  }

  get redoLabel(): string | undefined {
    return this.undone[this.undone.length - 1]?.label;
  }

  /** Runs a command's operations as one undo step. A command that changed nothing leaves no step. */
  run(label: string, ops: Op[]): Transaction | null {
    const inverse = applyOps(this.content, ops);
    if (inverse.length === 0) return null;
    const transaction = { label, ops, inverse };
    this.done.push(transaction);
    if (this.done.length > this.limit) this.done.shift();
    this.undone.length = 0;
    this.sink(ops);
    return transaction;
  }

  undo(): Transaction | null {
    const transaction = this.done.pop();
    if (!transaction) return null;
    // Applying the inverse yields the operations that redo it: the original ones, as the content holds them now.
    const redo = applyOps(this.content, transaction.inverse);
    this.undone.push({ label: transaction.label, ops: redo, inverse: transaction.inverse });
    this.sink(transaction.inverse);
    return transaction;
  }

  redo(): Transaction | null {
    const transaction = this.undone.pop();
    if (!transaction) return null;
    const inverse = applyOps(this.content, transaction.ops);
    this.done.push({ label: transaction.label, ops: transaction.ops, inverse });
    this.sink(transaction.ops);
    return transaction;
  }

  /** Forgets every step, as after loading a newer version. */
  clear(): void {
    this.done.length = 0;
    this.undone.length = 0;
  }
}

/**
 * The operations not yet saved (D12). Several edits of one entity between two saves send only the last; table
 * operations keep their order. A failed save puts its operations back behind any newer edit of the same entity.
 */
export class Outbox {
  private readonly entities = new Map<string, Op>();
  private tables: Op[] = [];

  get size(): number {
    return this.entities.size + this.tables.length;
  }

  push(ops: readonly Op[]): void {
    for (const op of ops) {
      if (op.op === 'upsert' || op.op === 'delete') {
        // Re-inserting moves the id to the end, so a save sends edits in the order they last happened.
        this.entities.delete(op.id);
        this.entities.set(op.id, op);
      } else {
        this.tables.push(op);
      }
    }
  }

  /** Takes up to `max` operations for one save: the tables first, as the entities may name their layers. */
  take(max = 10_000): Op[] {
    const ops: Op[] = this.tables.splice(0, max);
    for (const [id, op] of this.entities) {
      if (ops.length >= max) break;
      ops.push(op);
      this.entities.delete(id);
    }
    return ops;
  }

  /** Returns a failed save's operations: an entity edited since keeps its newer operation. */
  putBack(ops: readonly Op[]): void {
    const tables: Op[] = [];
    const entities = new Map<string, Op>();
    for (const op of ops) {
      if (op.op === 'upsert' || op.op === 'delete') {
        if (!this.entities.has(op.id)) entities.set(op.id, op);
      } else {
        tables.push(op);
      }
    }
    this.tables = [...tables, ...this.tables];
    for (const [id, op] of this.entities) entities.set(id, op);
    this.entities.clear();
    for (const [id, op] of entities) this.entities.set(id, op);
  }
}
