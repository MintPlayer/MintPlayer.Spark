import { describe, expect, it } from 'vitest';
import { HistoryLedger } from './history-ledger';

const both = { zone: true, drawing: true };

describe('HistoryLedger', () => {
  it('undoes the latest change, whichever history it is in', () => {
    const ledger = new HistoryLedger();
    ledger.drawingEdited(1);
    ledger.record('zone');
    ledger.drawingEdited(2);
    expect(ledger.undo(both)).toBe('drawing');
    expect(ledger.undo(both)).toBe('zone');
    expect(ledger.undo(both)).toBe('drawing');
  });

  it('redoes in the reverse order, and a new change clears what could be redone', () => {
    const ledger = new HistoryLedger();
    ledger.record('zone');
    ledger.drawingEdited(1);
    ledger.undo(both);
    ledger.undo(both);
    expect(ledger.redo(both)).toBe('zone');
    expect(ledger.redo(both)).toBe('drawing');
    ledger.undo(both);
    ledger.record('zone');
    expect(ledger.redo({ zone: false, drawing: true })).toBe('drawing');
  });

  it('does not count the edit notice of its own undo as a new edit', () => {
    const ledger = new HistoryLedger();
    ledger.drawingEdited(1);
    ledger.record('zone');
    ledger.drawingEdited(2);
    expect(ledger.undo(both)).toBe('drawing');
    ledger.expectEcho();
    ledger.drawingEdited(1);
    expect(ledger.undo(both)).toBe('zone');
  });

  it('does not count a notice that left the drawing history as it was, such as a refused edit', () => {
    const ledger = new HistoryLedger();
    ledger.drawingEdited(1);
    ledger.record('zone');
    ledger.drawingEdited(1);
    expect(ledger.undo(both)).toBe('zone');
    expect(ledger.undo(both)).toBe('drawing');
  });

  it('skips a step whose history has nothing left, and falls back to the drawing', () => {
    const ledger = new HistoryLedger();
    ledger.record('zone');
    expect(ledger.undo({ zone: false, drawing: true })).toBe('drawing');
    expect(ledger.undo({ zone: false, drawing: false })).toBeNull();
    ledger.clear();
    expect(ledger.undo({ zone: true, drawing: false })).toBe('zone');
  });
});
