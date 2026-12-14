import { signal } from '@angular/core';
import { styleCopies, type StyleCopy, type StyleLibraryItems } from '@mintplayer/mercator-snap';
import { beforeEach, describe, expect, it } from 'vitest';
import { surveyHost } from '../points/survey-host.testing';
import type { ViewRequest } from '../view.protocol';
import { circle, drawingOf, entriesOf, libraryOf, line, pattern, symbol } from './library.testing';
import { LibraryUpdates } from './library-updates';
import type { LibraryDrawing } from './style-library.service';
import type { LibraryUse } from './style-uses';
import { applyStyleUses, keptPatterns } from './styles-apply';

// Update from library on the page (docs/mercator_library_update_PRD.md D5, D17, D20): the rows, what is ticked, what is sent, and
// the message at the top of the drawing.

const north = (length: number) => symbol([line(0, 0, 0, length)]);

/** What a drawing has after every item of these libraries was used in it, as the worker says it. */
async function copiesOf(...uses: LibraryUse[]): Promise<StyleCopy[]> {
  const host = surveyHost();
  for (const use of uses) await host.applyEdit(applyStyleUses(host, 'Copy', { builtIn: [], library: [use] }, 500).command.operations, [], 0);
  return styleCopies(host.view.builder.entities([]).document, keptPatterns(host.view));
}

function setup() {
  const sent: ViewRequest[] = [];
  const said: unknown[][] = [];
  const library = signal<StyleLibraryItems<LibraryDrawing>>({ drawings: [], complete: true });
  const entries = () => library().drawings.flatMap((drawing) => entriesOf(drawing));
  let mayEdit = true;
  let read: (() => void) | null = null;
  const updates = new LibraryUpdates(
    {
      send: (message) => sent.push(message),
      mayEdit: () => mayEdit,
      say: (key, ...fills) => said.push([key, ...fills]),
      translate: (key) => key,
    },
    {
      library,
      refresh: () => new Promise<void>((resolve) => (read === null ? resolve() : (read = resolve))),
      entry: (id) => entries().find((entry) => entry.id === id),
      usesOf: (ids) => ({ builtIn: [], library: library().drawings.flatMap((drawing) => {
        const items = entriesOf(drawing).map(({ id }) => id).filter((id) => ids.includes(id));
        return items.length === 0 ? [] : [{ drawing: drawing.data, records: drawing.records, items }];
      }) }),
    },
  );
  updates.attach('drawings/1');
  return {
    updates,
    sent,
    said,
    library: (complete: boolean, ...uses: LibraryUse[]) => library.set({ drawings: uses.map((use) => drawingOf(use)), complete }),
    have: (copies: readonly StyleCopy[]) => updates.receive({ type: 'styleCopies', copies: [...copies] }),
    noEdit: () => (mayEdit = false),
    /** The worker's answer to the last question about planes. */
    planes: (copies: readonly StyleCopy[] = []) => updates.receive({ type: 'planeCopies', seq: sent.flatMap((message) => (message.type === 'planeCopies' ? [message.seq] : [])).at(-1)!, copies: [...copies] }),
  };
}

beforeEach(() => localStorage.removeItem('mercator.libraryNotNow'));

