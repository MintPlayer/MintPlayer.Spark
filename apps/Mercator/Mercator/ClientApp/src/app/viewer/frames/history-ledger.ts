// Which history changed last (docs/mercator_image_icon_export_PRD.md D10, M4). A drawing's edits are undone by the worker and the image
// zones' by their store, and the user has one Ctrl+Z: it undoes the latest change, whichever it was. The page keeps this small ledger
// of the order the two histories grew in; each history still holds its own steps.

export type HistoryKind = 'zone' | 'drawing';

export interface CanUndo {
  readonly zone: boolean;
  readonly drawing: boolean;
}

export class HistoryLedger {
  private undoOrder: HistoryKind[] = [];
  private redoOrder: HistoryKind[] = [];
  /** How many of the worker's next edit notices answer our own undo or redo, and so are no new edit. */
  private echoes = 0;
  /** The drawing history's depth at its last notice: a notice that leaves it as it was (a refused edit) is no step. */
  private depth = 0;

  /** A new change in one of the histories: it is the latest, and what was undone can no longer be done again. */
  record(kind: HistoryKind): void {
    this.undoOrder.push(kind);
    this.redoOrder.length = 0;
  }

  /**
   * The worker says the drawing was edited, with its history's `depth` now: a new edit, unless it is the answer to an undo or redo
   * asked through here, or the depth did not move (an edit that was refused or changed nothing).
   */
  drawingEdited(depth: number): void {
    const moved = depth !== this.depth;
    this.depth = depth;
    if (this.echoes > 0) {
      this.echoes--;
      return;
    }
    if (moved) this.record('drawing');
  }

  /** Forgets everything, for a drawing opened again. */
  clear(): void {
    this.undoOrder = [];
    this.redoOrder = [];
    this.echoes = 0;
    this.depth = 0;
  }

  /**
   * Which history an undo goes to, or null when neither can. A step whose history has nothing left (a drawing edit the worker lost
   * on a reload, say) is dropped, and with no step in the ledger the drawing goes first.
   */
  undo(can: CanUndo): HistoryKind | null {
    return this.take(this.undoOrder, this.redoOrder, can);
  }

  redo(can: CanUndo): HistoryKind | null {
    return this.take(this.redoOrder, this.undoOrder, can);
  }

  /** The caller sent the worker an undo or redo, whose edit notice is no new edit. */
  expectEcho(): void {
    this.echoes++;
  }

  private take(from: HistoryKind[], to: HistoryKind[], can: CanUndo): HistoryKind | null {
    while (from.length > 0) {
      const kind = from.pop()!;
      if (can[kind]) {
        to.push(kind);
        return kind;
      }
    }
    // Nothing in the ledger fits: whichever history still has a step.
    const kind: HistoryKind | null = can.drawing ? 'drawing' : can.zone ? 'zone' : null;
    if (kind !== null) to.push(kind);
    return kind;
  }
}
