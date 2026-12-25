import { describe, expect, it } from 'vitest';
import type { ClipboardInfo } from './clipboard-store';
import { MARKER_TYPE, ShapeClipboard, type ChannelLike, type ClipboardEventLike, type ClipboardHandlers } from './shape-clipboard';

/** D29, docs/mercator_shortcuts_PRD.md §4.6: the page's side of the shape clipboard. */
class FakeChannel implements ChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly sent: unknown[] = [];
  postMessage(message: unknown): void {
    this.sent.push(message);
  }
  close(): void {
    /* nothing */
  }
}

const info: ClipboardInfo = { id: 'a', count: 3, drawingKey: 'D1' };

function clipboard(stored: ClipboardInfo | null = null, channel: FakeChannel | null = new FakeChannel(), itself = false): ShapeClipboard {
  return new ShapeClipboard({ read: () => Promise.resolve(stored), channel, typesItself: () => itself, newId: () => 'new-id' });
}

function event(data: Record<string, string> = {}): ClipboardEventLike & { written: Record<string, string>; prevented: boolean } {
  const written: Record<string, string> = {};
  const result = {
    target: null,
    written,
    prevented: false,
    clipboardData: { setData: (type: string, value: string) => void (written[type] = value), getData: (type: string) => data[type] ?? '' },
    preventDefault() {
      result.prevented = true;
    },
  };
  return result;
}

function handlers(count = 2): ClipboardHandlers & { copies: [boolean, string][]; pastes: number; foreigns: number } {
  const result = {
    copies: [] as [boolean, string][],
    pastes: 0,
    foreigns: 0,
    copy(cut: boolean, id: string) {
      result.copies.push([cut, id]);
      return count;
    },
    paste() {
      result.pastes++;
    },
    foreign() {
      result.foreigns++;
    },
  };
  return result;
}

describe('ShapeClipboard', () => {
  it('reads what an earlier session left, and starts empty without', async () => {
    const full = clipboard(info);
    expect(full.available()).toBeNull();
    await full.start();
    expect(full.available()).toEqual(info);
    const empty = clipboard();
    await empty.start();
    expect(empty.available()).toBeNull();
  });

  it('survives a store that fails', async () => {
    const board = new ShapeClipboard({ read: () => Promise.reject(new Error('no IndexedDB')), channel: null, typesItself: () => false, newId: () => 'x' });
    await board.start();
    expect(board.available()).toBeNull();
  });

  it('announces a copy to the other tabs, and learns of theirs', () => {
    const channel = new FakeChannel();
    const board = clipboard(null, channel);
    board.announce(info);
    expect(board.available()).toEqual(info);
    expect(channel.sent).toEqual([info]);
    channel.onmessage!({ data: { id: 'b', count: 1, drawingKey: 'D2' } });
    expect(board.available()).toEqual({ id: 'b', count: 1, drawingKey: 'D2' });
    channel.onmessage!({ data: 'junk' });
    expect(board.available()?.id).toBe('b');
  });

  it('has nothing to paste once the copied shapes are emptied, as a sign-out does', () => {
    const channel = new FakeChannel();
    const board = clipboard(null, channel);
    board.announce(info);
    channel.onmessage!({ data: null });
    expect(board.available()).toBeNull();
    expect(board.nextOffset('D1', 1)).toEqual([0, 0]);
  });

  it('writes the marker on the browser\'s copy and cut, with the id the copy takes', () => {
    const board = clipboard();
    const h = handlers(2);
    board.attach(h);
    const copy = event();
    board.onCopy(copy, false);
    expect(h.copies).toEqual([[false, 'new-id']]);
    expect(copy.written).toEqual({ 'text/plain': 'Mercator: 2 shapes', [MARKER_TYPE]: 'new-id' });
    expect(copy.prevented).toBe(true);
    board.onCopy(event(), true);
    expect(h.copies[1]).toEqual([true, 'new-id']);
  });

  it('leaves the browser\'s copy alone with nothing selected, in a text field, or unattached', () => {
    const none = clipboard();
    none.attach(handlers(0));
    const empty = event();
    none.onCopy(empty, false);
    expect(empty.written).toEqual({});
    expect(empty.prevented).toBe(false);

    const typing = clipboard(null, null, true);
    const h = handlers();
    typing.attach(h);
    typing.onCopy(event(), false);
    expect(h.copies).toEqual([]);

    const detached = clipboard();
    const gone = handlers();
    detached.attach(gone)();
    detached.onCopy(event(), false);
    expect(gone.copies).toEqual([]);
  });

  it('pastes on the browser\'s paste when its marker is the copy it knows', () => {
    const board = clipboard();
    board.announce(info);
    const h = handlers();
    board.attach(h);
    const paste = event({ [MARKER_TYPE]: 'a' });
    board.onPaste(paste);
    expect(h.pastes).toBe(1);
    expect(paste.prevented).toBe(true);
  });

  it('says the clipboard holds something else when the marker is not ours (D29)', () => {
    const board = clipboard();
    board.announce(info);
    const h = handlers();
    board.attach(h);
    board.onPaste(event({ 'text/plain': 'hello' }));
    board.onPaste(event({ [MARKER_TYPE]: 'older' }));
    expect(h.pastes).toBe(0);
    expect(h.foreigns).toBe(2);
  });

  it('ignores the browser\'s paste with nothing copied, or while typing', () => {
    const none = clipboard();
    const h = handlers();
    none.attach(h);
    const e = event({ [MARKER_TYPE]: 'a' });
    none.onPaste(e);
    expect(h.pastes + h.foreigns).toBe(0);
    expect(e.prevented).toBe(false);

    const typing = clipboard(null, null, true);
    typing.announce(info);
    const th = handlers();
    typing.attach(th);
    typing.onPaste(event({ [MARKER_TYPE]: 'a' }));
    expect(th.pastes + th.foreigns).toBe(0);
  });

  describe('the offset (D10)', () => {
    it('is none outside the drawing the shapes came from', () => {
      const board = clipboard();
      expect(board.nextOffset('D1', 0.05)).toEqual([0, 0]);
      board.announce(info);
      expect(board.nextOffset('D2', 0.05)).toEqual([0, 0]);
    });

    it('is whole steps of the grid on a schematic sheet, each paste one further', () => {
      const board = clipboard();
      board.announce(info);
      expect(board.nextOffset('D1', 0.05, true)).toEqual([1.27, 1.27]);
      expect(board.nextOffset('D1', 0.05, true)).toEqual([2.54, 2.54]);
    });

    it('steps on with each paste, and starts over with the next copy', () => {
      const board = clipboard();
      board.announce(info);
      // 20 pixels of 0.05 units: a step of 1 (pasteOffset, libs/mercator/core).
      expect(board.nextOffset('D1', 0.05)).toEqual([1, 1]);
      expect(board.nextOffset('D1', 0.05)).toEqual([2, 2]);
      board.announce({ id: 'b', count: 1, drawingKey: 'D1' });
      expect(board.nextOffset('D1', 0.05)).toEqual([1, 1]);
    });
  });
});
