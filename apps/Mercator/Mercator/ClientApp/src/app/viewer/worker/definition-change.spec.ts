import type { Operation } from '@mintplayer/mercator-cad';
import { itemIdOf, styleItems } from '@mintplayer/mercator-snap';
import { describe, expect, it, vi } from 'vitest';
import { MODEL_SPACE, reopened, surveyHost, type SurveyHost } from '../points/survey-host.testing';
import { circle, libraryOf, line, symbol, type TestItem } from '../styles/library.testing';
import { symbolModify } from '../styles/symbol-ops';
import { updateStyles } from '../styles/update-styles';
import { redefined, replacedDefinitions, type Redefined } from './definition-change';

// What is drawn again after a definition was replaced (docs/mercator_library_update_PRD.md S4): no record of a placed symbol
// changes, and still each of them looks different.

const pointLabels = { number: 'Number', height: 'Height', code: 'Code' };
const north = (length: number): Record<string, TestItem> => ({ North: symbol([line(0, 0, 0, length)]), Pole: symbol([circle(0, 0, 1)]) });
const [old, now] = [libraryOf({}, north(1)), libraryOf({ version: '3' }, north(8))];

async function place(host: SurveyHost, name: string, at: readonly [number, number]): Promise<void> {
  const item = itemIdOf(old.drawing, styleItems(old.drawing).find((one) => one.name === name)!);
  await symbolModify(host, { name: 'Insert', owner: MODEL_SPACE, entities: [], op: { op: 'insert', item, at: [at[0], at[1]], rotation: 0, scale: 1 }, uses: { builtIn: [], library: [old] }, scale: 500, pointLabels });
}

/** Updates the north arrow, and tells what the worker would draw again. `named`: the cells another tab's save named. */
async function update(host: SurveyHost, named: ReadonlySet<string> | null = null): Promise<{ operations: readonly Operation[]; again: Redefined | null; replaced: ReturnType<typeof replacedDefinitions> }> {
  const item = styleItems(now.drawing).find(({ name }) => name === 'North')!;
  const { view } = host;
  let replaced: ReturnType<typeof replacedDefinitions> = null;
  let again: Redefined | null = null;
  const apply = host.applyEdit;
  const watched: SurveyHost = {
    ...host,
    applyEdit: async (operations, inverses, scale) => {
      replaced = replacedDefinitions(view, operations);
      const held = replaced === null ? null : view.builder.hold();
      await apply(operations, inverses, scale);
      if (replaced !== null && held !== null) again = await redefined(view, replaced, held, named, host.cellText, 4);
    },
  };
  await updateStyles(watched, { name: 'Update', updates: [{ copy: 'Survey$North', kind: 'symbol', drawing: 'styles/1', layer: item.layer }], library: [now] });
  return { operations: host.applied.at(-1)!.operations, again, replaced };
}

describe('replacedDefinitions', () => {
  it('finds the block that is replaced, and nothing in a command that only adds or places', async () => {
    const host = surveyHost();
    const seen: unknown[] = [];
    const apply = host.applyEdit;
    Object.assign(host, {
      applyEdit: async (...args: Parameters<SurveyHost['applyEdit']>) => {
        seen.push(replacedDefinitions(host.view, args[0]));
        await apply(...args);
      },
    });
    await place(host, 'North', [0, 0]);
    await place(host, 'North', [5, 5]);
    expect(seen).toEqual([null, null]);
    const { replaced } = await update(host);
    expect([replaced!.blocks.size, replaced!.lineTypes]).toEqual([1, false]);
  });
});

describe('what is drawn again', () => {
  it('in a drawing that was saved: the cells with a placed one, which the save names with the place before and after', async () => {
    const first = surveyHost();
    await place(first, 'North', [10, 20]);
    const host = reopened(first);
    const saves = vi.spyOn(host.view.saves, 'redrawn');
    const { again } = await update(host);
    expect([...again!.cells]).toEqual([0]);
    expect([...again!.owners]).toEqual([]);
    expect(saves).toHaveBeenCalledTimes(1);
    const [cell, boxes] = saves.mock.calls[0];
    expect(cell).toBe(`${MODEL_SPACE}:0:0:0`);
    expect(boxes.map((box) => box![3] - box![1])).toEqual([1, 8]);
  });

  it('not the cells without one', async () => {
    const first = surveyHost();
    await place(first, 'Pole', [10, 20]);
    const copied = reopened(first);
    // The drawing has the north arrow too, but none is placed any more.
    await place(copied, 'North', [0, 0]);
    const { handle } = copied.view.builder.placesOf(MODEL_SPACE, null)[0];
    await copied.applyEdit([{ op: 'remove', handle }], [], 0);
    const { again } = await update(copied);
    expect([again!.cells.size, again!.owners.size]).toEqual([0, 0]);
  });

  it('what was placed in this session is drawn again from the edits', async () => {
    const host = surveyHost();
    await place(host, 'North', [10, 20]);
    const { again } = await update(host);
    expect([...again!.owners]).toEqual([MODEL_SPACE]);
  });

  it('for another tab\'s save: only the cells it named, and nothing is noted for a save of this tab', async () => {
    const first = surveyHost();
    await place(first, 'North', [10, 20]);
    const [named, other] = [reopened(first), reopened(first)];
    const saves = vi.spyOn(named.view.saves, 'redrawn');
    expect([...(await update(named, new Set([`${MODEL_SPACE}:0:0:0`]))).again!.cells]).toEqual([0]);
    expect(saves).not.toHaveBeenCalled();
    expect((await update(other, new Set())).again!.cells.size).toBe(0);
  });
});
