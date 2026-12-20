import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ImageZone } from '../images/image-setup';
import type { SheetInfo, SheetViewInfo } from '../sheets/sheet-info';
import { HistoryLedger } from './history-ledger';
import { PageFrames, type PageFramesDeps } from './page-frames';

/** A store in memory with the part of the real one the frames use; `changed` is what the real one tells its listeners. */
function fakeStore(changed: () => void) {
  const zones = signal<readonly ImageZone[]>([]);
  let n = 0;
  return {
    zones,
    addZone: (zone: Omit<ImageZone, 'id'>) => {
      const added = { ...zone, id: `z${++n}` };
      zones.update((all) => [...all, added]);
      changed();
      return added;
    },
    changeZone: (id: string, patch: Partial<Omit<ImageZone, 'id'>>) => {
      zones.update((all) => all.map((zone) => (zone.id === id ? { ...zone, ...patch } : zone)));
      changed();
      return null;
    },
    removeZone: (id: string) => {
      zones.update((all) => all.filter((zone) => zone.id !== id));
      changed();
      return null;
    },
  };
}

const viewInfo = (handle: string, box: [number, number, number, number], centre: [number, number], scale: number, twist = 0, locked = false): SheetViewInfo => ({
  handle,
  view: { box, centre, scale, frozenLayers: [], twisted: twist !== 0, twist, clip: null, correction: 1 },
  box,
  locked,
  on: true,
  plotted: true,
  scale: null,
});

function setup(editing = true) {
  // Wired as the viewer wires the real store: every change of a zone is a step of the zone history.
  const ledger = new HistoryLedger();
  const store = fakeStore(() => ledger.record('zone'));
  const sent: unknown[] = [];
  const redraw = vi.fn();
  const deps: PageFramesDeps = {
    store,
    layouts: () => [
      { owner: 'M', name: 'Model', model: true, board: null },
      { owner: 'A', name: 'Plan', model: false, board: null },
      { owner: 'B', name: 'Detail', model: false, board: null },
    ],
    modelSketch: () => {
      throw new Error('not needed');
    },
    isActive: () => true,
    idle: () => true,
    canEdit: () => editing,
    send: (request) => sent.push(request),
    redraw,
    say: () => undefined,
  };
  const frames = TestBed.runInInjectionContext(() => new PageFrames(deps));
  return { frames, store, ledger, sent, redraw };
}

const sheet = (...views: SheetViewInfo[]): SheetInfo => ({ sheet: null, views, unitsPerMetre: 1 });

describe('PageFrames', () => {
  it('has a frame per view of every sheet, named after the sheet, and one per zone', () => {
    const { frames, store } = setup();
    frames.setVisible(true);
    frames.receive('A', sheet(viewInfo('1', [0, 0, 100, 100], [0, 0], 1), viewInfo('2', [110, 0, 200, 90], [50, 50], 0.5)));
    frames.receive('B', sheet(viewInfo('3', [0, 0, 100, 100], [9, 9], 1)));
    store.addZone({ name: 'Logo', centre: { x: 1, y: 2 }, width: 3, height: 4, angle: 0 });
    expect(frames.sources().map((source) => source.name)).toEqual(['Plan · 1', 'Plan · 2', 'Detail', 'Logo']);
    expect(frames.sources().map((source) => source.kind)).toEqual(['view', 'view', 'view', 'zone']);
  });

  it('shows a locked view\'s frame without grips to edit, and edits nothing in a drawing opened to look at', () => {
    const { frames } = setup();
    frames.receive('A', sheet(viewInfo('1', [0, 0, 100, 100], [0, 0], 1, 0, true), viewInfo('2', [0, 0, 10, 10], [0, 0], 1)));
    expect(frames.sources().map((source) => source.editable)).toEqual([false, true]);
    const reading = setup(false);
    reading.frames.receive('A', sheet(viewInfo('1', [0, 0, 100, 100], [0, 0], 1)));
    expect(reading.frames.sources()[0].editable).toBe(false);
  });

  it('makes a zone from two corners, named Zone N, selected, with the frames shown, and notes it in the ledger', () => {
    const { frames, store, ledger } = setup();
    expect(frames.addZoneFromBox([0, 0, 10, 20])).toBe(true);
    expect(frames.addZoneFromBox([5, 5, 6, 6])).toBe(true);
    expect(store.zones().map((zone) => zone.name)).toEqual(['Zone 1', 'Zone 2']);
    expect(store.zones()[0]).toMatchObject({ centre: { x: 5, y: 10 }, width: 10, height: 20, angle: 0 });
    expect(frames.visible()).toBe(true);
    expect(frames.selected()).toBe(`zone:${store.zones()[1].id}`);
    expect(ledger.undo({ zone: true, drawing: true })).toBe('zone');
    expect(frames.addZoneFromBox([1, 1, 1, 5])).toBe(false);
  });

  it('renames and removes a zone, each one change of the zone history', () => {
    const { frames, store, ledger } = setup();
    frames.addZoneFromBox([0, 0, 1, 1]);
    const id = `zone:${store.zones()[0].id}`;
    frames.rename(id, '  Favicon ');
    expect(store.zones()[0].name).toBe('Favicon');
    frames.remove(id);
    expect(store.zones()).toEqual([]);
    expect(frames.selected()).toBeNull();
    expect(ledger.undo({ zone: true, drawing: false })).toBe('zone');
    expect(ledger.undo({ zone: true, drawing: false })).toBe('zone');
    expect(ledger.undo({ zone: true, drawing: false })).toBe('zone');
  });

  it('asks every paper layout for its sheet when it is turned on', () => {
    const { frames, sent } = setup();
    frames.setVisible(true);
    frames.requestSheets();
    expect(sent).toEqual([
      { type: 'sheetInfo', owner: 'A' },
      { type: 'sheetInfo', owner: 'B' },
    ]);
    frames.setVisible(false);
    sent.length = 0;
    frames.requestSheets();
    expect(sent).toEqual([]);
  });
});