describe('the rows (D5)', () => {
  const old = libraryOf({}, { North: north(1), Pole: symbol([circle(0, 0, 1)]), Lamp: symbol([circle(0, 0, 2)]) });

  it('lists only what changed, ticked, and what the libraries don\'t have below it without a tick', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(old));
    library(true, libraryOf({ version: '3' }, { North: north(2), Pole: symbol([circle(0, 0, 1)]) }));
    expect(updates.rows().map(({ copy, reason, ticked }) => [copy.of?.item, reason, ticked])).toEqual([
      ['North', 'newer', true],
      ['Lamp', 'none', false],
    ]);
    expect(updates.tickable().map(({ copy }) => copy.of?.item)).toEqual(['North']);
  });

  it('has a picture of both, at one scale', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(libraryOf({}, { North: north(1) })));
    library(true, libraryOf({ version: '3' }, { North: north(4) }));
    const [{ before, after, box }] = updates.rows();
    expect([before.shapes.length, after?.shapes.length]).toEqual([1, 1]);
    // As high as the larger of the two, with a margin around it.
    expect(box!.height).toBeGreaterThan(4);
    expect(box!.height).toBeLessThan(5);
  });

  it('draws each at its own scale when one is in metres and the other in millimetres', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(libraryOf({}, { North: north(1) })));
    library(true, libraryOf({ version: '3' }, { North: symbol([line(0, 0, 0, 4)], { size: 'print' }) }));
    expect(updates.rows()[0].box).toBeNull();
  });

  it('asks which one when several libraries have it, and ticks it once that is chosen', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(libraryOf({}, { North: north(1) })));
    const [a, b] = [libraryOf({ id: 'styles/2' }, { North: north(2) }), libraryOf({ id: 'styles/3' }, { North: north(3) })];
    library(true, a, b);
    const [row] = updates.rows();
    expect([row.chosen, row.ticked, row.matches.map(({ id }) => id)]).toEqual([null, false, [a.items[0], b.items[0]]]);
    updates.choose(row.id, b.items[0]);
    expect(updates.rows()[0]).toMatchObject({ chosen: { id: b.items[0] }, ticked: true });
  });

  it('takes a symbol the user chose by hand for one the libraries don\'t have (D20)', async () => {
    const { updates, have, library, sent } = setup();
    have(await copiesOf(libraryOf({}, { Lamp: symbol([circle(0, 0, 2)]) })));
    const now = libraryOf({ id: 'styles/2' }, { Pole: symbol([circle(0, 0, 1)]) });
    library(true, now);
    const [row] = updates.rows();
    expect(row.reason).toBe('none');
    updates.choose(row.id, now.items[0]);
    updates.confirm();
    expect(sent.at(-1)).toMatchObject({ type: 'updateStyles', updates: [{ copy: 'Survey$Lamp', kind: 'symbol', drawing: 'styles/2', layer: now.items[0].split('/').at(-1) }] });
  });
});

