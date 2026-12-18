import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { SaveBatch } from '@mintplayer/mercator-render';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingEditSession } from './drawing-edit-session';

// What the page waits for before it shows something else (docs/mercator_command_ui_PRD.md D65): the last edit of a drawing left within a second
// was lost, for its save was still to come.

describe('DrawingEditSession.whenSaved', () => {
  let session: DrawingEditSession;
  /** The worker: the edits it was told of and has not saved, and the saves asked of it that it has not answered. */
  let waiting: number;
  let asked: number;
  let patch: ReturnType<typeof vi.fn>;
  let post: ReturnType<typeof vi.fn>;
  const batch = { version: 1, ops: [], cells: [], entityCount: 1 } as unknown as SaveBatch;

  /** The worker answers one request, in turn. */
  const answer = (): void => {
    asked--;
    const edits = waiting;
    waiting = 0;
    void session.send(edits === 0 ? null : batch, edits > 0);
  };
  const edit = (): void => {
    session.mayEdit();
    waiting++;
  };

  beforeEach(async () => {
    waiting = asked = 0;
    patch = vi.fn(() => of({ version: 2 }));
    post = vi.fn(() => of({ held: true, expires: '' }));
    vi.stubGlobal(
      'WebSocket',
      class {
        addEventListener(): void {}
        close(): void {}
      },
    );
    TestBed.configureTestingModule({ providers: [DrawingEditSession, { provide: HttpClient, useValue: { post, patch } }] });
    session = TestBed.inject(DrawingEditSession);
    session.start('key', { takeSave: () => void asked++, saved: () => undefined, saveFailed: () => waiting++, remote: () => undefined, rasterStored: () => undefined });
    await vi.waitFor(() => expect(session.editing).toBe(true));
  });
  afterEach(() => {
    session.stop();
    vi.unstubAllGlobals();
  });

  it('answers at once for a drawing nobody touched', async () => {
    expect(await session.whenSaved()).toBe(true);
    expect(asked).toBe(0);
  });

  it('saves an edit the worker has not told of yet, and waits until it is stored', async () => {
    const stored = new Subject<{ version: number }>();
    patch.mockReturnValueOnce(stored);
    edit();
    // The page still reads "saved": the worker is at work on it.
    expect(session.save()).toBe('saved');
    let left: boolean | null = null;
    void session.whenSaved().then((saved) => (left = saved));
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saving');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(left).toBeNull();
    stored.next({ version: 2 });
    stored.complete();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    await vi.waitFor(() => expect(left).toBe(true));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('waits for the worker and no longer, when what it was asked was no edit', async () => {
    session.mayEdit();
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(true);
    expect(patch).not.toHaveBeenCalled();
    // It knows now: the next one asks nothing.
    expect(await session.whenSaved()).toBe(true);
    expect(asked).toBe(0);
  });

  it('says so at once when the save fails, and tries again when it is asked again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
    edit();
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(false);
    expect(session.save()).toBe('failed');

    const again = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await again).toBe(true);
  });

  it('does not wait for a lease another tab has: what is not saved then stays so', async () => {
    edit();
    session.edited(true);
    patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'lease' } })));
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(false);
    expect(await session.whenSaved()).toBe(false);
  });
});
