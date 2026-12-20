import { describe, expect, it } from 'vitest';
import { NAMED, OpenDesign } from './pcb-design-test-kit';
import { ContentStatement } from './stated-content';

// docs/mercator_multi_board_PRD.md D27: what the server is told of a design, for the project page.

describe('ContentStatement', () => {
  it('states the boards and what joins them, and says it again only when it changed', async () => {
    const design = new OpenDesign(NAMED);
    const statement = new ContentStatement({ boards: [], connections: [] });
    const [first] = design.design.boards;

    const opened = await statement.missing(design.host);
    expect(opened?.links).toBeNull();
    expect(opened?.design?.boards).toEqual([expect.objectContaining({ id: first.id, name: '', parts: 0, frozen: false, waiting: 0 })]);
    expect(opened?.design?.connections).toEqual([]);
    expect(await statement.missing(design.host)).toBeNull();
    expect((await statement.with(design.host)).design).toBeNull();

    await design.boards({ do: 'new', board: { name: 'Power', copperLayers: 2 } });
    await design.send(['R3', 'R4'], 'Power');
    const { design: now } = await statement.with(design.host);
    expect(now?.boards.map(({ name }) => name)).toEqual(['', 'Power']);
    const power = design.board('Power').id;
    for (const { cable, pins, signals, boards } of now!.connections) {
      expect([cable, [...boards].sort((a, b) => a - b)]).toEqual([false, [first.id, power]]);
      expect(signals).toBeGreaterThan(0);
      expect(signals).toBeLessThanOrEqual(pins);
    }
    expect(now?.connections).toHaveLength(1);

    // A save that was not stored, and one of another tab: what the server has is not known any more.
    statement.failed();
    expect((await statement.with(design.host)).design).toEqual(now);
    statement.changed([], true);
    expect((await statement.with(design.host)).design).toEqual(now);
    expect((await statement.with(design.host)).design).toBeNull();
  });

  it('says nothing of a design that the server knows', async () => {
    const design = new OpenDesign(NAMED);
    const stored = (await new ContentStatement(null).with(design.host)).design;
    expect(await new ContentStatement(stored).missing(design.host)).toBeNull();
  });
});