describe('the command', () => {
  const [old, now] = [libraryOf({}, { North: north(1), Pole: symbol([circle(0, 0, 1)]) }), libraryOf({ version: '3' }, { North: north(2), Pole: symbol([circle(0, 0, 2)]) })];

  it('opens at once with what changed, and looks for older planes meanwhile', async () => {
    const { updates, have, library, planes } = setup();
    have(await copiesOf(old));
    library(true, now);
    await updates.ask();
    expect([updates.open(), updates.searching()]).toEqual([true, true]);
    planes();
    expect([updates.open(), updates.searching()]).toEqual([true, false]);
  });

  it('opens for an older plane alone, and has one row for all planes of a pattern', async () => {
    const { updates, library, said, planes } = setup();
    const copies = await copiesOf(libraryOf({}, { Brick: pattern(4) }));
    library(true, libraryOf({ version: '3' }, { Brick: pattern(6) }));
    await updates.ask();
    expect([updates.open(), said]).toEqual([false, [['app.updateFromLibrarySearching']]]);
    const older = { ...copies[0], source: null };
    planes([older, { ...older }]);
    expect(updates.open()).toBe(true);
    expect(updates.rows()).toHaveLength(1);
  });

  it('says so when nothing changed', async () => {
    const { updates, have, library, said, planes } = setup();
    have(await copiesOf(old));
    library(true, old);
    await updates.ask();
    planes();
    expect(updates.open()).toBe(false);
    expect(said.at(-1)).toEqual(['app.updateFromLibraryNone']);
  });

  it('never says that nothing changed while a library could not be read (D4)', async () => {
    const { updates, library, said, planes } = setup();
    library(false);
    await updates.ask();
    planes();
    expect(said.at(-1)).toEqual(['app.updateFromLibraryUnread']);
  });

  it('doesn\'t open again for an answer that comes after it was closed', async () => {
    const { updates, have, library, planes } = setup();
    have(await copiesOf(old));
    library(true, now);
    await updates.ask();
    updates.close();
    planes();
    expect(updates.open()).toBe(false);
  });

  it('sends what is ticked, in one command, with the libraries it needs', async () => {
    const { updates, have, library, sent } = setup();
    have(await copiesOf(old));
    library(true, now);
    await updates.ask();
    updates.tick('symbol:Survey$Pole', false);
    updates.confirm();
    expect(updates.open()).toBe(false);
    const message = sent.at(-1) as Extract<ViewRequest, { type: 'updateStyles' }>;
    expect(message).toMatchObject({ type: 'updateStyles', name: 'app.cmdUpdateFromLibrary', updates: [{ copy: 'Survey$North', kind: 'symbol', drawing: 'styles/1' }] });
    expect(message.library.map(({ drawing, items }) => [drawing.version, items])).toEqual([['3', [now.items[0]]]]);
  });

  it('ticks and unticks all that can be, and sends nothing for none', async () => {
    const { updates, have, library, sent } = setup();
    have(await copiesOf(old));
    library(true, now);
    await updates.ask();
    const before = sent.length;
    updates.tickAll(false);
    expect(updates.ticked()).toEqual([]);
    updates.confirm();
    expect(sent).toHaveLength(before);
    await updates.ask();
    // Opened again, everything is ticked as before.
    expect(updates.ticked()).toHaveLength(2);
  });

  it('sends nothing from a tab that may not edit', async () => {
    const { updates, have, library, sent, noEdit } = setup();
    have(await copiesOf(old));
    library(true, now);
    await updates.ask();
    noEdit();
    updates.confirm();
    expect(sent.some(({ type }) => type === 'updateStyles')).toBe(false);
  });

  it('says how many were updated', () => {
    const { updates, said } = setup();
    updates.receive({ type: 'stylesUpdated', updated: 1 });
    updates.receive({ type: 'stylesUpdated', updated: 3 });
    expect(said).toEqual([['app.updateFromLibraryDoneOne'], ['app.updateFromLibraryDone', 3]]);
  });
});

describe('the message (D17)', () => {
  const old = libraryOf({}, { North: north(1), Lamp: symbol([circle(0, 0, 2)]) });
  const now = libraryOf({ version: '3' }, { North: north(2) });

  it('counts what can be updated, not what the libraries don\'t have', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(old));
    library(true, now);
    expect(updates.notice()).toBe(1);
  });

  it('shows nothing while a library could not be read', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(old));
    library(false, now);
    expect(updates.notice()).toBe(0);
  });

  it('goes once the symbols are updated', async () => {
    const { updates, have, library } = setup();
    have(await copiesOf(old));
    library(true, now);
    have(await copiesOf(now));
    expect(updates.notice()).toBe(0);
  });

  it('stays away after "Not now", also when the drawing opens again, until the library changes', async () => {
    const first = setup();
    const copies = await copiesOf(old);
    first.have(copies);
    first.library(true, now);
    first.updates.later();
    expect(first.updates.notice()).toBe(0);

    const { updates, have, library } = setup();
    have(copies);
    library(true, now);
    expect(updates.notice()).toBe(0);
    library(true, libraryOf({ version: '4' }, { North: north(3) }));
    expect(updates.notice()).toBe(1);
  });

  it('"Not now" is for the one drawing', async () => {
    const { updates, have, library } = setup();
    const copies = await copiesOf(old);
    have(copies);
    library(true, now);
    updates.later();
    updates.attach('drawings/2');
    have(copies);
    expect(updates.notice()).toBe(1);
  });
});
