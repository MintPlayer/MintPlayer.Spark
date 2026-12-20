import { describe, expect, it } from 'vitest';
import { runAutorouter, runTogether, type AutorouteNews, type AutorouteRun, type AutorouteStarter } from './autoroute-run';
import { circlePad, generateBoard, pair, polygon, rectangle } from './autoroute.testing';
import { AutoInput, AutoProgress, AutoResult } from './generated/autoroute';

// The autorouter beside other work (docs/mercator_pcb_quality_PRD.md Q-D30, Q-D31).

const after = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

describe('a run of the autorouter', { timeout: 120_000 }, () => {
  it('ends by itself with every connection it can make', async () => {
    const input = new AutoInput();
    input.outlines.push(polygon(rectangle(0, 0, 30, 20)));
    pair(input, 1, circlePad(input, 1, 5, 10), circlePad(input, 1, 25, 10));
    const result = await runAutorouter(input, () => undefined).result;
    expect([result.routed, result.total]).toEqual([1, 1]);
  });

  it('tells of its best board while it goes on, and stops with that or a better one', async () => {
    const { input } = generateBoard(8, 35, 16, 3);
    // Without a stop it would go on for a very long time.
    input.patience = 1_000_000;
    const board = await new Promise<{ run: AutorouteRun; best: AutoResult }>((resolve) => {
      const run = runAutorouter(input, ({ progress, board: best }) => {
        if (best === null) return;
        expect(best.cost).toBe(progress.cost);
        resolve({ run, best });
      });
    });
    board.run.stop();
    expect((await board.run.result).cost).toBeLessThanOrEqual(board.best.cost);
  });

  it('never comes to a result once it is dropped', async () => {
    const { input } = generateBoard(6, 30, 10, 5);
    const run = runAutorouter(input, () => undefined);
    run.drop();
    expect(await Promise.race([run.result, after(200, 'nothing')])).toBe('nothing');
  });
});

describe('several runs together', () => {
  const boardOf = (cost: number): AutoResult => Object.assign(new AutoResult(), { cost });
  const newsOf = (cost: number, board: AutoResult | null): AutorouteNews => ({ progress: Object.assign(new AutoProgress(), { cost }), board });

  /** Starters that do what the test says. */
  function runs(count: number) {
    const made: { input: AutoInput; news: (news: AutorouteNews) => void; resolve: (result: AutoResult) => void; reject: (error: Error) => void; did: string[] }[] = [];
    const start: AutorouteStarter = (input, news) => {
      let [resolve, reject] = [(_: AutoResult): void => undefined, (_: Error): void => undefined];
      const result = new Promise<AutoResult>((yes, no) => ([resolve, reject] = [yes, no]));
      const did: string[] = [];
      made.push({ input, news, resolve, reject, did });
      return { result, stop: () => did.push('stop'), drop: () => did.push('drop') };
    };
    const told: AutorouteNews[] = [];
    const input = Object.assign(new AutoInput(), { seed: 7 });
    const run = runTogether(Array.from({ length: count }, () => start))(input, (news) => told.push(news));
    return { made, told, run, input };
  }

  it('gives each of them the same board and another seed', () => {
    const { made, input } = runs(3);
    expect(made.map((one) => one.input.seed)).toEqual([7, 8, 9]);
    expect(made.every((one) => one.input.pads === input.pads)).toBe(true);
    expect(input.seed).toBe(7);
  });

  it('tells of the best board alone, and of the first run before there is one', () => {
    const { made, told } = runs(2);
    const none = 1e300;
    made[0].news(newsOf(none, null));
    made[1].news(newsOf(none, null));
    expect(told).toHaveLength(1);
    const [good, better] = [boardOf(50), boardOf(40)];
    made[1].news(newsOf(50, good));
    expect(told.at(-1)!.board).toBe(good);
    // The other one is behind: nothing to tell.
    made[0].news(newsOf(60, boardOf(60)));
    expect(told).toHaveLength(2);
    made[0].news(newsOf(40, better));
    expect(told.at(-1)!.board).toBe(better);
    // As good as the best is no news.
    made[1].news(newsOf(40, boardOf(40)));
    expect(told.at(-1)!.board).toBeNull();
  });

  it('ends with the best board, without the runs that failed', async () => {
    const { made, run } = runs(3);
    made[0].resolve(boardOf(30));
    made[1].reject(new Error('gone'));
    made[2].resolve(boardOf(20));
    expect((await run.result).cost).toBe(20);
  });

  it('fails when all of them do', async () => {
    const { made, run } = runs(2);
    for (const one of made) one.reject(new Error('gone'));
    await expect(run.result).rejects.toThrow('gone');
  });

  it('stops and drops every one of them', () => {
    const { made, run } = runs(2);
    run.stop();
    run.drop();
    expect(made.map(({ did }) => did)).toEqual([['stop', 'drop'], ['stop', 'drop']]);
  });
});
