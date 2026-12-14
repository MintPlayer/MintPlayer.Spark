import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whenStill } from './when-still';

interface Fake {
  playState: string;
  transitionProperty?: string;
  effect: { getComputedTiming: () => { endTime: number } };
  finished: Promise<unknown>;
}

function animation(endTime: number, settle: 'resolve' | 'reject' | 'never', property = 'margin-left'): { fake: Fake; end: () => void } {
  let end = () => {};
  const finished =
    settle === 'never'
      ? new Promise<unknown>(() => {})
      : new Promise<unknown>((resolve, reject) => {
          end = () => (settle === 'resolve' ? resolve(undefined) : reject(new DOMException('cancelled', 'AbortError')));
        });
  const fake: Fake = { playState: 'running', transitionProperty: property, effect: { getComputedTiming: () => ({ endTime }) }, finished };
  return { fake, end: () => { fake.playState = 'finished'; end(); } };
}

/** An element whose animations can change over time, in a chain of ancestors. */
function chain(...lists: (() => Fake[])[]): Element {
  let element: unknown = null;
  for (const list of [...lists].reverse()) element = { parentElement: element, getAnimations: list };
  return element as Element;
}

const frame = (callback: () => void) => setTimeout(callback, 16);

describe('whenStill (library update PRD D13)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const settled = async (promise: Promise<void>, ms: number): Promise<boolean> => {
    let done = false;
    void promise.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  };

  it('takes one frame when nothing runs', async () => {
    const element = chain(() => []);
    const promise = whenStill(element, { frame });
    expect(await settled(promise, 0)).toBe(false);
    expect(await settled(promise, 16)).toBe(true);
  });

  it('waits for a finite transition on an ancestor', async () => {
    const slide = animation(300, 'resolve');
    const element = chain(() => [], () => [slide.fake]);
    const promise = whenStill(element, { frame });
    expect(await settled(promise, 100)).toBe(false);
    slide.end();
    expect(await settled(promise, 50)).toBe(true);
  });

  it('counts a cancelled animation as ended', async () => {
    const slide = animation(300, 'reject');
    const element = chain(() => [slide.fake]);
    const promise = whenStill(element, { frame });
    expect(await settled(promise, 100)).toBe(false);
    slide.end();
    expect(await settled(promise, 50)).toBe(true);
  });

  it('never waits for an infinite animation', async () => {
    const spinner = animation(Infinity, 'never');
    const element = chain(() => [spinner.fake]);
    expect(await settled(whenStill(element, { frame }), 16)).toBe(true);
  });

  it('ignores a transition that does not change the size', async () => {
    const colour = animation(300, 'never', 'background-color');
    const element = chain(() => [colour.fake]);
    expect(await settled(whenStill(element, { frame }), 16)).toBe(true);
  });

  it('looks one frame later: a transition that starts just after the first look is caught', async () => {
    const slide = animation(300, 'resolve');
    let started = false;
    const element = chain(() => (started ? [slide.fake] : []));
    const promise = whenStill(element, { frame });
    await vi.advanceTimersByTimeAsync(8);
    started = true;
    expect(await settled(promise, 100)).toBe(false);
    slide.end();
    expect(await settled(promise, 50)).toBe(true);
  });

  it('gives up after the cap, in total', async () => {
    const stuck = animation(5000, 'never');
    const element = chain(() => [stuck.fake]);
    const promise = whenStill(element, { frame, cap: 1000 });
    expect(await settled(promise, 999)).toBe(false);
    expect(await settled(promise, 1)).toBe(true);
  });

  it('ends at once when it is aborted', async () => {
    const stuck = animation(5000, 'never');
    const element = chain(() => [stuck.fake]);
    const abort = new AbortController();
    const promise = whenStill(element, { frame, signal: abort.signal });
    expect(await settled(promise, 100)).toBe(false);
    abort.abort();
    expect(await settled(promise, 0)).toBe(true);
  });
});
